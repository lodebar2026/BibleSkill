/**
 * 子句分析对照：本项目与参照项目（reference-project.ts，词 id 已换成本库的）的子句切分、挂靠、修饰对象、子句类型逐节比较，
 * 列出差异给模型判断（对照纠错）。机械比较，只去掉明显不影响理解的差别：
 * - 切分只差连词、冠词、小品词之类非实词归前句还是归后句的，不报；
 * - 一方没写 modifies 或 type（参照项目有的章没标）的，不比；
 * - 类型只比动词形式与子句种类（XQtl / Qtl0 / QtlX 算同一种，只是语序不同）。
 */
import { clauseWords } from './clause-words.js';
import { isContentWord } from './content-word.js';
import type { ReferenceClause } from './reference-project.js';

export type DiffToken = { id: string; bcv: number; surface: string; morph: string; strong: string };

export type OurClause = { id: string; type: string; parentId: string | null; modifies: string | null; firstWordId: string; lastWordId: string };

export const STRUCTURE_DIFF_KINDS = ['boundary', 'parent', 'modifies', 'type'] as const;
export type StructureDiffKind = typeof STRUCTURE_DIFF_KINDS[number];

export type StructureDiff = {
  bcv: number;
  kind: StructureDiffKind;
  /** 本项目的子句 id。 */
  clauses: string[];
  ours: string;
  theirs: string;
};

const MAX_WORDS = 8;

function wordsText(words: DiffToken[]): string {
  const surfaces = words.map((word) => word.surface);
  return surfaces.length > MAX_WORDS ? `${surfaces.slice(0, 4).join(' ')} … ${surfaces.slice(-3).join(' ')}` : surfaces.join(' ');
}

/** 类型码的动词形式与子句种类：去掉表示语序的 X、0（XQtl、Qtl0、QtlX → Qtl）。 */
export function clauseKind(type: string): string {
  return type.trim().replace(/^X(?=[A-Z])/, '').replace(/[X0]$/, '');
}

function parseRange(range: string): [string, string] {
  const [first, last = first] = range.split('-');
  return [first, last];
}

function overlaps(a: [string, string], b: [string, string]): boolean {
  return a[0] <= b[1] && b[0] <= a[1];
}

/** 各子句自身的词；参照项目「同30b」的续接片段并回 30b。 */
function ownership(clauses: Array<{ id: string; firstWordId: string; lastWordId: string; continues?: string }>, tokens: DiffToken[]): Map<string, string> {
  const owner = new Map<string, string>();
  const ids = new Set(clauses.map((clause) => clause.id));
  for (const [clauseId, words] of clauseWords(clauses, tokens)) {
    const clause = clauses.find((item) => item.id === clauseId)!;
    const target = clause.continues && ids.has(clause.continues) ? clause.continues : clauseId;
    words.forEach((word) => owner.set(word.id, target));
  }
  return owner;
}

type Linked = { id: string; parentId: string | null; continues?: string };

/** 沿母句往上走到本组里最上层的子句（母句不在本组即停）。 */
function rootIn(id: string, group: Set<string>, clauses: Map<string, Linked>): string {
  let current = id;
  for (let guard = 0; guard < 50; guard += 1) {
    const parent = clauses.get(current)?.parentId;
    if (!parent || !group.has(parent)) return current;
    current = parent;
  }
  return current;
}

/** 两边的子句各自并到本组最上层后，按词的归属一一对应（只差非实词的不算）。 */
function sameAfterCollapse(
  o: string[], t: string[],
  ourWords: Map<string, string[]>, theirWords: Map<string, string[]>,
  ours: Linked[], theirs: Linked[],
  byId: Map<string, DiffToken>,
): boolean {
  const ourSet = new Set(o);
  const theirSet = new Set(t);
  const ourMap = new Map(ours.map((clause) => [clause.id, clause]));
  const theirMap = new Map(theirs.map((clause) => [clause.id, clause]));
  const ourRoot = new Map<string, string>();
  const theirRoot = new Map<string, string>();
  o.forEach((id) => (ourWords.get(id) ?? []).forEach((word) => ourRoot.set(word, rootIn(id, ourSet, ourMap))));
  t.forEach((id) => (theirWords.get(id) ?? []).forEach((word) => theirRoot.set(word, rootIn(id, theirSet, theirMap))));
  const forward = new Map<string, Set<string>>();
  const backward = new Map<string, Set<string>>();
  for (const [word, ourTop] of ourRoot) {
    const theirTop = theirRoot.get(word);
    const token = byId.get(word);
    if (!theirTop || !token || !isContentWord(token.morph, token.strong)) continue;
    forward.set(ourTop, (forward.get(ourTop) ?? new Set()).add(theirTop));
    backward.set(theirTop, (backward.get(theirTop) ?? new Set()).add(ourTop));
  }
  return [...forward.values(), ...backward.values()].every((set) => set.size === 1);
}

/**
 * 比较一段经文（可以多节）的子句分析。只比两边都有分析的节；tokens 是这些节的全部词（按词序）。
 */
export function diffStructure(tokens: DiffToken[], ours: OurClause[], theirs: ReferenceClause[]): StructureDiff[] {
  const verseOf = (id: string) => Number(id.slice(1, 9));
  const ourVerses = new Set(ours.map((clause) => verseOf(clause.firstWordId)));
  const theirVerses = new Set(theirs.map((clause) => clause.bcv));
  const shared = tokens.filter((token) => ourVerses.has(token.bcv) && theirVerses.has(token.bcv));
  const ourOwner = ownership(ours, shared);
  const theirOwner = ownership(theirs, shared);
  const byId = new Map(shared.map((token) => [token.id, token]));

  // 两边的子句按共有的词连成连通块：一对一且词完全相同的是同一个子句
  const ourWords = new Map<string, string[]>();
  const theirWords = new Map<string, string[]>();
  for (const token of shared) {
    const o = ourOwner.get(token.id);
    const t = theirOwner.get(token.id);
    if (o) ourWords.set(o, [...(ourWords.get(o) ?? []), token.id]);
    if (t) theirWords.set(t, [...(theirWords.get(t) ?? []), token.id]);
  }
  const parent = new Map<string, string>();
  const find = (key: string): string => {
    const up = parent.get(key) ?? key;
    if (up === key) return key;
    const root = find(up);
    parent.set(key, root);
    return root;
  };
  const union = (a: string, b: string) => parent.set(find(a), find(b));
  for (const token of shared) {
    const o = ourOwner.get(token.id);
    const t = theirOwner.get(token.id);
    if (o && t) union(`o:${o}`, `t:${t}`);
  }
  const groups = new Map<string, { ours: Set<string>; theirs: Set<string> }>();
  for (const token of shared) {
    const o = ourOwner.get(token.id);
    const t = theirOwner.get(token.id);
    if (!o || !t) continue;
    const root = find(`o:${o}`);
    const group = groups.get(root) ?? { ours: new Set(), theirs: new Set() };
    group.ours.add(o);
    group.theirs.add(t);
    groups.set(root, group);
  }

  const diffs: StructureDiff[] = [];
  const matched = new Map<string, string>(); // 参照子句 id → 本项目子句 id
  const ourLabel = (id: string) => `${id.replace(/^\d+?(\d{3})([a-z]+)$/, (_, v: string, s: string) => `${Number(v)}${s}`)}`;
  const ourText = (id: string) => `${ourLabel(id)}〔${wordsText((ourWords.get(id) ?? []).map((word) => byId.get(word)!))}〕`;
  const theirText = (id: string) => `〔${wordsText((theirWords.get(id) ?? []).map((word) => byId.get(word)!))}〕`;

  for (const group of groups.values()) {
    const o = [...group.ours];
    const t = [...group.theirs];
    if (o.length === 1 && t.length === 1) {
      matched.set(t[0], o[0]);
      const left = ourWords.get(o[0]) ?? [];
      const right = theirWords.get(t[0]) ?? [];
      if (left.length === right.length) continue;
    }
    // 只差非实词归属的：两边子句数相同，且按最大重叠配对后，换了句的词都不是实词
    if (o.length === t.length) {
      const pairs = o.map((ourId) => {
        const words = new Set(ourWords.get(ourId) ?? []);
        const best = t.map((theirId) => ({ theirId, overlap: (theirWords.get(theirId) ?? []).filter((word) => words.has(word)).length }))
          .sort((a, b) => b.overlap - a.overlap)[0];
        return { ourId, theirId: best.theirId };
      });
      const oneToOne = new Set(pairs.map((pair) => pair.theirId)).size === pairs.length;
      const moved = pairs.flatMap(({ ourId, theirId }) => {
        const theirSet = new Set(theirWords.get(theirId) ?? []);
        return (ourWords.get(ourId) ?? []).filter((word) => !theirSet.has(word));
      });
      if (oneToOne && moved.every((word) => { const token = byId.get(word)!; return !isContentWord(token.morph, token.strong); })) {
        pairs.forEach((pair) => matched.set(pair.theirId, pair.ourId));
        continue;
      }
    }
    // 只是切分粗细不同：一方把从句单切出来、另一方留在母句里（关系从句、不定式、לֵאמֹר 等）。从句并回本组里的母句后两边一致，不报
    if (sameAfterCollapse(o, t, ourWords, theirWords, ours, theirs, byId)) {
      continue;
    }
    const sortedOurs = o.sort();
    const sortedTheirs = t.sort((a, b) => (theirWords.get(a)?.[0] ?? '').localeCompare(theirWords.get(b)?.[0] ?? ''));
    diffs.push({
      bcv: verseOf(ourWords.get(sortedOurs[0])![0]),
      kind: 'boundary',
      clauses: sortedOurs,
      ours: `切成 ${o.length} 句：${sortedOurs.map(ourText).join(' ')}`,
      theirs: `切成 ${t.length} 句：${sortedTheirs.map(theirText).join(' ')}`,
    });
  }

  const ourById = new Map(ours.map((clause) => [clause.id, clause]));
  const theirById = new Map(theirs.map((clause) => [clause.id, clause]));
  for (const [theirId, ourId] of matched) {
    const our = ourById.get(ourId);
    const their = theirById.get(theirId);
    if (!our || !their) continue;
    const bcv = verseOf(our.firstWordId);
    // 挂靠：参照的母句也配上了本项目的子句才比（母句在范围外或切法不同时不比）
    const theirParent = their.parentId === null ? null : matched.get(their.parentId);
    if (theirParent !== undefined && theirParent !== our.parentId) {
      diffs.push({
        bcv, kind: 'parent', clauses: [ourId],
        ours: our.parentId ? `${ourText(ourId)} 挂在 ${ourText(our.parentId)}` : `${ourText(ourId)} 是独立句`,
        theirs: theirParent ? `挂在 ${ourText(theirParent)}` : '是独立句',
      });
    }
    // 修饰对象：两边所指的词在本项目同一个子句里才比（在不同子句时是母句不同，由切分、挂靠反映）
    if (our.modifies && their.modifies && !overlaps(parseRange(our.modifies), their.modifies)
      && ourOwner.get(parseRange(our.modifies)[0]) === ourOwner.get(their.modifies[0])) {
      const words = (range: [string, string]) => wordsText(shared.filter((token) => token.id >= range[0] && token.id <= range[1]));
      diffs.push({
        bcv, kind: 'modifies', clauses: [ourId],
        ours: `${ourText(ourId)} 修饰 ${words(parseRange(our.modifies))}`,
        theirs: `修饰 ${words(their.modifies)}`,
      });
    }
    const ourKind = clauseKind(our.type);
    const theirKind = clauseKind(their.type);
    if (/^[A-Z]/.test(ourKind) && /^[A-Z]/.test(theirKind) && ourKind !== theirKind) {
      diffs.push({ bcv, kind: 'type', clauses: [ourId], ours: `${ourText(ourId)} ${our.type}`, theirs: their.type });
    }
  }
  return diffs.sort((a, b) => a.bcv - b.bcv || a.clauses[0].localeCompare(b.clauses[0]));
}
