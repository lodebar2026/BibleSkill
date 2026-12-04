/**
 * 译文与原文的词级对照：译文每个位置译的是哪些原文词（按 renderings 的对齐，见 align.ts）。
 * 结构图、对照阅读里译文片段带上这些词 id（DiagramText 的 w），悬停原文词加亮对应的中文，反过来也一样。
 * 只有给了 rendering 的词（实词）对得上；冠词、连词、代词词尾、补词等没有对照，那部分中文不带 w。
 */
import { partRanges, resolveAlignment } from './align.js';
import type { Token } from './db.js';
import { parseTokenRange } from './ids.js';
import type { ClauseText } from './schemas.js';

/** rendering 的 tokens（`id` 或 `首-末`）所含的词 id；区间内的词不在 tokens 里时只取首末两词。 */
function rangeIds(range: string, tokens: Pick<Token, 'id'>[]): string[] {
  const [first, last] = parseTokenRange(range);
  if (first === last) {
    return [first];
  }
  const inside = tokens.filter((token) => token.id >= first && token.id <= last).map((token) => token.id);
  return inside.length > 0 ? inside : [first, last];
}

/**
 * 译文纯文本（补词不带括号）每个 UTF-16 下标上所译的原文词 id（空格分隔，按 id 排序），没有对照的为 ''。
 * at 与译文对不上的 rendering 照 resolveAlignment 重新定位；译作 ∅ 的不占位置。
 */
export function wordCover(text: Pick<ClauseText, 'renderings'>, plain: string, tokens: Pick<Token, 'id'>[]): string[] {
  const cover: string[][] = Array.from({ length: plain.length }, () => []);
  const positions = resolveAlignment(plain, text.renderings);
  text.renderings.forEach((rendering, index) => {
    const start = positions[index];
    if (start === null) {
      return;
    }
    const ids = rangeIds(rendering.tokens, tokens);
    for (const [from, to] of partRanges(plain, rendering.zh, start) ?? []) {
      for (let offset = from; offset < to; offset += 1) {
        cover[offset].push(...ids);
      }
    }
  });
  return cover.map((ids) => [...new Set(ids)].sort().join(' '));
}

/** [from, to) 里对照变化的位置，连同 from、to（升序、不重复）。 */
export function coverCuts(cover: string[], from: number, to: number): number[] {
  const cuts = [from];
  for (let offset = from + 1; offset < to; offset += 1) {
    if (cover[offset] !== cover[offset - 1]) {
      cuts.push(offset);
    }
  }
  if (to > from) {
    cuts.push(to);
  }
  return cuts;
}
