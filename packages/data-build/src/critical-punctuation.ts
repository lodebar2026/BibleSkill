/**
 * 新约标点与引语开头按校勘本原文（构建时给了 --critical-text：UBS5 或 NA28，逐节取优先的一份，见 critical-text.ts）。
 *
 * TAGNT 的标点来自 THGNT，约 6% 的词与 NA28/UBS5 不同。这里把校勘本原文逐节与主干词对齐：
 * - 对上的词：词后标点改成校勘本的；词形里带的问号（THGNT 的 ;）挪到词后；
 * - 校勘符号（⸀ ⸂⸃ ° ˸ [ ] 等）、双括号 ⟦ ⟧ 与参见记号只跳过，不记；
 * - 引语开头，两种本子写法不同：
 *   NA28 不用引号、引语开头也不大写，而是在说话动词后加上点 ·；上点之前（到上一个句号、问号或上点为止）有引语动词
 *   （不定式除外），就把上点后的第一个词标为引语开头；
 *   UBS5 在说话动词后用逗号，引语首词大写（εἶπεν, Ἆρά γε …），ὅτι 引出的直接引语也大写（ὡμολόγησεν ὅτι Ἐγὼ …）：
 *   说话动词之后逗号、上点、冒号后的大写词（专名要是呼格），以及 ὅτι 后大写、词条不是专名的词（UBS5 只在句首、段首和引语开头大写），
 *   标为引语开头。
 * 对不上的词（校勘本与主干用词不同的地方）保留原来的标点。校勘本原文本身不写进数据库。
 */
import { alignSequences, greekKey } from './align.js';
import { type CriticalVerse, sameWord } from './critical-text.js';
import type { Report, TokenRow } from './stepbible.js';

/** 数据库里用的写法：上点 U+0387、希腊问号 U+037E。 */
const ANO_TELEIA = '\u0387';
const QUESTION = '\u037e';
const normalizePunct = (text: string) => text.replace(/\u00b7/g, ANO_TELEIA).replace(/;/g, QUESTION);

const PUNCT = /[,.\u00b7\u0387;\u037e:\u2014()]/;
const LETTER = /[\p{L}\p{M}ʼ’᾽']/u;

const isCapital = (word: string) => {
  const first = word.normalize('NFD').replace(/[^\p{L}]/gu, '').charAt(0);
  return first !== '' && first !== first.toLowerCase();
};

export type CriticalWord = { key: string; punct: string; capital: boolean };

/** 一节校勘本原文 → 词与词后标点（校勘符号、编号、双括号等非字母非标点的记号跳过）。 */
export function parseCriticalVerse(text: string): CriticalWord[] {
  const words: CriticalWord[] = [];
  for (const piece of text.split(/\s+/).filter(Boolean)) {
    const chars = [...piece];
    let i = 0;
    let word = '';
    let punct = '';
    // 词前的标点属于前一个词
    for (; i < chars.length && !LETTER.test(chars[i]); i += 1) {
      if (PUNCT.test(chars[i]) && words.length > 0) {
        words.at(-1)!.punct += chars[i];
      }
    }
    while (i < chars.length && LETTER.test(chars[i])) {
      word += chars[i++];
    }
    for (; i < chars.length; i += 1) {
      if (PUNCT.test(chars[i])) {
        punct += chars[i];
      }
    }
    const key = greekKey(word);
    if (!key) {
      if (words.length > 0) {
        words.at(-1)!.punct += punct;
      }
      continue;
    }
    words.push({ key, punct, capital: isCapital(word) });
  }
  return words;
}

/**
 * 引入直接引语的动词（比较时去掉重音）。λαλέω、διδάσκω 这类常带上点却不引直接引语，不算；不定式也不算
 * （如徒 13:46 引语里的 λαληθῆναι … θεοῦ·）。
 */
const SPEECH_VERBS = new Set([
  'λεγω', 'ειπον', 'ερω', 'επω', 'φημι', 'κραζω', 'ανακραζω', 'αποκρινομαι', 'γραφω', 'βοαω', 'αναβοαω',
  'φωνεω', 'προσφωνεω', 'επιφωνεω', 'ερωταω', 'επερωταω', 'διαμαρτυρομαι', 'ομνυω', 'παρακαλεω', 'παραγγελλω',
]);

const isSpeechVerb = (token: Pick<TokenRow, 'lemma' | 'morph'>) => !/^V-\d?[A-Z]{2}N/.test(token.morph)
  && token.lemma.split(/,\s*/).some((part) => SPEECH_VERBS.has(greekKey(part)));

function splitPunct(text: string): { punct: string; rest: string } {
  return { punct: [...text].filter((char) => PUNCT.test(char)).join(''), rest: [...text].filter((char) => !PUNCT.test(char)).join('') };
}

/**
 * 按校勘本改新约主干词的标点。返回改了标点的词数，以及在校勘本里大写的词（主干词形的大小写照 TAGNT，
 * UBS5 的引语开头要按校勘本的大写判断）。
 */
export function applyCriticalPunctuation(tokens: TokenRow[], texts: Map<number, CriticalVerse>, report: Report): { changed: number; capitals: Set<TokenRow> } {
  const byVerse = new Map<number, TokenRow[]>();
  for (const token of tokens) byVerse.set(token.bcv, [...(byVerse.get(token.bcv) ?? []), token]);
  let changed = 0;
  const capitals = new Set<TokenRow>();
  for (const [bcv, verse] of byVerse) {
    const text = texts.get(bcv);
    if (!text) continue;
    verse.sort((a, b) => a.ord - b.ord);
    const words = parseCriticalVerse(text.text);
    const keys = verse.map((token) => greekKey(token.surface));
    const pairs = alignSequences(keys, words, (key, word) => sameWord(key, word.key));
    if (pairs.length < verse.length) {
      report('critical-punct-unaligned', verse[0].ref, `${verse.length - pairs.length}/${verse.length} 个词没对上 ${text.source}，保留原标点`);
    }
    for (const [i, j] of pairs) {
      const token = verse[i];
      if (words[j].capital) capitals.add(token);
      // THGNT 的问号写在词形里（Ἰσραήλ;），挪到词后
      const fromSurface = token.surface.match(/[;\u037e.,\u00b7\u0387]+$/)?.[0] ?? '';
      if (fromSurface) token.surface = token.surface.slice(0, -fromSurface.length);
      const { punct: oldAfter, rest } = splitPunct(token.after);
      const old = normalizePunct(fromSurface + oldAfter);
      const next = normalizePunct(words[j].punct);
      const elision = rest.replace(/\s+$/, '');
      const space = rest.slice(elision.length);
      token.after = `${elision}${next}${space}`;
      if (old !== next) changed += 1;
    }
  }
  return { changed, capitals };
}

/**
 * 标出引语开头（校勘本标点已经写进 after 之后调用）。sourceOf 给出一节的标点来源（UBS5 / NA28；没有校勘本的节按 NA28 的写法看）；
 * capitals 是校勘本里大写的词（applyCriticalPunctuation 给出），UBS5 按它判断引语首词。返回标出的个数。
 */
export function markSpeechStarts(tokens: TokenRow[], sourceOf: (bcv: number) => string | undefined = () => undefined,
  capitals: Set<TokenRow> = new Set()): number {
  const ordered = [...tokens].sort((a, b) => a.bcv - b.bcv || a.ord - b.ord);
  const book = (token: TokenRow) => Math.floor(token.bcv / 1_000_000);
  let speech = false;
  let count = 0;
  for (let i = 0; i < ordered.length; i += 1) {
    const token = ordered[i];
    const next = ordered[i + 1];
    if (i > 0 && book(ordered[i - 1]) !== book(token)) speech = false;
    if (isSpeechVerb(token)) speech = true;
    const sameBook = next !== undefined && book(next) === book(token);
    if (sourceOf(token.bcv) === 'UBS5') {
      const capitalNext = sameBook && capitals.has(next);
      const afterComma = /[,\u00b7\u0387:]/.test(token.after);
      const recitative = greekKey(token.lemma) === 'οτι' && capitalNext && !isCapital(next.lemma);
      // 专名本来就大写，逗号后的专名只有呼格才算引语开头（λέγει αὐτῷ, Σίμων …；太 11:22 λέγω ὑμῖν, Τύρῳ … 不算）
      const name = sameBook && isCapital(next.lemma) && !/^[NA]-V/.test(next.morph);
      if ((speech && capitalNext && afterComma && !name) || recitative) {
        next.speechStart = true;
        count += 1;
        speech = false;
      } else if (/[.;\u037e\u00b7\u0387]/.test(token.after)) {
        speech = false;
      }
      continue;
    }
    if (token.after.includes(ANO_TELEIA)) {
      if (speech && sameBook) {
        next.speechStart = true;
        count += 1;
      }
      speech = false;
    } else if (/[.;\u037e]/.test(token.after)) {
      speech = false;
    }
  }
  return count;
}
