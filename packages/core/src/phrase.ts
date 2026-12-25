import { framePart } from './frame.js';
import { normalizeSenseKey, senseKey, strongMatches, type GlossaryEntry } from './schemas.js';
import { verbStem } from './clause-type.js';
import type { Token } from './db.js';

/**
 * 词组（phrase）：术语表的惯用语条目，几个原文词合起来定一个译法（דִּבֶּר עַל־לֵב「对…的心讲话」）。
 *
 * 条目的 strong（可带 senseKey、stem）是词组的主词，phrase 列出其余的词，按原文先后用 + 连（「עַל+לֵב」）。
 * 每项是词的原形（带不带元音都行，前缀 בְּ、לְ 等写原形）或 Strong 号；同一位置可用几个词的写成「לֵב/לֵבָב」。
 *
 * 在一句之内找：其余的词按所写的次序出现，相邻两项之间至多隔 MAX_GAP 个词（冠词、词尾、וְ 等都单独算词）；
 * 主词是动词时在句中哪里都行（取最近的），不是动词时也要挨着。
 */

/** 相邻两项之间至多隔几个词。 */
const MAX_GAP = 3;

const STRONG = /^[HAG]\d{4}[A-Za-z]?$/i;

/** phrase 字符串 → 各项的几个可选写法（原形去元音，或大写的 Strong 号）。 */
export function phraseParts(phrase: string): string[][] {
  return phrase.split('+')
    .map((part) => part.split('/').map((option) => (STRONG.test(option.trim()) ? option.trim().toUpperCase() : framePart(option))).filter(Boolean))
    .filter((options) => options.length > 0);
}

/** 合并术语条目用的键：写法不同（元音、可选词的次序）算同一条。 */
export function phraseKey(phrase: string): string {
  return phraseParts(phrase).map((options) => [...new Set(options)].sort().join('/')).join('+');
}

type Word = Pick<Token, 'strong' | 'lemma'>;

/** 这个词是不是词组里的这一项。 */
export function phrasePartMatches(options: readonly string[], word: Word): boolean {
  return options.some((option) => (STRONG.test(option) ? strongMatches(option, word.strong.toUpperCase()) : option === framePart(word.lemma)));
}

type PhraseEntry = Pick<GlossaryEntry, 'strong' | 'senseKey' | 'stem' | 'phrase'>;

function isHead(entry: PhraseEntry, token: Token): boolean {
  return strongMatches(entry.strong, token.strong)
    && (entry.senseKey === null || normalizeSenseKey(entry.senseKey) === senseKey(token.strong, token.sense))
    && (!entry.stem || entry.stem === verbStem(token.morph));
}

/** 一句的词（按原文次序）里的各处词组，每处给出所含的词（主词在前）。 */
export function findPhrase(entry: PhraseEntry, tokens: readonly Token[]): Token[][] {
  const parts = phraseParts(entry.phrase ?? '');
  if (parts.length === 0) return [];
  const found = new Map<string, { tokens: Token[]; distance: number }>();
  tokens.forEach((head, headAt) => {
    if (!isHead(entry, head)) return;
    let best: { at: number[]; distance: number } | undefined;
    for (let start = 0; start < tokens.length; start += 1) {
      const at = sequenceFrom(parts, tokens, start, headAt);
      if (!at) continue;
      const distance = Math.min(...at.map((index) => Math.abs(index - headAt)));
      if (!best || distance < best.distance) best = { at, distance };
    }
    if (!best || (!/^([HA]V|V-)/.test(head.morph) && best.distance > MAX_GAP + 1)) return;
    // 同一组词前后有两个主词时归近的那个
    const key = best.at.join(',');
    const previous = found.get(key);
    if (!previous || best.distance < previous.distance) {
      found.set(key, { tokens: [head, ...best.at.map((index) => tokens[index])], distance: best.distance });
    }
  });
  // 主词与其余的词相同时（יוֹם יוֹם），两个词互为主词，只算一处
  const seen = new Set<string>();
  return [...found.values()].map((item) => item.tokens).filter((words) => {
    const key = words.map((word) => word.id).sort().join(',');
    return !seen.has(key) && seen.add(key);
  });
}

/** 第一项正在 start、其余各项依次挨着的一串位置；主词的位置不能占用。 */
function sequenceFrom(parts: string[][], tokens: readonly Token[], start: number, headAt: number): number[] | undefined {
  const matches = (part: string[], index: number) => index !== headAt && index < tokens.length && phrasePartMatches(part, tokens[index]);
  if (!matches(parts[0], start)) return undefined;
  const at = [start];
  for (const part of parts.slice(1)) {
    const from = at.at(-1)! + 1;
    const next = Array.from({ length: MAX_GAP + 1 }, (_, offset) => from + offset).find((index) => matches(part, index));
    if (next === undefined) return undefined;
    at.push(next);
  }
  return at;
}

export type PhraseMatch = { entry: GlossaryEntry; tokens: Token[] };

/** 一句里对得上的词组条目。同一处几条都对得上时取词多的，其次限定更细的（义项、词干、书卷）。 */
export function phraseMatches(tokens: readonly Token[], bookName: string, glossary: readonly GlossaryEntry[]): PhraseMatch[] {
  const rank = ({ entry, tokens: words }: PhraseMatch) => words.length * 10 + (entry.stem ? 4 : 0) + (entry.senseKey ? 2 : 0) + (entry.scope === bookName ? 1 : 0);
  const all = glossary
    .filter((entry) => entry.phrase && (entry.scope === 'all' || entry.scope === bookName))
    .flatMap((entry) => findPhrase(entry, tokens).map((words) => ({ entry, tokens: words })))
    .sort((a, b) => rank(b) - rank(a));
  const chosen: PhraseMatch[] = [];
  for (const match of all) {
    if (!chosen.some((other) => match.tokens.every((token) => other.tokens.includes(token)))) chosen.push(match);
  }
  return chosen;
}
