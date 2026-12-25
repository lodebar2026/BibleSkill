/**
 * 短注（brief）：直译看不懂的地方，用几个字点明意思，在译文里用括号直接显示（“生在我膝上（指收作自己的孩子）”）。
 * 括号只在显示时加：译文、用词对照、统计里都没有它。纯函数，浏览器端也用。
 */
import { partRanges } from './align.js';
import type { ClauseText } from './schemas.js';
import { clauseBrief, parseFormatted } from './segments.js';

export const BRIEF_MAX = 15;

/** 短注的写法有没有问题；没有时为 null。 */
export function briefProblem(brief: string): string | null {
  if (brief.length > BRIEF_MAX) return `短注「${brief}」超过 ${BRIEF_MAX} 个字：只点明意思，细节写进 note`;
  if (/[()（）[\]【】〔〕\n]/.test(brief)) return `短注「${brief}」不要带括号、换行：显示时自动加括号`;
  if (/[\u0370-\u03ff\u1f00-\u1fff\u0590-\u05ff]/.test(brief)) return `短注「${brief}」不要写原文：原文与字面写进 note`;
  if (/[。；！？]$/.test(brief)) return `短注「${brief}」末尾不要标点`;
  return null;
}

/**
 * 一行译文里短注的位置：纯文本中的偏移 → 短注，显示在这个偏移之前的文字后面。
 * 词的短注紧跟它的译法（隔开的译法「受…苦」跟在末段后）；整句的、对不上位置的放在句末标点前。
 */
export function briefPlaces(text: Pick<ClauseText, 'formatted' | 'renderings'>): Map<number, string> {
  const segments = parseFormatted(text.formatted);
  const plain = segments.map((segment) => segment.text).join('');
  const places = new Map<number, string>();
  const add = (at: number, brief: string) => places.set(at, places.has(at) ? `${places.get(at)}；${brief}` : brief);
  const end = plain.replace(/[\s，。；：、！？”’」』）〛]+$/, '').length || plain.length;
  for (const rendering of text.renderings) {
    if (!rendering.brief) continue;
    const ranges = rendering.at === undefined ? null : partRanges(plain, rendering.zh, rendering.at);
    add(ranges ? ranges.at(-1)![1] : end, rendering.brief);
  }
  const whole = clauseBrief(segments);
  if (whole) add(end, whole);
  return places;
}
