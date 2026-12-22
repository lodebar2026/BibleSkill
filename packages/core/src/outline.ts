/**
 * 一卷的大纲（<书名>/outline.json）：按原文通读全卷定下的大单元与段落小标题，在翻译之前做。
 *
 * - 位置记段首词 id（start），与子句分析无关：没做分析也能先列大纲，重新切分也不受影响。
 * - 翻译时按段首子句取用（headingClauses）；译文用词与标题对不上时，翻译提交可以改标题的用词，draft 留下改之前的。
 * - source 为 human 的标题是人改过的，重列大纲、翻译都不改它。
 * - covered 是列过大纲的范围：范围内没有标题的段首是有意不给，范围外的才是还没列。
 */
import { z } from 'zod';
import { bcvOfTokenId } from './ids.js';
import { paragraphStarts } from './paragraphs.js';
import type { ClauseEntity } from './schemas.js';

export const OutlineUnitSchema = z.object({ start: z.string(), title: z.string(), summary: z.string().default('') });
export const OutlineHeadingSchema = z.object({
  start: z.string(),
  title: z.string(),
  source: z.enum(['ai', 'human']).default('ai'),
  /** 翻译时改过用词的：大纲原来的标题。 */
  draft: z.string().optional(),
});
export const OutlineSchema = z.object({
  /** 本卷主线，一两句；没有主线的（箴言、诗篇）写明没有。拟标题时据此取舍。 */
  theme: z.string().optional(),
  units: z.array(OutlineUnitSchema).default([]),
  headings: z.array(OutlineHeadingSchema).default([]),
  covered: z.array(z.tuple([z.number(), z.number()])).default([]),
  version: z.number().default(0),
});
export type OutlineUnit = z.infer<typeof OutlineUnitSchema>;
export type OutlineHeading = z.infer<typeof OutlineHeadingSchema>;
export type Outline = z.infer<typeof OutlineSchema>;

export const emptyOutline = (): Outline => ({ units: [], headings: [], covered: [], version: 0 });

export const outlineCovers = (outline: Outline, bcv: number): boolean => outline.covered.some(([start, end]) => bcv >= start && bcv <= end);

const inside = (range: [number, number]) => (item: { start: string }) => {
  const bcv = bcvOfTokenId(item.start);
  return bcv >= range[0] && bcv <= range[1];
};

/** 用 next 替换范围内的大纲，范围外的不动；人改过的标题保留。 */
export function mergeOutline(previous: Outline, range: [number, number], next: { units: OutlineUnit[]; headings: OutlineHeading[] }): Outline {
  const within = inside(range);
  const human = previous.headings.filter((item) => within(item) && item.source === 'human');
  const locked = new Set(human.map((item) => item.start));
  const order = (a: { start: string }, b: { start: string }) => a.start.localeCompare(b.start);
  return {
    ...(previous.theme ? { theme: previous.theme } : {}),
    units: [...previous.units.filter((item) => !within(item)), ...next.units].sort(order),
    headings: [...previous.headings.filter((item) => !within(item)), ...human, ...next.headings.filter((item) => !locked.has(item.start))].sort(order),
    covered: mergeRanges([...previous.covered, range]),
    version: previous.version,
  };
}

function mergeRanges(ranges: Array<[number, number]>): Array<[number, number]> {
  const result: Array<[number, number]> = [];
  for (const [start, end] of [...ranges].sort((a, b) => a[0] - b[0])) {
    const last = result.at(-1);
    if (last && start <= last[1] + 1) last[1] = Math.max(last[1], end);
    else result.push([start, end]);
  }
  return result;
}

/** 大纲的标题落到子句上：段首子句 id → 标题。段首词在子句中间时退到后一个子句，同分段数据的规则。 */
export function headingClauses(clauses: Array<Pick<ClauseEntity, 'id' | 'firstWordId' | 'lastWordId'>>, headings: OutlineHeading[]): Map<string, OutlineHeading> {
  const byStart = new Map(headings.map((item) => [item.start, item]));
  const starts = paragraphStarts(clauses, headings.map((item) => ({ tokenId: item.start, bcv: bcvOfTokenId(item.start), heading: item.title })));
  return new Map([...starts].map(([clauseId, start]) => [clauseId, byStart.get(start.tokenId)!]));
}

/** 某个位置（词 id）所在的大单元。 */
export const unitAt = (outline: Outline, tokenId: string): OutlineUnit | undefined => outline.units.filter((unit) => unit.start <= tokenId).at(-1);
