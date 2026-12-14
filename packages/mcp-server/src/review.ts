/**
 * 审校：对**已落盘**的译文按当前子句分析与术语表重新检查，列出需要改译、需要人工复核的地方。
 *
 * 提交时的检查只在那一刻生效；之后术语表改了、子句重新切分了，旧译文不会自动复查。
 * 这里把已存的 ClauseText 还原成提交格式，重跑 checkTranslations 与 checkRenderings。
 * 每节按它写入时的档位（ClauseText.literalness，旧数据按 2）复查；与当前档位不同的只列出来，不要求重译。
 */
import {
  DEFAULT_LITERALNESS,
  chapterFromBcv,
  clauseNote,
  hasLegacyBrackets,
  isMeaningBased,
  parseClauseId,
  parseSegments,
  segmentsMarkup,
  suppliedNotes,
  type ClauseEntity,
  type ClauseText,
  type GlossaryEntry,
  type ParagraphStart,
  type Token,
} from '@bs/core';
import { checkRenderings } from './consistency.js';
import { collectDisputes } from './disputes.js';
import { checkTranslations } from './validate.js';

/**
 * structure 译文与当前子句分析对不上 / dispute 有未处理的争议 / glossary 违反当前术语表 /
 * poetry 诗行数与译文行数对不上、合并了平行的诗行（1–3 档）。都要整节改译。
 */
export type ReviewIssue = { kind: 'structure' | 'dispute' | 'glossary' | 'poetry'; bcv: number; message: string };

/** 子句分析里标为 needs-review / ambiguous 的子句，交人工复核。 */
export type HumanReviewItem = { clauseId: string; status: 'needs-review' | 'ambiguous'; detail: string };

export type ChapterReview = {
  issues: ReviewIssue[];
  humanReview: HumanReviewItem[];
  /** 已分析但整节没有译文的节。 */
  untranslated: number[];
  /** 写入时的档位与当前档位不同的节（只作提示）。 */
  otherLevel: number[];
  /** 补词还以 [ ] 字符存在普通段里的节（旧数据，跑 pnpm migrate:segments）。 */
  legacy: number[];
};

/** 已存译文 → submit_translation 的提交格式。 */
export function toSubmission(text: ClauseText) {
  const segments = parseSegments(text.formatted);
  return {
    clauseId: `${text.bcv}${text.sub}`,
    span: text.translationSpan,
    text: segmentsMarkup(segments),
    renderings: text.renderings,
    alternatives: text.alternatives,
    note: clauseNote(segments),
    supplied: suppliedNotes(segments),
    paraTitle: text.paraTitle,
    sources: text.sources,
    literalness: text.literalness ?? DEFAULT_LITERALNESS,
  };
}

/** 复查一组节（通常一节；跨节合译的几节一起）的译文结构，返回各节的问题。 */
function translationMessages(
  texts: ClauseText[],
  clausesByVerse: Map<number, ClauseEntity[]>,
  tokensByVerse: Map<number, Token[]>,
  disputes: ReturnType<typeof collectDisputes> | undefined,
  checkDisputes: boolean,
  paragraphs: Map<string, ParagraphStart> | undefined,
): Array<{ bcv: number; message: string }> {
  try {
    return checkTranslations(texts.map(toSubmission), clausesByVerse, tokensByVerse, disputes, { itemLevels: true, disputes: checkDisputes, paragraphs })
      .errors.flatMap((error) => error.messages.map((message) => ({ bcv: error.bcv, message })));
  } catch (error) {
    return [{ bcv: texts[0].bcv, message: (error as Error).message }];
  }
}

export function reviewChapter(input: {
  bookName: string;
  entities: ClauseEntity[];
  texts: ClauseText[];
  tokensByVerse: Map<number, Token[]>;
  glossary: GlossaryEntry[];
  /** 当前档位。 */
  level?: number;
  /** 是否复查争议（未处理的 ambiguous，人工复核列 ambiguous）；默认复查。 */
  disputes?: boolean;
  /** 本书有分段数据时的段首（core/paragraphs.ts）；复查 paraTitle 是否与之相符。 */
  paragraphs?: Map<string, ParagraphStart>;
  /** 动词的搭配（BibleDb.clauseFrames），术语表的搭配条目用。 */
  frames?: Map<string, string[]>;
}): ChapterReview {
  const { bookName, entities, texts, tokensByVerse, glossary } = input;
  const level = input.level ?? DEFAULT_LITERALNESS;
  const checkDisputes = input.disputes ?? true;
  const clausesByVerse = new Map<number, ClauseEntity[]>();
  for (const clause of entities) {
    const { bcv } = parseClauseId(clause.id);
    clausesByVerse.set(bcv, [...(clausesByVerse.get(bcv) ?? []), clause]);
  }
  const textsByVerse = new Map<number, ClauseText[]>();
  for (const text of texts) {
    textsByVerse.set(text.bcv, [...(textsByVerse.get(text.bcv) ?? []), text]);
  }

  const issues: ReviewIssue[] = [];
  // 跨节合译（下一节开头是 span=0）的几节合成一组复查
  const groups: number[][] = [];
  for (const bcv of [...textsByVerse.keys()].sort((a, b) => a - b)) {
    const first = [...textsByVerse.get(bcv)!].sort((a, b) => a.sub.length - b.sub.length || a.sub.localeCompare(b.sub))[0];
    const last = groups.at(-1);
    if (first.translationSpan === 0 && last && clausesByVerse.has(bcv) && last.at(-1) === verseBefore(clausesByVerse, bcv)) {
      last.push(bcv);
    } else {
      groups.push([bcv]);
    }
  }
  for (const group of groups) {
    const missing = group.filter((bcv) => !clausesByVerse.has(bcv));
    missing.forEach((bcv) => issues.push({ kind: 'structure', bcv, message: '本节有译文但没有子句分析（先跑 analyze 再重译）' }));
    if (missing.length > 0) {
      continue;
    }
    const groupTexts = group.flatMap((bcv) => textsByVerse.get(bcv)!);
    const groupClauses = new Map(group.map((bcv) => [bcv, clausesByVerse.get(bcv)!]));
    const groupTokens = new Map(group.map((bcv) => [bcv, tokensByVerse.get(bcv) ?? []]));
    // 不带争议跑一遍得出结构问题；带争议多出来的就是未处理的争议
    const structural = translationMessages(groupTexts, groupClauses, groupTokens, undefined, checkDisputes, input.paragraphs);
    structural.forEach(({ bcv, message }) => issues.push({ kind: 'structure', bcv, message }));
    if (checkDisputes) {
      const seen = new Set(structural.map(({ bcv, message }) => `${bcv}|${message}`));
      const withDisputes = translationMessages(groupTexts, groupClauses, groupTokens, collectDisputes([...groupClauses.values()].flat()), true, input.paragraphs);
      withDisputes.filter(({ bcv, message }) => !seen.has(`${bcv}|${message}`)).forEach(({ bcv, message }) => issues.push({ kind: 'dispute', bcv, message }));
    }
    const tokens = group.flatMap((bcv) => tokensByVerse.get(bcv) ?? []);
    for (const text of groupTexts) {
      const bcv = text.bcv;
      const meaningBased = isMeaningBased(text.literalness ?? DEFAULT_LITERALNESS);
      for (const issue of checkRenderings(text, tokens, bookName, glossary, new Map(), input.frames)) {
        if (meaningBased && issue.severity !== 'error') {
          continue;
        }
        issues.push({ kind: 'glossary', bcv, message: `${text.bcv}${text.sub}: ${issue.surface}（${issue.tokenId}）译作「${issue.zh}」，${issue.message}` });
      }
    }
  }

  // 段首词落在子句中间：子句分析没按段首切，先重做分析
  for (const [clauseId, start] of input.paragraphs ?? []) {
    if (!start.exact) {
      issues.push({ kind: 'structure', bcv: parseClauseId(clauseId).bcv, message: `${start.tokenId} 是段首词${start.heading ? `（小标题「${start.heading}」）` : ''}，却落在子句中间：先重做这一节的子句分析，在段首开新子句，再重译` });
    }
  }

  const humanReview: HumanReviewItem[] = [];
  for (const clause of entities) {
    if (clause.status === 'needs-review') {
      humanReview.push({ clauseId: clause.id, status: clause.status, detail: clause.seedDiff ?? clause.note });
    } else if (clause.status === 'ambiguous' && checkDisputes) {
      humanReview.push({ clauseId: clause.id, status: clause.status, detail: clause.alternatives.map((alt) => alt.summary).join('；') });
    }
  }

  const untranslated = [...clausesByVerse.keys()].filter((bcv) => !textsByVerse.has(bcv)).sort((a, b) => a - b);
  const spoken = texts.filter((text) => text.translationSpan > 0);
  const otherLevel = [...new Set(spoken.filter((text) => (text.literalness ?? DEFAULT_LITERALNESS) !== level).map((text) => text.bcv))].sort((a, b) => a - b);
  const legacy = [...new Set(spoken.filter((text) => hasLegacyBrackets(parseSegments(text.formatted))).map((text) => text.bcv))].sort((a, b) => a - b);
  return { issues, humanReview, untranslated, otherLevel, legacy };
}

/** 本章有子句分析的节里，bcv 的上一节。 */
function verseBefore(clausesByVerse: Map<number, ClauseEntity[]>, bcv: number): number | undefined {
  return [...clausesByVerse.keys()].filter((other) => other < bcv).sort((a, b) => b - a)[0];
}

/** 节号列表 → 按章合并的连续范围，如「创 1:3-5」。 */
export function verseRanges(bookName: string, bcvs: number[]): string[] {
  const sorted = [...new Set(bcvs)].sort((a, b) => a - b);
  const ranges: string[] = [];
  let start = sorted[0];
  let previous = sorted[0];
  const flush = () => {
    const chapter = chapterFromBcv(start);
    ranges.push(start === previous ? `${bookName} ${chapter}:${start % 1000}` : `${bookName} ${chapter}:${start % 1000}-${previous % 1000}`);
  };
  for (const bcv of sorted.slice(1)) {
    if (bcv === previous + 1) {
      previous = bcv;
      continue;
    }
    flush();
    start = bcv;
    previous = bcv;
  }
  if (start !== undefined) {
    flush();
  }
  return ranges;
}
