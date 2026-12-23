/**
 * 退回的译文暂存与补交：submit_translation 没写入的节，把模型交来的各子句留在内存里（本服务器进程，与模型会话同寿命），
 * 模型只补交有问题的几处，不必整节重写。
 *
 * - `{clauseId, fix: [{tokens, zh?, note?}]}`：改暂存的这一句里几个词的译法或说明，其余照旧；同一项里另给的字段（text、note、merge…）覆盖暂存的。
 * - 一节只交了几句完整的：没交的句子用暂存的补齐。
 * 合出来的整节照常走全部校验，标准不变。
 */
type Item = Record<string, unknown> & { clauseId: string };
type Fix = { tokens: string; zh?: string; note?: string };
type DraftRendering = { tokens: string; zh: string; note?: string };

/** 节 → 子句 id → 上次交来的那一项。 */
export type TranslationDrafts = Map<number, Map<string, Item>>;

const bcvOf = (clauseId: string) => Number(/^\d+/.exec(clauseId)?.[0] ?? NaN);
const isItem = (raw: unknown): raw is Item => typeof raw === 'object' && raw !== null && typeof (raw as Item).clauseId === 'string';

/** 译文里只出现一次时换掉这个词；对不准（没有、不止一处、「算…为」这类分段的）时不动，由校验指出译文里没有新译法。 */
function replaceOnce(text: string, from: string, to: string): string {
  const at = text.indexOf(from);
  return from && at >= 0 && text.indexOf(from, at + 1) < 0 ? text.slice(0, at) + to + text.slice(at + from.length) : text;
}

function applyFix(base: Item, item: Item): Item {
  if (!Array.isArray(item.fix)) throw new Error(`${item.clauseId} 的 fix 要写成数组：[{tokens, zh?, note?}]`);
  const { fix, ...own } = item;
  const renderings = [...((own.renderings ?? base.renderings ?? []) as DraftRendering[])];
  let text = String(own.text ?? base.text ?? '');
  for (const change of fix as Fix[]) {
    if (!change?.tokens) throw new Error(`${item.clauseId} 的 fix 每项都要有 tokens（写法与原 rendering 相同）`);
    const index = renderings.findIndex((rendering) => rendering.tokens === change.tokens);
    const old = renderings[index];
    if (!old) {
      if (!change.zh) throw new Error(`${item.clauseId} 暂存的译文里没有 ${change.tokens} 这条 rendering：tokens 照原来的写法，或给出 zh 作为新的一条`);
      renderings.push({ ...change, zh: change.zh });
      continue;
    }
    // 给了新的 text 就以它为准；没给时把译文里的旧词换成新词
    if (change.zh && change.zh !== old.zh && own.text === undefined) text = replaceOnce(text, old.zh, change.zh);
    renderings[index] = { ...old, ...change, zh: change.zh ?? old.zh };
  }
  return { ...base, ...own, text, renderings };
}

/** 开头并进上一节末句的节（首句 span=0）：两节要一起提交。 */
const joinsPrevious = (clauses: Map<string, Item> | undefined) => [...(clauses ?? [])].some(([clauseId, item]) => /\da$/.test(clauseId) && Number(item.span) === 0);

/**
 * 交来的几项与暂存的合成整节。patched：由 fix 改出来的句子现在的译文，返回给模型看。
 * inRange：跨节合译的另一节也在暂存里、又在本次范围内时一起带上。
 */
export function mergeDrafts(raw: unknown[], drafts: TranslationDrafts, inRange: (bcv: number) => boolean): { items: unknown[]; patched: Record<string, string> } {
  const patched: Record<string, string> = {};
  const items = raw.map((item) => {
    if (!isItem(item) || item.fix === undefined) return item;
    const base = drafts.get(bcvOf(item.clauseId))?.get(item.clauseId);
    if (!base) throw new Error(`${item.clauseId} 没有暂存的译文（已经写入，或没有提交过）：fix 只用来补交退回的节，要改已写入的节请整节提交`);
    const merged = applyFix(base, item);
    patched[item.clauseId] = String(merged.text);
    return merged;
  });
  const given = new Set(items.filter(isItem).map((item) => item.clauseId));
  const verses = new Set([...given].map(bcvOf));
  for (const bcv of verses) {
    // 遍历时加进去的节接着也会走到
    for (const [other, joined] of [[bcv - 1, joinsPrevious(drafts.get(bcv))], [bcv + 1, joinsPrevious(drafts.get(bcv + 1))]] as const) {
      if (joined && drafts.has(other) && inRange(other)) verses.add(other);
    }
  }
  for (const bcv of verses) {
    for (const [clauseId, item] of drafts.get(bcv) ?? []) {
      if (!given.has(clauseId)) items.push(item);
    }
  }
  return { items, patched };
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
