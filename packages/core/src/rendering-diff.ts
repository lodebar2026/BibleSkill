/**
 * 用词对照：本项目每个实词的译词（ClauseText.renderings）对参照项目词级对齐里同一原文词的中文词，列出用词不同的候选，交模型判断。
 * 机械地去掉不必看的：
 * - 字面相同、一方包含另一方（王 / 君王、殿 / 圣殿）；
 * - 去掉虚字（了、着、过、的、地、得、们、之、所）后相同；
 * - 参照一方只有连词、小品词、标点、补词（pos=conj，semantic 为 grammar_* / punct / addition），或没有对齐。
 * 近义词要看语境，留给模型判断，不在这里去。
 */
import type { Rendering } from './schemas.js';
import type { ReferenceWord } from './reference-project.js';

export type RenderingCandidate = {
  bcv: number;
  /** 本项目的子句 id。 */
  clauseId: string;
  tokens: string;
  ours: string;
  theirs: string;
};

const FUNCTION_CHARS = /[了着过的地得们之所]/g;

/** 两个译词只差虚字或互相包含：不算用词不同。 */
export function trivialRenderingDiff(a: string, b: string): boolean {
  const left = a.replace(/[[\]\s…]/g, '');
  const right = b.replace(/[[\]\s…]/g, '');
  if (!left || !right || left === right || left.includes(right) || right.includes(left)) {
    return true;
  }
  const bareLeft = left.replace(FUNCTION_CHARS, '');
  const bareRight = right.replace(FUNCTION_CHARS, '');
  return bareLeft === bareRight || (!!bareLeft && !!bareRight && (bareLeft.includes(bareRight) || bareRight.includes(bareLeft)));
}

/** 参照项目的这个中文词表达的是原文词义（不是连词、语法成分、标点、补词）。 */
export function lexicalWord(word: ReferenceWord): boolean {
  if (word.pos === 'conj' || word.pos === 'punct') {
    return false;
  }
  return !word.semantic || word.semantic === 'lemma' || word.semantic === 'mixed';
}

function inRange(id: string, tokens: string): boolean {
  const [first, last = first] = tokens.split('-');
  return id >= first && id <= last;
}

export function diffRenderings(
  ours: Array<{ bcv: number; sub: string; renderings: Rendering[] }>,
  theirWords: ReferenceWord[],
): RenderingCandidate[] {
  const lexical = theirWords.filter(lexicalWord);
  const candidates: RenderingCandidate[] = [];
  const seen = new Set<string>();
  for (const row of ours) {
    for (const rendering of row.renderings) {
      const matches = lexical.filter((word) => word.tokenIds.some((id) => inRange(id, rendering.tokens)));
      if (matches.length === 0) {
        continue;
      }
      const theirs = [...new Set(matches.map((word) => word.text))].join('');
      if (trivialRenderingDiff(rendering.zh, theirs)) {
        continue;
      }
      const key = `${row.bcv}|${rendering.tokens}|${rendering.zh}|${theirs}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      candidates.push({ bcv: row.bcv, clauseId: `${row.bcv}${row.sub}`, tokens: rendering.tokens, ours: rendering.zh, theirs });
    }
  }
  return candidates;
}
