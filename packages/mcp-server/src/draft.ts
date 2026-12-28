/**
 * 退回的译文暂存与补交：submit_translation 没写入的节，把模型交来的各子句留在内存里（本服务器进程，与模型会话同寿命），
 * 模型只补交有问题的几处，不必整节重写。
 *
 * - `{clauseId, fix: [{tokens, zh?, note?, log?, brief?}]}`：改暂存的这一句里几个词的译法或说明，其余照旧；同一项里另给的字段（text、note、log、merge…）覆盖暂存的。
 * - 一节只交了几句完整的：没交的句子用暂存的补齐。
 * - 已经写入、没有暂存的节也能这样补交：没交的句子用已存的译文补齐（stored）。
 * 合出来的整节照常走全部校验，标准不变。
 */
/** stored：这一句取自已存的译文（程序加的标记）：合并理由没有存盘，不再要求 merge；小标题不算这次新拟的。 */
type Item = Record<string, unknown> & { clauseId: string; stored?: boolean };
type Fix = { tokens: string; zh?: string; note?: string; log?: string; brief?: string };
type DraftRendering = { tokens: string; zh: string; note?: string; log?: string; brief?: string; at?: number };

/** 节 → 子句 id → 上次交来的那一项。 */
export type TranslationDrafts = Map<number, Map<string, Item>>;

const bcvOf = (clauseId: string) => Number(/^\d+/.exec(clauseId)?.[0] ?? NaN);
const isItem = (raw: unknown): raw is Item => typeof raw === 'object' && raw !== null && typeof (raw as Item).clauseId === 'string';

/**
 * 模型交来的一项先理顺：合并理由写成 {reason, note} 的拆开（note 是合并理由，并入本句的翻译记录 log）；程序用的标记不收。
 */
export function tidySubmitted(raw: unknown): unknown {
  if (!isItem(raw)) return raw;
  const { stored: _, ...item } = raw;
  const merge = item.merge as { reason?: unknown; note?: unknown } | null | undefined;
  if (merge === null || typeof merge !== 'object' || typeof merge.reason !== 'string') return item;
  const logs = [item.log, merge.note].filter((note): note is string => typeof note === 'string' && note.trim() !== '');
  return { ...item, merge: merge.reason, ...(logs.length > 0 ? { log: logs.map((note, index) => (index < logs.length - 1 ? note.trim().replace(/[。；]$/, '') : note.trim())).join('；') } : {}) };
}

/** 译文里只出现一次时换掉这个词；对不准（没有、不止一处、「算…为」这类分段的）时不动，由校验指出译文里没有新译法。 */
function replaceOnce(text: string, from: string, to: string): string {
  const at = text.indexOf(from);
  return from && at >= 0 && text.indexOf(from, at + 1) < 0 ? text.slice(0, at) + to + text.slice(at + from.length) : text;
}

function applyFix(base: Item, item: Item): Item {
  if (!Array.isArray(item.fix)) throw new Error(`${item.clauseId} 的 fix 要写成数组：[{tokens, zh?, note?, log?, brief?}]`);
  const { fix, ...own } = item;
  const renderings = [...((own.renderings ?? base.renderings ?? []) as DraftRendering[])];
  let text = String(own.text ?? base.text ?? '');
  for (const change of fix as Fix[]) {
    if (!change?.tokens) throw new Error(`${item.clauseId} 的 fix 每项都要有 tokens（写法与原 rendering 相同）`);
    const index = renderings.findIndex((rendering) => rendering.tokens === change.tokens);
    const old = renderings[index];
    if (!old) {
      if (!change.zh) throw new Error(`${item.clauseId} 暂存的译文里没有 ${change.tokens} 这条 rendering：tokens 照原来的写法，或给出 zh 作为新的一条`);
      // 动词改成「动词,介词」：原来只写动词、译法相同的那条由新的一条取代，说明照旧
      const parts = change.tokens.split(',');
      const narrower = parts.length > 1 ? renderings.findIndex((rendering) => parts.includes(rendering.tokens) && rendering.zh === change.zh) : -1;
      if (narrower >= 0) {
        const { at: _, ...kept } = renderings[narrower];
        renderings[narrower] = { ...kept, ...change, zh: change.zh };
      } else {
        renderings.push({ ...change, zh: change.zh });
      }
      continue;
    }
    // 给了新的 text 就以它为准；没给时把译文里的旧词换成新词
    if (change.zh && change.zh !== old.zh && own.text === undefined) text = replaceOnce(text, old.zh, change.zh);
    renderings[index] = { ...old, ...change, zh: change.zh ?? old.zh };
  }
  // 译文动过，旧的位置不作数，重新定位
  const placed = text === base.text ? renderings : renderings.map(({ at: _, ...rendering }) => rendering);
  // 人改过的句子，模型又动了：两个来源都记
  const sources = base.stored && own.sources === undefined ? { sources: [...new Set([...((base.sources as string[] | undefined) ?? []), 'ai'])] } : {};
  // 重新定了合并的，照常要理由
  const regrouped = own.span !== undefined && Number(own.span) !== Number(base.span ?? 1) ? { stored: undefined } : {};
  return { ...base, ...own, ...sources, ...regrouped, text, renderings: placed };
}

/** 开头并进上一节末句的节（首句 span=0）：两节要一起提交。 */
const joinsPrevious = (clauses: Map<string, Item> | undefined) => [...(clauses ?? [])].some(([clauseId, item]) => /\da$/.test(clauseId) && Number(item.span) === 0);

/**
 * 交来的几项与暂存的合成整节。patched：由 fix 改出来的句子现在的译文，返回给模型看。
 * inRange：跨节合译的另一节也在暂存里、又在本次范围内时一起带上。
 */
export function mergeDrafts(raw: unknown[], drafts: TranslationDrafts, inRange: (bcv: number) => boolean, stored: TranslationDrafts = new Map()): { items: unknown[]; patched: Record<string, string> } {
  const patched: Record<string, string> = {};
  const known = (bcv: number) => drafts.get(bcv) ?? stored.get(bcv);
  const items = raw.map((item) => {
    if (!isItem(item) || item.fix === undefined) return item;
    const base = known(bcvOf(item.clauseId))?.get(item.clauseId);
    if (!base) throw new Error(`${item.clauseId} 没有暂存的译文，也没有写入过的译文：fix 只用来改交过的句子，请给这一节每个子句完整的一项`);
    const merged = applyFix(base, item);
    patched[item.clauseId] = String(merged.text);
    return merged;
  });
  const given = new Set(items.filter(isItem).map((item) => item.clauseId));
  const verses = new Set([...given].map(bcvOf));
  /** 这一节有没交的句子，要用已存的译文补齐。 */
  const fromStored = (bcv: number) => !drafts.has(bcv) && [...(stored.get(bcv)?.keys() ?? [])].some((clauseId) => !given.has(clauseId));
  for (const bcv of verses) {
    // 整节重交的不牵连已存的邻节；遍历时加进去的节接着也会走到
    const source = fromStored(bcv) ? known : (other: number) => drafts.get(other);
    for (const [other, joined] of [[bcv - 1, joinsPrevious(source(bcv))], [bcv + 1, joinsPrevious(source(bcv + 1))]] as const) {
      if (joined && source(other) && inRange(other)) verses.add(other);
    }
  }
  for (const bcv of verses) {
    for (const [clauseId, item] of known(bcv) ?? []) {
      if (!given.has(clauseId)) items.push(item);
    }
  }
  return { items, patched };
}

/** 重新分析后子句变少的节：从暂存、已存补进来的旧句子去掉；这次交来的照常留给校验。 */
export function dropRemoved(items: unknown[], submitted: unknown[], analyzed: Set<string>): unknown[] {
  const given = new Set(submitted.filter(isItem).map((item) => item.clauseId));
  return items.filter((item) => !isItem(item) || given.has(item.clauseId) || analyzed.has(item.clauseId));
}

/** 提交之后：没写入的节暂存，写入了的清掉。 */
export function keepDrafts(drafts: TranslationDrafts, items: unknown[], unwritten: Set<number>): void {
  const verses = new Map<number, Map<string, Item>>();
  for (const item of items.filter(isItem)) {
    const bcv = bcvOf(item.clauseId);
    verses.set(bcv, (verses.get(bcv) ?? new Map<string, Item>()).set(item.clauseId, item));
  }
  for (const [bcv, clauses] of verses) {
    if (unwritten.has(bcv)) drafts.set(bcv, clauses);
    else drafts.delete(bcv);
  }
}
