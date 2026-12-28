/**
 * 改译一处：用户在对照阅读里选中原文词或译文文字，就地写新译法，同时改译文正文与用词对照。
 * 纯函数，浏览器端也用（@bs/core/revise：改译表单先显示现译）。
 *
 * - 原文侧：找本行覆盖这些词的对照，按对齐位置换掉它们在译文里的那段文字，几条并成一条 `首-末` 对照。
 *   一条对照都没有、译法不连续（「受…苦」）、落不到译文上、几条在译文里不相连时报错，请用户改选译文文字或到「译文」页改。
 * - 译文侧：给出原文字与行内偏移（偏移对不上时找唯一出现处），换成新文字；与这段正好重合的对照跟着改。
 * 两侧都只在一个分段内换字：跨了补词与普通段的边界时报错。其余对照在改动之前的位置不变、之后的顺移，压在改动上的去掉 at，存盘时重新定位。
 */
import { partRanges, renderingParts, resolveAlignment } from './align.js';
import { joinTokenRanges, parseTokenRanges, tokenRangesOverlap } from './ids.js';
import { parseFormatted, plainText, type Segment } from './segments.js';
import type { ClauseText, Rendering } from './schemas.js';

const NOT_TRANSLATED = '∅';
const first = (range: string) => parseTokenRanges(range)[0][0];
const last = (range: string) => parseTokenRanges(range).at(-1)![1];
const keyOf = (row: ClauseText) => `${row.bcv}${row.sub}`;

/** 要换掉的一段：本行纯文本里 [at, at + from.length)。tokens 有值时是原文侧，换完写成这一条对照。 */
export type Revision = { key: string; at: number; from: string; tokens?: string; covered: Rendering[] };

/** 原文侧：本行里覆盖这些词的对照合成的一段。 */
export function locateWords(row: ClauseText, wordIds: string[]): Revision {
  const ids = [...wordIds].sort();
  const [lo, hi] = [ids[0], ids.at(-1)!];
  const covered = row.renderings.filter((item) => (item.tokens.includes(',')
    ? ids.some((id) => tokenRangesOverlap(item.tokens, id)) : first(item.tokens) <= hi && lo <= last(item.tokens)));
  if (covered.length === 0) {
    throw new Error('这个词没有用词对照：请选中译文里对应的字来改');
  }
  const plain = plainText(parseFormatted(row.formatted));
  const positions = resolveAlignment(plain, row.renderings);
  const spans = covered.map((item) => {
    const at = positions[row.renderings.indexOf(item)];
    if (item.zh === NOT_TRANSLATED || at === null || renderingParts(item.zh).length !== 1) {
      throw new Error(`「${item.zh}」${item.zh === NOT_TRANSLATED ? '是有意不译' : '在译文里不连续或找不到'}：请选中译文里的字来改，或到「译文」页改`);
    }
    return { at, end: partRanges(plain, item.zh, at)![0][1] };
  }).sort((a, b) => a.at - b.at);
  for (let i = 1; i < spans.length; i += 1) {
    if (spans[i].at !== spans[i - 1].end) {
      throw new Error('选中的几个词在译文里不相连：请一个个改');
    }
  }
  const at = spans[0].at;
  const end = Math.max(...spans.map((span) => span.end));
  const tokenIds = [...covered.flatMap((item) => [first(item.tokens), last(item.tokens)]), ...ids].sort();
  // 有分段的对照（动词 + 隔开的介词）时逐段合并，不把中间的词包进来
  const tokens = covered.some((item) => item.tokens.includes(',')) ? joinTokenRanges([...covered.map((item) => item.tokens), ...ids])
    : tokenIds[0] === tokenIds.at(-1) ? tokenIds[0] : `${tokenIds[0]}-${tokenIds.at(-1)}`;
  return { key: keyOf(row), at, from: plain.slice(at, end), tokens, covered };
}

/** 译文侧：rows 是这一节有译文的各行；key 给了就只在那一行找。at 处正是 from 就用它，否则取唯一出现处。 */
export function locateText(rows: ClauseText[], from: string, key?: string, at?: number): Revision {
  if (!from) {
    throw new Error('没有选中文字');
  }
  const candidates = rows.filter((row) => row.translationSpan > 0 && (!key || keyOf(row) === key));
  const hit = candidates.find((row) => at !== undefined && plainText(parseFormatted(row.formatted)).startsWith(from, at));
  if (hit) {
    return { key: keyOf(hit), at: at!, from, covered: [] };
  }
  const found = candidates.flatMap((row) => {
    const plain = plainText(parseFormatted(row.formatted));
    const list: Revision[] = [];
    for (let index = plain.indexOf(from); index >= 0; index = plain.indexOf(from, index + 1)) {
      list.push({ key: keyOf(row), at: index, from, covered: [] });
    }
    return list;
  });
  if (found.length === 0) {
    throw new Error(`译文里找不到「${from}」`);
  }
  if (found.length > 1) {
    throw new Error(`「${from}」在这一节出现不止一处：请多选几个字，或到「译文」页改`);
  }
  return found[0];
}

/** 按 revision 把这一段换成 to，返回新的一行。 */
export function reviseRow(row: ClauseText, revision: Revision, to: string, note?: string): ClauseText {
  const replacement = to.trim();
  if (revision.tokens && !replacement) {
    throw new Error('新译法不能为空');
  }
  const segments = parseFormatted(row.formatted);
  const plain = plainText(segments);
  const { at, from } = revision;
  const end = at + from.length;
  if (plain.slice(at, end) !== from) {
    throw new Error('译文已经变了，请重新选择');
  }
  let offset = 0;
  let done = false;
  const next: Segment[] = [];
  for (const segment of segments) {
    const segEnd = offset + segment.text.length;
    if (!done && from && at >= offset && end <= segEnd) {
      const text = segment.text.slice(0, at - offset) + replacement + segment.text.slice(end - offset);
      done = true;
      if (text || segment.note || segment.log || segment.brief) next.push({ ...segment, text });
    } else {
      next.push(segment);
    }
    offset = segEnd;
  }
  if (!done) {
    throw new Error('要改的文字跨了补词与正文的边界：请分开改，或到「译文」页改');
  }
  const delta = replacement.length - from.length;
  const positions = resolveAlignment(plain, row.renderings);
  const covered = new Set(revision.covered);
  const moved: Rendering[] = [];
  row.renderings.forEach((item, index) => {
    if (covered.has(item)) {
      return;
    }
    const { at: _old, ...rest } = item;
    const position = positions[index];
    if (!revision.tokens && position === at && item.zh === from) {
      moved.push({ ...rest, zh: replacement || NOT_TRANSLATED, ...(replacement ? { at } : {}) });
      return;
    }
    const ranges = position === null ? null : partRanges(plain, item.zh, position);
    if (!ranges || position === null) {
      moved.push(item.at === undefined ? item : rest);
    } else if (ranges.every(([, rangeEnd]) => rangeEnd <= at)) {
      moved.push({ ...rest, at: position });
    } else if (ranges.every(([start]) => start >= end)) {
      moved.push({ ...rest, at: position + delta });
    } else {
      moved.push(rest);
    }
  });
  if (revision.tokens) {
    const keptNote = note === undefined && revision.covered.length === 1 ? revision.covered[0].note : note;
    const keptLog = revision.covered.length === 1 ? revision.covered[0].log : undefined;
    const keptBrief = revision.covered.length === 1 ? revision.covered[0].brief : undefined;
    moved.push({ tokens: revision.tokens, zh: replacement, at, ...(keptNote ? { note: keptNote } : {}), ...(keptLog ? { log: keptLog } : {}), ...(keptBrief ? { brief: keptBrief } : {}) });
  }
  moved.sort((a, b) => first(a.tokens).localeCompare(first(b.tokens)));
  return { ...row, formatted: JSON.stringify(next), renderings: moved, sources: [...new Set([...row.sources, 'human'])] };
}
