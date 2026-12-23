/**
 * 从成分对应（links）推出一个联的格局：同序、交错、部分交错，以及后一行承前省略了哪些成分。
 *
 * 字母按首行的成分排：a b c；第二行对应的成分标 a′ b′ c′，第三行 a″…。撇号按这条对应链出现的次数加（承前省略也算一次），
 * 首行之外才出现的链第一次出现不加撇号（a // a′ b // a″ b′）。
 * 给了每行的成分（结构图的 chips）时，首行没有对应、能省略的成分（谓语、主语、宾语等）在后一行算省略（abc // b′c′ 的 a），
 * 后一行自己有谓语时不算；没给成分时只看对应的几段。首行没对应也没被省略的成分不标字母。
 */
import { parseTokenRange } from './ids.js';
import { WORD_PAIR_KINDS, type PoetryLink, type WordPairKind } from './poetry-schema.js';

export type PatternMember = {
  id: string;
  /** 这一行（或子句）的词 id，按经文顺序。 */
  words: string[];
  /** 可选：这一行的成分（每项是一段词 id），按先后排；连词等虚成分不要放进来。 */
  constituents?: string[][];
  /** 可选：这一行有自己的谓语（限定动词，或名词句的表语）。有的话它不算承前省略首行的成分（诗 1:1 三行各有动词，拿 2:6b 是名词句）。 */
  ownPredicate?: boolean;
  /** 可选（首行用）：与 constituents 一一对应，这个成分能不能被后一行省略（谓语、主语、宾语、表语能；连词、状语、呼格不算）。 */
  gappable?: boolean[];
};

export type PatternOrder = 'parallel' | 'chiastic' | 'partial-chiastic';
export const PATTERN_ORDER_LABELS: Record<PatternOrder, string> = { parallel: '同序', chiastic: '交错', 'partial-chiastic': '部分交错' };

export type PatternSlot = {
  member: number;
  /** 一段词 id。 */
  words: string[];
  /** 如 a、b′、c″；没有对应的后行新成分为 null。 */
  label: string | null;
  /** 对应链的编号（同一链的几段互相对应）；没有对应为 null。 */
  chain: number | null;
};

export type PatternChain = { index: number; letter: string; kinds: WordPairKind[]; ballast: boolean };

/** 相邻、可按列对齐的几行（from、to 是行的下标，至少两行）；columns 是各列的字母，按这组首行的原文语序排（拿 2:5 二、三行是 b、a）。 */
export type PatternRun = { from: number; to: number; columns: string[] };

export type StrophePattern = {
  slots: PatternSlot[];
  chains: PatternChain[];
  /**
   * 第 k 行（k ≥ 1）的顺序：与首行比；与首行对应不到两段时，与前面第一个对应得上两段的行比（拿 2:3 首行只有一段对应，
   * 二、三行之间同序）。都比不出时为 null。下标 0 恒为 null。
   */
  orders: Array<PatternOrder | null>;
  /** 与 orders 一一对应：第 k 行是跟哪一行比出顺序的（0 为首行）；比不出时为 null。 */
  orderBases: Array<number | null>;
  /** 第 k 行承前省略的首行成分字母（只在给了成分、且这一行与首行有对应时算）。 */
  gaps: string[][];
  /** 与 gaps 一一对应，带撇号的标法（∅ 占位上写的，如 b′）。 */
  gapLabels: string[][];
  runs: PatternRun[];
};

const LETTERS = 'abcdefghijklmnopqrstuvwxyz';

function expand(range: string, words: string[]): string[] {
  const [first, last] = parseTokenRange(range);
  return words.filter((id) => id >= first && id <= last);
}

function overlaps(a: string[], b: string[]): boolean {
  const set = new Set(a);
  return b.some((id) => set.has(id));
}

function memberOf(range: string[], members: PatternMember[]): number {
  return members.findIndex((member) => range.length > 0 && range.every((id) => member.words.includes(id)));
}

/** 按 links 把各段连成对应链（a、b 两端在同一链里）。 */
function buildChains(links: PoetryLink[], members: PatternMember[]) {
  const segments: Array<{ member: number; words: string[]; chain: number }> = [];
  const parent: number[] = [];
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  const segmentFor = (range: string): number => {
    const words = members.flatMap((member) => expand(range, member.words));
    const member = memberOf(words, members);
    const existing = segments.findIndex((segment) => segment.member === member && overlaps(segment.words, words));
    if (existing >= 0) {
      return existing;
    }
    segments.push({ member, words, chain: segments.length });
    parent.push(parent.length);
    return segments.length - 1;
  };
  const kinds = new Map<number, Set<WordPairKind>>();
  const ballast = new Set<number>();
  links.forEach((link) => {
    const a = segmentFor(link.a);
    const b = segmentFor(link.b);
    parent[find(b)] = find(a);
    if (link.ballast) {
      ballast.add(b);
    }
  });
  links.forEach((link) => {
    const root = find(segmentFor(link.a));
    kinds.set(root, new Set([...(kinds.get(root) ?? []), link.kind]));
  });
  segments.forEach((segment, index) => {
    segment.chain = find(index);
  });
  return { segments: segments.filter((segment) => segment.member >= 0), kinds, ballast: new Set([...ballast].map(find)) };
}

function orderOf(sequence: number[]): PatternOrder | null {
  if (sequence.length < 2) {
    return null;
  }
  const pairs = sequence.flatMap((x, i) => sequence.slice(i + 1).map((y) => x < y));
  if (pairs.every(Boolean)) {
    return 'parallel';
  }
  return pairs.every((value) => !value) ? 'chiastic' : 'partial-chiastic';
}

/**
 * 哪几行可以按列对齐：从一行起逐行往后并，与已有的列至少两个字母相同、先后一致才并（已并了两行的，后面的行一个字母相同也并）；
 * 并不进来就断开，从那一行重新起。sequences 是各行的字母（去撇号，按先后，不重复），gaps 是各行省略的字母。
 */
function alignRuns(sequences: string[][], gaps: string[][]): PatternRun[] {
  const runs: PatternRun[] = [];
  let from = 0;
  while (from < sequences.length) {
    const columns = [...sequences[from]];
    let to = from;
    for (let next = from + 1; next < sequences.length; next += 1) {
      const at = sequences[next].map((letter) => columns.indexOf(letter)).filter((index) => index >= 0);
      if (at.length < (to > from ? 1 : 2) || at.some((index, i) => i > 0 && index < at[i - 1])) {
        break;
      }
      // 这一行新出现的字母插在前一个字母之后
      let last = -1;
      for (const letter of sequences[next]) {
        const index = columns.indexOf(letter);
        if (index >= 0) {
          last = index;
        } else {
          last += 1;
          columns.splice(last, 0, letter);
        }
      }
      to = next;
    }
    if (to > from) {
      // 省略的字母不在列里（首行不在这一组）时按字母位置补一列，放 ∅
      for (const letter of new Set(gaps.slice(from, to + 1).flat())) {
        if (!columns.includes(letter)) {
          const index = columns.findIndex((item) => item > letter);
          columns.splice(index < 0 ? columns.length : index, 0, letter);
        }
      }
      runs.push({ from, to, columns });
    }
    from = to + 1;
  }
  return runs;
}

export function strophePattern(members: PatternMember[], links: PoetryLink[]): StrophePattern {
  const { segments, kinds, ballast } = buildChains(links, members);
  const firstWord = (words: string[]) => words.reduce((min, id) => (id < min ? id : min), words[0] ?? '');
  const position = (words: string[], member: PatternMember) => member.words.indexOf(firstWord(words));

  // 首行的单位：给了成分就用成分（没对应的成分也排字母），否则用首行里对应的几段
  const head = members[0];
  const headUnits: Array<{ words: string[]; chain: number | null }> = head.constituents
    ? head.constituents.map((words) => ({ words, chain: segments.find((segment) => segment.member === 0 && overlaps(segment.words, words))?.chain ?? null }))
    : segments.filter((segment) => segment.member === 0).map((segment) => ({ words: segment.words, chain: segment.chain }));
  headUnits.sort((a, b) => position(a.words, head) - position(b.words, head));

  // 各行承前省略的首行成分（下标）：这一行与首行有对应、自己没有谓语时，首行能省略的成分在这一行没有对应的就是省略
  const unitGappable = head.constituents
    ? headUnits.map((unit) => head.gappable?.[head.constituents!.indexOf(unit.words)] ?? true)
    : [];
  const gapUnits: number[][] = [[]];
  for (let index = 1; index < members.length; index += 1) {
    const member = members[index];
    const present = new Set(segments.filter((segment) => segment.member === index).map((segment) => segment.chain));
    const related = headUnits.some((unit) => unit.chain !== null && present.has(unit.chain));
    gapUnits.push(head.constituents && related && !member.ownPredicate
      ? headUnits.flatMap((unit, i) => (unitGappable[i] && (unit.chain === null || !present.has(unit.chain)) ? [i] : []))
      : []);
  }
  const gapped = new Set(gapUnits.flat());

  // 字母只给有对应或被省略的成分（首行其余的成分不标，免得像有对应）
  const letterOfChain = new Map<number, string>();
  const headLetters: Array<string | null> = [];
  let next = 0;
  headUnits.forEach((unit, index) => {
    if (unit.chain === null && !gapped.has(index)) {
      headLetters.push(null);
      return;
    }
    const letter = unit.chain !== null && letterOfChain.has(unit.chain) ? letterOfChain.get(unit.chain)! : LETTERS[next] ?? `x${next}`;
    if (!(unit.chain !== null && letterOfChain.has(unit.chain))) {
      next += 1;
    }
    headLetters.push(letter);
    if (unit.chain !== null) {
      letterOfChain.set(unit.chain, letter);
    }
  });
  // 首行之外才出现的对应链（如只在二、三行之间对应）接着排字母
  for (const member of members.keys()) {
    const own = segments.filter((segment) => segment.member === member).sort((a, b) => position(a.words, members[member]) - position(b.words, members[member]));
    for (const segment of own) {
      if (!letterOfChain.has(segment.chain)) {
        letterOfChain.set(segment.chain, LETTERS[next] ?? `x${next}`);
        next += 1;
      }
    }
  }

  // 撇号：这条链（或首行没对应、被省略的成分）前面已出现过几次
  const seen = new Map<string, number>();
  const keyOf = (chain: number | null, headUnit?: number) => (chain !== null ? `c${chain}` : `u${headUnit}`);
  const primeOf = (key: string) => {
    const count = seen.get(key) ?? 0;
    return ['', '′', '″', '‴'][count] ?? '′'.repeat(count);
  };
  const slots: PatternSlot[] = headUnits.map((unit, index) => ({ member: 0, words: unit.words, label: headLetters[index], chain: unit.chain }));
  headUnits.forEach((unit, index) => {
    if (headLetters[index]) {
      seen.set(keyOf(unit.chain, index), 1);
    }
  });
  const gapLabels: string[][] = [[]];
  for (const [index, member] of members.entries()) {
    if (index === 0) {
      continue;
    }
    const units = member.constituents
      ? member.constituents.map((words) => ({ words, chain: segments.find((segment) => segment.member === index && overlaps(segment.words, words))?.chain ?? null }))
      : segments.filter((segment) => segment.member === index).map((segment) => ({ words: segment.words, chain: segment.chain }));
    units.sort((a, b) => position(a.words, member) - position(b.words, member));
    for (const unit of units) {
      slots.push({ member: index, words: unit.words, label: unit.chain === null ? null : `${letterOfChain.get(unit.chain)}${primeOf(keyOf(unit.chain))}`, chain: unit.chain });
    }
    const gapKeys = gapUnits[index].map((i) => keyOf(headUnits[i].chain, i));
    gapLabels.push(gapUnits[index].map((i, k) => `${headLetters[i]}${primeOf(gapKeys[k])}`));
    const present = new Set([...units.flatMap((unit) => (unit.chain === null ? [] : [keyOf(unit.chain)])), ...gapKeys]);
    present.forEach((key) => seen.set(key, (seen.get(key) ?? 0) + 1));
  }

  // 各行里对应链的先后（同一链只取第一段）
  const orderIn = (member: number) => {
    const map = new Map<number, number>();
    slots.filter((slot) => slot.member === member && slot.chain !== null).forEach((slot, i) => {
      if (!map.has(slot.chain!)) {
        map.set(slot.chain!, i);
      }
    });
    return map;
  };
  const orderMaps = members.map((_, index) => orderIn(index));
  const orders: Array<PatternOrder | null> = [null];
  const orderBases: Array<number | null> = [null];
  const gaps: string[][] = [[]];
  for (let index = 1; index < members.length; index += 1) {
    let order: PatternOrder | null = null;
    let orderBase: number | null = null;
    for (let base = 0; base < index && order === null; base += 1) {
      const reference = orderMaps[base];
      const sequence = [...orderMaps[index].keys()].filter((chain) => reference.has(chain)).map((chain) => reference.get(chain)!);
      order = orderOf(sequence);
      orderBase = order === null ? null : base;
    }
    orders.push(order);
    orderBases.push(orderBase);
    gaps.push(gapUnits[index].map((i) => headLetters[i]!));
  }

  const chains: PatternChain[] = [...letterOfChain].map(([chain, letter]) => ({
    index: chain,
    letter,
    kinds: [...(kinds.get(chain) ?? [])].sort((a, b) => WORD_PAIR_KINDS.indexOf(a) - WORD_PAIR_KINDS.indexOf(b)),
    ballast: ballast.has(chain),
  }));
  const sequences = members.map((_, index) => [...new Set(slots
    .filter((slot) => slot.member === index && slot.label)
    .map((slot) => slot.label!.replace(/[′″‴]/g, '')))]);
  return { slots, chains, orders, orderBases, gaps, gapLabels, runs: alignRuns(sequences, gaps) };
}

/**
 * 三行联里有一行自成一意、与另两行没有成分对应，另两行彼此平行（至少两段对应）时，按整行写格局：
 * A / B / B′（拿 2:3）、A / A′ / B、A / B / A′。名目依 Watson, Classical Hebrew Poetry 的三行联分类。
 */
function linePattern(pattern: StrophePattern): string | null {
  if (pattern.orders.length !== 3) {
    return null;
  }
  const chains = [0, 1, 2].map((member) => new Set(pattern.slots.filter((slot) => slot.member === member).flatMap((slot) => slot.chain ?? [])));
  const shared = (x: number, y: number) => [...chains[x]].filter((chain) => chains[y].has(chain)).length;
  const alone = [0, 1, 2].filter((member) => [0, 1, 2].every((other) => other === member || shared(member, other) === 0));
  if (alone.length !== 1) {
    return null;
  }
  const [x, y] = [0, 1, 2].filter((member) => member !== alone[0]);
  return shared(x, y) >= 2 ? ['A / B / B′', 'A / B / A′', 'A / A′ / B'][alone[0]] : null;
}

/**
 * 一句话的格局名：如「交错」「同序，省略 a」；多行时按各行与首行比。
 * 首行之外的几行彼此同序的另写明是哪几行（拿 2:5「2 行交错；3 行部分交错；2–3 行同序」）；三行联有一行独立的，前面加整行的格局（拿 2:3「A / B / B′；2–3 行同序」）。
 */
export function patternSummary(pattern: StrophePattern): string | undefined {
  const laterRuns = pattern.runs.filter((run) => run.from > 0);
  const parts = pattern.orders.slice(1).flatMap((order, i) => {
    const row = i + 1;
    const orderBase = pattern.orderBases[row];
    const gap = pattern.gaps[row];
    // 跟首行之外的行比出来的：同在一组里的由后面的「2–3 行同序」说明
    const inRun = !!orderBase && laterRuns.some((run) => run.from <= orderBase && row <= run.to);
    const orderText = order && !inRun ? `${orderBase ? `与 ${orderBase + 1} 行` : ''}${PATTERN_ORDER_LABELS[order]}` : null;
    const text = [orderText, gap.length > 0 ? `省略 ${gap.join('')}` : null].filter(Boolean).join('，') || null;
    return text === null && inRun ? [] : [{ row, text }];
  });
  const unique = [...new Set(parts.flatMap((part) => part.text ?? []))];
  const texts = unique.length > 1 ? parts.map((part) => `${part.row + 1} 行${part.text ?? '无对应'}`) : unique;
  return [...[linePattern(pattern) ?? []].flat(), ...texts, ...laterRuns.map((run) => `${run.from + 1}–${run.to + 1} 行同序`)].join('；') || undefined;
}
