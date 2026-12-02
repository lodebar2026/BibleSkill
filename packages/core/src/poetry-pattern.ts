/**
 * 从成分对应（links）推出一个联的格局：同序、交错、部分交错，以及后一行承前省略了哪些成分。
 *
 * 字母按首行的成分排：a b c；第二行对应的成分标 a′ b′ c′，第三行 a″…。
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
  /** 可选：这一行有自己的谓语（限定动词）。有的话它不算承前省略首行的成分（诗 1:1 三行各有动词）。 */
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

export type StrophePattern = {
  slots: PatternSlot[];
  chains: PatternChain[];
  /** 第 k 行（k ≥ 1）与首行相比的顺序；对应不到两段时为 null。下标 0 恒为 null。 */
  orders: Array<PatternOrder | null>;
  /** 第 k 行承前省略的首行成分字母（只在给了成分、且这一行与首行有对应时算）。 */
  gaps: string[][];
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

  const slots: PatternSlot[] = headUnits.map((unit, index) => ({ member: 0, words: unit.words, label: headLetters[index], chain: unit.chain }));
  for (const [index, member] of members.entries()) {
    if (index === 0) {
      continue;
    }
    const primes = ['', '′', '″', '‴'][index] ?? '′'.repeat(index);
    const units = member.constituents
      ? member.constituents.map((words) => ({ words, chain: segments.find((segment) => segment.member === index && overlaps(segment.words, words))?.chain ?? null }))
      : segments.filter((segment) => segment.member === index).map((segment) => ({ words: segment.words, chain: segment.chain }));
    units.sort((a, b) => position(a.words, member) - position(b.words, member));
    for (const unit of units) {
      slots.push({ member: index, words: unit.words, label: unit.chain === null ? null : `${letterOfChain.get(unit.chain)}${primes}`, chain: unit.chain });
    }
  }

  const headOrder = new Map<number, number>();
  headUnits.forEach((unit, index) => {
    if (unit.chain !== null && !headOrder.has(unit.chain)) {
      headOrder.set(unit.chain, index);
    }
  });
  const orders: Array<PatternOrder | null> = [null];
  const gaps: string[][] = [[]];
  for (let index = 1; index < members.length; index += 1) {
    const sequence = slots.filter((slot) => slot.member === index && slot.chain !== null && headOrder.has(slot.chain))
      .map((slot) => headOrder.get(slot.chain!)!)
      .filter((value, i, all) => all.indexOf(value) === i);
    orders.push(orderOf(sequence));
    gaps.push(gapUnits[index].map((i) => headLetters[i]!));
  }

  const chains: PatternChain[] = [...letterOfChain].map(([chain, letter]) => ({
    index: chain,
    letter,
    kinds: [...(kinds.get(chain) ?? [])].sort((a, b) => WORD_PAIR_KINDS.indexOf(a) - WORD_PAIR_KINDS.indexOf(b)),
    ballast: ballast.has(chain),
  }));
  return { slots, chains, orders, gaps };
}

/** 一句话的格局名：如「交错」「同序，省略 a」；多行时按各行与首行比。 */
export function patternSummary(pattern: StrophePattern): string | undefined {
  const parts = pattern.orders.slice(1).map((order, i) => {
    const gap = pattern.gaps[i + 1];
    const text = [order ? PATTERN_ORDER_LABELS[order] : null, gap.length > 0 ? `省略 ${gap.join('')}` : null].filter(Boolean).join('，');
    return text || null;
  });
  if (parts.every((part) => part === null)) {
    return undefined;
  }
  const unique = [...new Set(parts.filter(Boolean))];
  return unique.length === 1 ? unique[0]! : parts.map((part, i) => `${i + 2} 行${part ?? '无对应'}`).join('；');
}
