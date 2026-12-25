/**
 * 新约引诗的排法（UBS5 的 q 行，见 db.verseLinesInRange）落到一节的原文与译文上：
 * 原文直接按行首词断行；译文按词级对照（DiagramText 的 w、g）找切点——切点之前的片段所译的词都在行首词之前，
 * 之后的都在行首词及其后，前后不交叉才切；对不上（译文语序与原文交叉、这节没有译文）时 at 为 null，译文这处不断行。
 */
import type { VerseLine } from './db.js';
import type { DiagramText } from './diagram.js';

export type DiagramVerseLine = {
  wordId: string;
  kind: VerseLine['kind'];
  level: number | null;
  /** 译文从 translation 的第几段起属于这一行（end 为接回的正文）；切不开时为 null。 */
  at: number | null;
};

/** 句末、句中的点号与后引号起头的片段，或以点号收尾的片段（补出的“说：”）：跟着前一行走。 */
const CLOSING = /^[，。；：！？、’”」』）》…—]|[，。；：！？、]$/;

const idsOf = (part: DiagramText[number]) => `${part.w ?? ''} ${part.g ?? ''}`.split(' ').filter(Boolean);

/** 译文里从哪一段起是 wordId 及其后的词所译；order 是词在原文里的次序。 */
export function lineCut(translation: DiagramText, wordId: string, order: Map<string, number>): number | null {
  const start = order.get(wordId);
  if (start === undefined || translation.length === 0) return null;
  const side = translation.map((part) => {
    const positions = idsOf(part).map((id) => order.get(id)).filter((value): value is number => value !== undefined);
    if (positions.length === 0) return 0;
    if (positions.every((value) => value < start)) return -1;
    if (positions.every((value) => value >= start)) return 1;
    return NaN;
  });
  if (side.some(Number.isNaN)) return null;
  let cut = side.indexOf(1);
  if (cut < 0) return null;
  if (side.slice(cut).includes(-1)) return null;
  // 两行之间没有对照的片段：点号、后引号、注标、短注及以点号收尾的补词留在前一行，前引号与其余补词归下一行
  while (cut > 0 && side[cut - 1] === 0) {
    const part = translation[cut - 1];
    if (part.marker || part.brief || CLOSING.test(part.text)) break;
    cut -= 1;
  }
  return cut;
}

/** 一节里的引诗排法：按词序，各带译文切点。 */
export function placeVerseLines(translation: DiagramText, lines: VerseLine[], order: Map<string, number>): DiagramVerseLine[] {
  return lines.map((line) => ({ wordId: line.tokenId, kind: line.kind, level: line.level, at: lineCut(translation, line.tokenId, order) }));
}
