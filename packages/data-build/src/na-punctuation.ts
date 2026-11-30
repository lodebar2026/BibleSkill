/**
 * 新约标点、校勘符号与引语开头按 NA28（构建时给了 --critical-text）。
 *
 * TAGNT 的标点来自 THGNT，约 6% 的词与 NA28 不同。这里把 NA28 原文逐节与主干词对齐：
 * - 对上的词：词后标点改成 NA28 的（原来的若不同，记在 altPunct，开启争议时作断句的其他读法）；
 *   词形里带的问号（THGNT 的 ;）挪到词后；
 * - NA28 的校勘符号（⸀ ⸂⸃ ° ˸ [ ] 等）记在 naSigns，… 代表这个词，如「⸀…」「…⸃」；
 * - 引语开头：NA28 不用引号、引语开头也不大写，而是在说话动词后加上点 ·；
 *   上点之前（到上一个句号、问号或上点为止）有引语动词（不定式除外），就把上点后的第一个词标为引语开头。
 * 对不上的词（NA28 与主干用词不同的地方）保留原来的标点。NA28 原文本身不写进数据库。
 */
import { alignSequences, greekKey } from './align.js';
import { sameWord } from './critical-text.js';
import type { Report, TokenRow } from './stepbible.js';

/** 数据库里用的写法：上点 U+0387、希腊问号 U+037E。 */
const ANO_TELEIA = '·';
const QUESTION = ';';
const normalizePunct = (text: string) => text.replace(/·/g, ANO_TELEIA).replace(/;/g, QUESTION);

const PUNCT = /[,.··;;:—()]/;
/** 校勘符号；后面可跟编号（°1、⸀2）。 */
const SIGN = /[⸀-⸌°˸[\]]/;
/** 收尾的符号：没有词时挂到前一个词后面。 */
const CLOSING = /[⸃⸅⸊⸌\]˸]/;
/** 其他标记（如参见、段落标记），不用。 */
const IGNORED = /[*✽♦⟦⟧]/;
const LETTER = /[\p{L}\p{M}ʼ’᾽']/u;

export type NaWord = { key: string; punct: string; before: string; after: string };

/** 一节 NA28 原文 → 词（带词后标点与前后的校勘符号）。 */
export function parseNaVerse(text: string): NaWord[] {
  const words: NaWord[] = [];
  let pending = '';
  for (const piece of text.split(/\s+/).filter(Boolean)) {
    const chars = [...piece];
    let i = 0;
    let before = '';
    let word = '';
    let punct = '';
    let after = '';
    // 词前的符号；开头的标点与收尾符号属于前一个词
    while (i < chars.length && !LETTER.test(chars[i])) {
      const char = chars[i];
      let digits = '';
      while (/\d/.test(chars[i + 1] ?? '')) digits += chars[++i];
      const last = words.at(-1);
      if (PUNCT.test(char)) {
        if (last) last.punct += char;
      } else if (SIGN.test(char)) {
        if (CLOSING.test(char) && before === '' && pending === '' && last) last.after += char + digits;
        else before += char + digits;
      }
      i += 1;
    }
    while (i < chars.length && LETTER.test(chars[i])) word += chars[i++];
    for (; i < chars.length; i += 1) {
      const char = chars[i];
      if (PUNCT.test(char)) punct += char;
      else if (SIGN.test(char) && !IGNORED.test(char)) {
        after += char;
        while (/\d/.test(chars[i + 1] ?? '')) after += chars[++i];
      }
    }
    const key = greekKey(word);
    if (!key) {
      // 没有词的一段（如单独的 ⸆）：开头符号留给下一个词
      pending += before;
      const last = words.at(-1);
      if (last) {
        last.punct += punct;
        last.after += after;
      }
      continue;
    }
    words.push({ key, punct, before: pending + before, after });
    pending = '';
  }
  if (pending && words.length > 0) words.at(-1)!.after += pending;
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

/** 按 NA28 改新约主干词的标点，记校勘符号与 THGNT 的不同标点。返回改了标点的词数。 */
export function applyNaPunctuation(tokens: TokenRow[], criticalText: Map<number, string>, report: Report): number {
  const byVerse = new Map<number, TokenRow[]>();
  for (const token of tokens) byVerse.set(token.bcv, [...(byVerse.get(token.bcv) ?? []), token]);
  let changed = 0;
  for (const [bcv, verse] of byVerse) {
    const text = criticalText.get(bcv);
    if (!text) continue;
    verse.sort((a, b) => a.ord - b.ord);
    const words = parseNaVerse(text);
    const keys = verse.map((token) => greekKey(token.surface));
    const pairs = alignSequences(keys, words, (key, word) => sameWord(key, word.key));
    if (pairs.length < verse.length) {
      report('na-punct-unaligned', verse[0].ref, `${verse.length - pairs.length}/${verse.length} 个词没对上 NA28，保留原标点`);
    }
    for (const [i, j] of pairs) {
      const token = verse[i];
      const word = words[j];
      // THGNT 的问号写在词形里（Ἰσραήλ;），挪到词后
      const fromSurface = token.surface.match(/[;;.,··]+$/)?.[0] ?? '';
      if (fromSurface) token.surface = token.surface.slice(0, -fromSurface.length);
      const { punct: oldAfter, rest } = splitPunct(token.after);
      const old = normalizePunct(fromSurface + oldAfter);
      const next = normalizePunct(word.punct);
      const elision = rest.replace(/\s+$/, '');
      const space = rest.slice(elision.length);
      token.after = `${elision}${next}${space}`;
      if (old !== next) {
        token.altPunct = old;
        changed += 1;
      }
      if (word.before || word.after) token.naSigns = `${word.before}…${word.after}`;
    }
  }
  return changed;
}

/** 标出引语开头（NA28 标点已经写进 after 之后调用）。返回标出的个数。 */
export function markSpeechStarts(tokens: TokenRow[]): number {
  const ordered = [...tokens].sort((a, b) => a.bcv - b.bcv || a.ord - b.ord);
  let speech = false;
  let count = 0;
  for (let i = 0; i < ordered.length; i += 1) {
    const token = ordered[i];
    if (i > 0 && Math.floor(ordered[i - 1].bcv / 1_000_000) !== Math.floor(token.bcv / 1_000_000)) speech = false;
    if (isSpeechVerb(token)) speech = true;
    if (token.after.includes(ANO_TELEIA)) {
      const next = ordered[i + 1];
      if (speech && next && Math.floor(next.bcv / 1_000_000) === Math.floor(token.bcv / 1_000_000)) {
        next.speechStart = true;
        count += 1;
      }
      speech = false;
    } else if (/[.;]/.test(token.after)) {
      speech = false;
    }
  }
  return count;
}
