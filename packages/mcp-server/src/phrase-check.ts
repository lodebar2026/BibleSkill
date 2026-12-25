/** 术语表的词组条目（惯用语，见 core/phrase.ts）：提交检查，与翻译 briefing 里的列表。 */
import {
  findPhrase,
  isContentWord,
  parseFormatted,
  phraseMatches,
  phraseParts,
  phrasePartMatches,
  plainText,
  renderingReason,
  strongMatches,
  type BibleDb,
  type ClauseText,
  type GlossaryEntry,
  type Token,
} from '@bs/core';
import { phraseContains, tokenSenseKey, tokensOfRendering, type ConsistencyIssue } from './consistency.js';

/** 词组条目的原文写法，给人和模型看：主词原形 + 其余的词。 */
export const phraseLabel = (entry: GlossaryEntry) => `${entry.lemma || entry.strong} + ${entry.phrase}`;

/**
 * 查一条译文里的词组。译文正文里依次出现条目译法的各段（「对…的心讲话」配「对她的心讲话」）就算合乎条目：
 * 按正文而不按 renderings 查，因为词组可以逐词对应，中文语序也与原文不同。
 *
 * covered 是已由词组条目管到的实词，不再按单词的条目与既有译法查。写 log（或 note）说明不按 preferred 条目译的
 * （同样几个词但不是这个惯用语，撒上 1:13），各词照常逐个查。
 */
export function checkPhrases(
  text: Pick<ClauseText, 'renderings'> & Partial<Pick<ClauseText, 'formatted'>>,
  ordered: Token[],
  bookName: string,
  glossary: GlossaryEntry[],
): { issues: ConsistencyIssue[]; covered: Set<string> } {
  const issues: ConsistencyIssue[] = [];
  const covered = new Set<string>();
  if (!glossary.some((entry) => entry.phrase)) return { issues, covered };

  // 本条译文的词：实词以 renderings 为准（每个实词都有），虚词取它们之间的
  const own = new Set(text.renderings.flatMap((rendering) => tokensOfRendering(rendering, ordered).map((token) => token.id)));
  const first = ordered.findIndex((token) => own.has(token.id));
  const last = ordered.reduce((at, token, index) => (own.has(token.id) ? index : at), -1);
  const isContent = (token: Token) => isContentWord(token.morph, token.strong);
  const words = first < 0 ? [] : ordered.slice(first, last + 1).filter((token) => own.has(token.id) || !isContent(token));

  const zh = text.formatted === undefined ? undefined : plainText(parseFormatted(text.formatted)).replace(/\s+/g, '');
  for (const { entry, tokens } of phraseMatches(words, bookName, glossary)) {
    const content = tokens.filter(isContent);
    const renderings = text.renderings.filter((rendering) => tokensOfRendering(rendering, content).length > 0);
    const joined = renderings.map((rendering) => rendering.zh).join('');
    const satisfied = zh === undefined
      ? entry.zh.split('…').every((piece) => joined.includes(piece))
      : phraseContains(zh, entry.zh);
    if (!satisfied) {
      if (entry.level === 'preferred' && renderings.some((rendering) => renderingReason(rendering))) continue;
      const label = `「${phraseLabel(entry)}」`;
      issues.push({
        tokenId: tokens[0].id,
        surface: [...tokens].sort((a, b) => a.id.localeCompare(b.id)).map((token) => token.surface).join(' '),
        senseKey: tokenSenseKey(tokens[0]),
        zh: renderings.map((rendering) => rendering.zh).join(' / '),
        severity: entry.level === 'locked' ? 'error' : 'warning',
        message: entry.level === 'locked'
          ? `术语表锁定词组${label}译为「${entry.zh}」，译文里要依次有它的各段`
          : `术语表词组${label}默认译为「${entry.zh}」，译文里要依次有它的各段；若此处不是这个惯用语或确需不同，在其中一个词的 rendering 写 log 说明理由`,
      });
    }
    content.forEach((token) => covered.add(token.id));
  }
  return { issues, covered };
}

/** 翻译 briefing 的 phrases：这段里对得上的词组条目，here 是所在的子句。没有时为 undefined。 */
export function phraseBriefing(clauses: Iterable<{ id: string; tokens: Token[] }>, bookName: string, glossary: GlossaryEntry[]) {
  if (!glossary.some((entry) => entry.phrase)) return undefined;
  const here = new Map<GlossaryEntry, string[]>();
  for (const { id, tokens } of clauses) {
    for (const { entry } of phraseMatches(tokens, bookName, glossary)) {
      here.set(entry, [...new Set([...(here.get(entry) ?? []), id])]);
    }
  }
  return here.size === 0 ? undefined : [...here].map(([entry, ids]) => ({
    phrase: phraseLabel(entry), zh: entry.zh, level: entry.level, note: entry.note || undefined, here: ids,
  }));
}

/** 含有这个词（作主词或其余的词）的词组条目，按词查时列出。 */
export function phrasesWithWord(word: { strong: string; lemma: string }, glossary: GlossaryEntry[]): GlossaryEntry[] {
  return glossary.filter((entry) => entry.phrase
    && (strongMatches(entry.strong, word.strong) || phraseParts(entry.phrase).some((part) => phrasePartMatches(part, word))));
}

/** 新写的词组条目在全书（或 scope 的书卷）里找得到几节，供核对写法。按节找，不分子句，可能略多。 */
export function phraseVerses(db: BibleDb, entry: GlossaryEntry, inScope: (bcv: number) => boolean): number[] {
  return db.versesWithStrong(entry.strong).filter((bcv) => inScope(bcv) && findPhrase(entry, db.tokensInRange(bcv, bcv)).length > 0);
}
