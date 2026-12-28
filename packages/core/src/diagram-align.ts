/**
 * 译文与原文的词级对照：译文每个位置译的是哪些原文词。
 * 实词按 renderings 的对齐（align.ts）；没有 rendering 的虚词、代词等就近补上，语法带出的字（复数「们」等）另记（align-infer.ts）。
 * 结构图、对照阅读里译文片段带上这些词 id（DiagramText 的 w、g），悬停原文词加亮对应的中文，反过来也一样。
 */
import { partRanges, resolveAlignment } from './align.js';
import { completeCover, type AlignWord } from './align-infer.js';
import { clauseWords } from './clause-words.js';
import type { Token } from './db.js';
import { parseTokenRanges } from './ids.js';
import type { ClauseEntity, ClauseText } from './schemas.js';
import { addedRanges, parseFormatted } from './segments.js';

/** 要对照的译文；给了 formatted 时，推断避开补词。 */
type AlignText = Pick<ClauseText, 'renderings'> & Partial<Pick<ClauseText, 'formatted'>>;

/** 一个位置的对照：w 词义、g 语法带出的，都是原文词 id（空格分隔，按 id 排序）；k 是语法的来源（复数、属格…，「、」分隔）；没有为 ''。 */
export type WordCell = { w: string; g: string; k: string };

/** rendering 的 tokens（`id`、`首-末`，或逗号隔开的几段）所含的词 id；一段里的词不在 tokens 里时只取首末两词。 */
function rangeIds(range: string, tokens: Pick<Token, 'id'>[]): string[] {
  return parseTokenRanges(range).flatMap(([first, last]) => {
    if (first === last) {
      return [first];
    }
    const inside = tokens.filter((token) => token.id >= first && token.id <= last).map((token) => token.id);
    return inside.length > 0 ? inside : [first, last];
  });
}

const joined = (set: Set<string>) => [...set].sort().join(' ');

/**
 * 译文纯文本（补词不带括号）每个 UTF-16 下标上的对照。at 与译文对不上的 rendering 照 resolveAlignment 重新定位；译作 ∅ 的不占位置。
 * 给了 row（这一行译文所译子句的词，原文顺序）时补上没有 rendering 的词、分出语法带出的字。
 */
export function wordCover(text: AlignText, plain: string, tokens: Pick<Token, 'id'>[], row?: AlignWord[]): WordCell[] {
  return alignRow(text, plain, tokens, row).cells;
}

/** 同 wordCover，另给出靠推断对上的词（没有 rendering 的虚词、代词等）。 */
export function alignRow(text: AlignText, plain: string, tokens: Pick<Token, 'id'>[], row?: AlignWord[]): { cells: WordCell[]; inferred: string[] } {
  const lex: Array<Set<string>> = Array.from({ length: plain.length }, () => new Set<string>());
  const positions = resolveAlignment(plain, text.renderings);
  const skip = new Set<string>();
  text.renderings.forEach((rendering, index) => {
    const ids = rangeIds(rendering.tokens, row && row.length > 0 ? row : tokens);
    if (rendering.zh === '∅') {
      ids.forEach((id) => skip.add(id));
    }
    const start = positions[index];
    if (start === null) {
      return;
    }
    for (const [from, to] of partRanges(plain, rendering.zh, start) ?? []) {
      for (let offset = from; offset < to; offset += 1) {
        ids.forEach((id) => lex[offset].add(id));
      }
    }
  });
  if (!row || row.length === 0) {
    return { cells: lex.map((set) => ({ w: joined(set), g: '', k: '' })), inferred: [] };
  }
  const added = new Set<number>();
  for (const { start, end } of text.formatted ? addedRanges(parseFormatted(text.formatted)) : []) {
    for (let offset = start; offset < end; offset += 1) added.add(offset);
  }
  const { w, g, k, inferred } = completeCover(plain, lex, row, skip, added);
  return { cells: w.map((set, offset) => ({ w: joined(set), g: joined(g[offset]), k: [...k[offset]].join('、') })), inferred: [...inferred].sort() };
}

/** 片段上的对照字段：有才给。 */
export function cellFields(cell: WordCell | undefined): { w?: string; g?: string; gk?: string } {
  return { ...(cell?.w ? { w: cell.w } : {}), ...(cell?.g ? { g: cell.g, gk: cell.k } : {}) };
}

/** [from, to) 里对照变化的位置，连同 from、to（升序、不重复）。 */
export function coverCuts(cover: WordCell[], from: number, to: number): number[] {
  const key = (offset: number) => `${cover[offset]?.w}|${cover[offset]?.g}|${cover[offset]?.k}`;
  const cuts = [from];
  for (let offset = from + 1; offset < to; offset += 1) {
    if (key(offset) !== key(offset - 1)) {
      cuts.push(offset);
    }
  }
  if (to > from) {
    cuts.push(to);
  }
  return cuts;
}

/**
 * 每行译文（`${bcv}${sub}`）所译的原文词：首句与并进来的后几句（translationSpan 句，按节、子句顺序；
 * 末句可以并进下一节开头没有谓词的子句，徒 15:17c–18a）自身的词，按原文顺序。
 */
export function rowWords<T extends Pick<Token, 'id'>>(texts: ClauseText[], clauses: ClauseEntity[], tokens: T[]): Map<string, T[]> {
  const own = clauseWords(clauses, tokens);
  const rows = new Map<string, T[]>();
  const ordered = orderTexts(texts);
  ordered.forEach((head, index) => {
    if (head.translationSpan === 0) return;
    const group = ordered.slice(index, index + Math.max(1, head.translationSpan));
    const words = group.flatMap((text) => own.get(`${text.bcv}${text.sub}`) ?? []);
    rows.set(`${head.bcv}${head.sub}`, words.sort((a, b) => a.id.localeCompare(b.id)));
  });
  return rows;
}

/** 译文行按节、子句顺序排（a…z、aa…）。 */
export function orderTexts<T extends Pick<ClauseText, 'bcv' | 'sub'>>(texts: T[]): T[] {
  return [...texts].sort((a, b) => a.bcv - b.bcv || a.sub.length - b.sub.length || a.sub.localeCompare(b.sub));
}
