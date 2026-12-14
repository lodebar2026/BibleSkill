/**
 * 搭配（frame）：动词在本子句里带的介词与宾语，术语表按它给同一个动词定不同的译法
 * （חָשַׁב 带双宾格与 לְ 译“算为”，שָׁמַר 带 עַל 译“看守”）。
 *
 * 写法：几项用 + 连起来，每项是介词原形（לְ、בְּ、עַל、אֶל、מִן，带不带元音都行；前缀 מ 与 מִן 算同一个）
 * 或 obj（宾语）、obj2（第二宾语，即双宾格）。比较时去掉元音与重音符号。
 * 词的搭配由 Macula 句法树给出（BibleDb.clauseFrames）：动词所在子句下的介词短语与宾语。
 * Macula 不分补语与状语，时间、处所的介词短语（בַּבֹּקֶר）也算在内。
 */

const OBJECT_ALIASES: Record<string, string> = { obj: 'obj', o: 'obj', accus: 'obj', acc: 'obj', obj2: 'obj2', o2: 'obj2' };

/** 一项搭配的比较形式：去掉元音、重音（希伯来点符、希腊重音），小写；前缀 מ 当 מִן。 */
export function framePart(part: string): string {
  const bare = part.normalize('NFD').replace(/\p{M}/gu, '').replace(/[.\s־]/g, '').toLowerCase();
  if (bare in OBJECT_ALIASES) return OBJECT_ALIASES[bare];
  return bare === 'מ' ? 'מן' : bare;
}

/** 搭配字符串 → 各项的比较形式（去重、排序，作合并术语条目的键）。 */
export function frameParts(frame: string): string[] {
  return [...new Set(frame.split('+').map(framePart).filter(Boolean))].sort();
}

/** 词的搭配（features 是 clauseFrames 给的各项比较形式）里有没有这条搭配的全部各项。 */
export function frameMatches(frame: string, features: readonly string[]): boolean {
  const parts = frameParts(frame);
  return parts.length > 0 && parts.every((part) => features.includes(part));
}
