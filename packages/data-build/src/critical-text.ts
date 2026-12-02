/**
 * 按校勘本正文（UBS5 或 NA28，构建时给 --critical-text，可给多份）挑新约主干的词行。
 * 逐节取优先的一份：UBS5 先于 NA28（SOURCE_PRIORITY）。下面以 NA28 为例说明，UBS5 同理（UBS5 正文与 NA28 基本相同，偶有不同，如徒 8:31 ὁδηγήσει）。
 *
 * TAGNT 版本列里的「NA28」并不总是 NA28：马可福音、使徒行传等卷跟的是 ECM（徒 9:8 οὐδένα、可 1:2 ἐγώ），
 * NA28 单括号里的词也常不算 NA28（徒 9:12 [ἐν ὁράματι]）。NA28 的读法几乎都在 TAGNT 的某一行里（本行读法或异文列里的读法），
 * 所以拿 NA28 正文逐节对一遍，按顺序给每个词找到对应的行，改挑这些行进主干。NA28 原文只用来挑行，不写进数据库。
 *
 * 只在本节 NA28 的每个词都对上时才改；不删八个版本都有的词（那是分节不同，NA28 把它算在邻节，如徒 13:38–39、罗 3:25–26）。
 */
import { readFileSync } from 'node:fs';
import { greekKey } from './align.js';

/** 一行进主干时用哪个读法：本行读法、异文列里 TAGNT 标为 NA28 的读法；null = 不进主干（记为异文）。 */
export type RowChoice = 'own' | 'alt' | null;

export type CandidateRow = {
  own: string;
  /** 异文列里 TAGNT 标为 NA28 的读法（本行读法不属 NA28 时才有）。 */
  alt: string | null;
  /** 按 TAGNT 版本列的默认选择。 */
  fallback: RowChoice;
  /** 八个版本都有这个词。 */
  universal: boolean;
};

export type Selection =
  | { kind: 'same' }
  | { kind: 'changed'; choices: RowChoice[] }
  | { kind: 'unmatched'; missing: number }
  | { kind: 'renumbered'; words: string[] };

/** 可移动的 ν、οὕτω(ς) 这类只差词尾一个字母的算同一个词。 */
export function sameWord(a: string, b: string): boolean {
  return a === b || ((a.length - b.length) ** 2 === 1 && (a.startsWith(b) || b.startsWith(a)) && /[νσ]$/.test(a.length > b.length ? a : b));
}

/** 一节校勘本原文与它的来源（UBS5 / NA28 …）。 */
export type CriticalVerse = { text: string; source: string };

/** 来源的优先级：排在前面的优先；没列出的排在最后，按给出的先后。 */
export const SOURCE_PRIORITY = ['UBS5', 'NA28'];

/**
 * 校勘本原文文件，由 scripts/fetch-critical-text.mjs 生成：{ "source": "UBS5", "verses": { "<bcv>": "<一节经文>" } }；
 * 节号用 NA 节号。旧格式（直接是 { "<bcv>": … }）当作 NA28。
 */
export function loadCriticalText(file: string): { source: string; verses: Map<number, string> } {
  const data = JSON.parse(readFileSync(file, 'utf8')) as { source?: unknown; verses?: Record<string, string> } & Record<string, unknown>;
  const verses = typeof data.verses === 'object' && data.verses !== null ? data.verses : data as Record<string, string>;
  const source = typeof data.source === 'string' && data.source ? data.source : 'NA28';
  return {
    source,
    verses: new Map(Object.entries(verses).filter(([bcv, text]) => /^\d+$/.test(bcv) && typeof text === 'string' && text.trim()).map(([bcv, text]) => [Number(bcv), text])),
  };
}

/** 多份校勘本合并：每节取优先级最高、有这一节的那份。 */
export function mergeCriticalTexts(texts: Array<{ source: string; verses: Map<number, string> }>): Map<number, CriticalVerse> {
  const rank = (source: string) => {
    const index = SOURCE_PRIORITY.indexOf(source);
    return index >= 0 ? index : SOURCE_PRIORITY.length;
  };
  const ordered = texts.map((item, order) => ({ ...item, order })).sort((a, b) => rank(a.source) - rank(b.source) || a.order - b.order);
  const merged = new Map<number, CriticalVerse>();
  for (const { source, verses } of ordered) {
    for (const [bcv, text] of verses) {
      if (!merged.has(bcv)) {
        merged.set(bcv, { text, source });
      }
    }
  }
  return merged;
}

/**
 * 给一节的词行挑主干：NA28 的词按顺序对上各行的读法，对上 TAGNT 默认选择的读法优先（权重 3 对 2），
 * 求总权重最大的对法。
 */
export function selectRows(rows: CandidateRow[], text: string): Selection {
  const words = text.split(/\s+/).map(greekKey).filter(Boolean);
  const defaults = rows.flatMap((row) => (row.fallback === null ? [] : [greekKey(row.fallback === 'alt' ? row.alt! : row.own)]));
  if (defaults.length === words.length && defaults.every((key, i) => sameWord(key, words[i]))) {
    return { kind: 'same' };
  }
  const options = rows.map((row) => [
    { choice: 'own' as const, key: greekKey(row.own), weight: row.fallback === 'own' ? 3 : 2 },
    ...(row.alt ? [{ choice: 'alt' as const, key: greekKey(row.alt), weight: row.fallback === 'alt' ? 3 : 2 }] : []),
  ]);
  // best[i][j]：NA28 前 i 个词与前 j 行能对上的最大权重
  const best = Array.from({ length: words.length + 1 }, () => new Array<number>(rows.length + 1).fill(0));
  const pair = (i: number, j: number) => options[j - 1].filter((option) => sameWord(option.key, words[i - 1]))
    .reduce((top, option) => Math.max(top, option.weight), 0);
  for (let i = 1; i <= words.length; i += 1) {
    for (let j = 1; j <= rows.length; j += 1) {
      const w = pair(i, j);
      best[i][j] = Math.max(best[i - 1][j], best[i][j - 1], w > 0 ? best[i - 1][j - 1] + w : 0);
    }
  }
  const choices: RowChoice[] = rows.map(() => null);
  let matched = 0;
  for (let i = words.length, j = rows.length; i > 0 && j > 0;) {
    const option = options[j - 1].find((item) => sameWord(item.key, words[i - 1]) && best[i][j] === best[i - 1][j - 1] + item.weight);
    if (option) {
      choices[j - 1] = option.choice;
      matched += 1;
      i -= 1;
      j -= 1;
    } else if (best[i][j] === best[i - 1][j]) {
      i -= 1;
    } else {
      j -= 1;
    }
  }
  if (matched < words.length) {
    return { kind: 'unmatched', missing: words.length - matched };
  }
  const dropped = rows.filter((row, j) => row.fallback !== null && choices[j] === null && row.universal);
  if (dropped.length > 0) {
    return { kind: 'renumbered', words: dropped.map((row) => row.own) };
  }
  return rows.every((row, j) => row.fallback === choices[j]) ? { kind: 'same' } : { kind: 'changed', choices };
}
