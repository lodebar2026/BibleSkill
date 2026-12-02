/**
 * 诗歌的确定性部分：哪里是诗、按重音给诗行种子、离合字母、性别配对、重复词候选，以及诗行 → 词的换算。
 * 模型的判断（联、对应、诗节）存在 poetry.json（见 poetry-schema.ts）。
 */
import { bookFromBcv, chapterFromBcv, toBcv } from './ref.js';
import { colonId, type PoetryContent } from './poetry-schema.js';

type Word = { id: string; bcv: number; surface: string; after: string; lemma?: string; strong?: string; morph?: string };

// ---------------------------------------------------------------- 哪里是诗

/** 确定是诗的范围（英文节号）。诗篇第 0 节是标题，不算。 */
const POETRY_RANGES: Array<[number, number]> = [
  [toBcv(19, 1, 1), toBcv(19, 150, 999)], // 诗篇（标题第 0 节另外排除）
  [toBcv(20, 1, 1), toBcv(20, 31, 999)], // 箴言
  [toBcv(18, 3, 3), toBcv(18, 42, 6)], // 约伯记诗文
  [toBcv(22, 1, 1), toBcv(22, 8, 999)], // 雅歌
  [toBcv(25, 1, 1), toBcv(25, 5, 999)], // 哀歌
  [toBcv(1, 49, 2), toBcv(1, 49, 27)], // 雅各的祝福
  [toBcv(2, 15, 1), toBcv(2, 15, 18)], [toBcv(2, 15, 21), toBcv(2, 15, 21)], // 海边之歌
  [toBcv(4, 23, 7), toBcv(4, 23, 10)], [toBcv(4, 23, 18), toBcv(4, 23, 24)], [toBcv(4, 24, 3), toBcv(4, 24, 9)], [toBcv(4, 24, 15), toBcv(4, 24, 24)], // 巴兰的歌
  [toBcv(5, 32, 1), toBcv(5, 32, 43)], [toBcv(5, 33, 2), toBcv(5, 33, 29)], // 摩西之歌、摩西的祝福
  [toBcv(7, 5, 2), toBcv(7, 5, 31)], // 底波拉之歌
  [toBcv(9, 2, 1), toBcv(9, 2, 10)], // 哈拿的祷告
  [toBcv(10, 1, 19), toBcv(10, 1, 27)], [toBcv(10, 22, 2), toBcv(10, 22, 51)], [toBcv(10, 23, 1), toBcv(10, 23, 7)], // 大卫的哀歌与诗
  // 散文书卷里的短诗（诗从节中哪个词开始，由分析时的 spans 精确到词）
  [toBcv(1, 2, 23), toBcv(1, 2, 23)], [toBcv(1, 4, 23), toBcv(1, 4, 24)], [toBcv(1, 9, 25), toBcv(1, 9, 27)], [toBcv(1, 25, 23), toBcv(1, 25, 23)],
  [toBcv(1, 27, 27), toBcv(1, 27, 29)], [toBcv(1, 27, 39), toBcv(1, 27, 40)], [toBcv(1, 48, 15), toBcv(1, 48, 16)],
  [toBcv(4, 6, 24), toBcv(4, 6, 26)], [toBcv(4, 10, 35), toBcv(4, 10, 36)], [toBcv(4, 21, 14), toBcv(4, 21, 15)], [toBcv(4, 21, 17), toBcv(4, 21, 18)], [toBcv(4, 21, 27), toBcv(4, 21, 30)],
  [toBcv(6, 10, 12), toBcv(6, 10, 13)], [toBcv(7, 14, 14), toBcv(7, 14, 14)], [toBcv(7, 14, 18), toBcv(7, 14, 18)], [toBcv(7, 15, 16), toBcv(7, 15, 16)],
  [toBcv(9, 15, 22), toBcv(9, 15, 23)], [toBcv(9, 18, 7), toBcv(9, 18, 7)], [toBcv(10, 3, 33), toBcv(10, 3, 34)],
  [toBcv(13, 16, 8), toBcv(13, 16, 36)], [toBcv(32, 2, 2), toBcv(32, 2, 9)],
];

/** 用诗体重音系统的经文：诗篇、箴言、约伯记 3:3–42:6。 */
export function usesPoeticAccents(bcv: number): boolean {
  const book = bookFromBcv(bcv);
  return book === 19 || book === 20 || (book === 18 && bcv >= toBcv(18, 3, 3) && bcv <= toBcv(18, 42, 6));
}

/** 诗篇的标题（英文节号第 0 节）。 */
export function isPsalmTitle(bcv: number): boolean {
  return bookFromBcv(bcv) === 19 && bcv % 1000 === 0;
}

/**
 * 体裁：poetry 确定是诗；check 可能有诗、交模型判断（先知书、传道书）；undefined 按散文。新约不切诗行，也是 undefined。
 */
export function poetryGenre(bcv: number): 'poetry' | 'check' | undefined {
  if (isPsalmTitle(bcv)) {
    return undefined;
  }
  if (POETRY_RANGES.some(([start, end]) => bcv >= start && bcv <= end)) {
    return 'poetry';
  }
  const book = bookFromBcv(bcv);
  return book === 21 || (book >= 23 && book <= 39) ? 'check' : undefined;
}

/** 判断“是不是诗”的标志（给 check 的经文用）。 */
export const POETRY_INDICATORS = [
  '平行：相邻两行说同一件事、相对的事或一步步推进，成分一一对应',
  '词对：相邻两行里成对出现的词（天 // 地，雅各 // 以色列，三 // 四）',
  '省略：后一行承前省掉动词或别的成分',
  '简洁：少用散文小品词（אֲשֶׁר、אֶת、冠词），少用 wayyiqtol 叙事链',
  '不寻常的语序、少见或古旧的词汇',
  '交错、首尾呼应、副歌、梯田式（前一行的末尾作下一行的开头）等重复格局',
  '先知书的神谕：引言套语（כֹּה אָמַר יְהוָה、נְאֻם יְהוָה）之后常转为诗体',
];

// ---------------------------------------------------------------- 诗行种子

const OLE = /֫/;
const YORED = /֥/;
const ATNACH = /֑/;
const REVIA = /֗/;
const ZAQEF = /[֒֔֕]/;

/** 一个“重音单位”：语素与 maqqef 连成的词，停顿记在最后一个语素后。 */
type Unit = { surface: string; last: Word };

function accentUnits(words: Word[]): Unit[] {
  const units: Unit[] = [];
  let surface = '';
  for (const word of words) {
    surface += word.surface;
    if (canEndColon(word)) {
      units.push({ surface, last: word });
      surface = '';
    } else if (word.after === '־') {
      surface += '־';
    }
  }
  if (surface) {
    units.push({ surface, last: words.at(-1)! });
  }
  return units;
}

/** 在 units[from..to) 里按 pattern 找断点，取离中点最近的一个；两边都至少 minSize 个单位。 */
function splitNear(units: Unit[], from: number, to: number, pattern: RegExp, minSize: number): number | null {
  const middle = (from + to) / 2;
  let best: number | null = null;
  for (let index = from + minSize - 1; index <= to - minSize - 1; index += 1) {
    if (pattern.test(units[index].surface) && (best === null || Math.abs(index + 0.5 - middle) < Math.abs(best + 0.5 - middle))) {
      best = index;
    }
  }
  return best;
}

/** 太长的一行（单位数）再分一次。 */
const LONG_COLON = 5;

/**
 * 按马所拉重音给一节的诗行种子：返回各行末词 id（最后一个是节末词）。
 * 诗体重音系统（诗、箴、伯诗文）在 oleh-weyored、athnach 断，长行再看 revia；
 * 散文重音系统在 athnach 断，长的半节看 zaqef。只作第二意见。
 */
export function colonSeeds(words: Word[]): string[] {
  if (words.length === 0) {
    return [];
  }
  const units = accentUnits(words);
  const poetic = usesPoeticAccents(words[0].bcv);
  const major = poetic ? [OLE, ATNACH] : [ATNACH];
  const minor = poetic ? REVIA : ZAQEF;
  const cuts: number[] = [];
  units.forEach((unit, index) => {
    if (!major.some((pattern) => pattern.test(unit.surface))) {
      return;
    }
    // oleh-weyored：ole 在这个词、yored（merkha）落在下一个词时，停顿在下一个词后
    const at = OLE.test(unit.surface) && !YORED.test(unit.surface) && YORED.test(units[index + 1]?.surface ?? '') ? index + 1 : index;
    if (at >= 1 && at < units.length - 1 && !cuts.includes(at)) {
      cuts.push(at);
    }
  });
  cuts.sort((a, b) => a - b);
  const bounds = [-1, ...cuts, units.length - 1];
  const finalCuts: number[] = [];
  for (let k = 1; k < bounds.length; k += 1) {
    const from = bounds[k - 1] + 1;
    const to = bounds[k] + 1;
    if (to - from > LONG_COLON) {
      const extra = splitNear(units, from, to, minor, 2);
      if (extra !== null) {
        finalCuts.push(extra);
      }
    }
    if (k < bounds.length - 1) {
      finalCuts.push(bounds[k]);
    }
  }
  return [...finalCuts.sort((a, b) => a - b).map((index) => units[index].last.id), words.at(-1)!.id];
}

// ---------------------------------------------------------------- 诗行 → 词

/** 诗行末词能不能断：语素中间、maqqef 后不能断。 */
export function canEndColon(word: Pick<Word, 'after'>): boolean {
  return word.after !== '' && word.after !== '־';
}

export type Colon = { id: string; bcv: number; index: number; words: string[] };

type Lines = Pick<PoetryContent, 'spans' | 'breaks'>;

/** 一节里属于诗的词（落在 spans 里的）。 */
export function poemWords<T extends Pick<Word, 'id'>>(verse: T[], spans: PoetryContent['spans']): T[] {
  return verse.filter((word) => spans.some((span) => word.id >= span.first && word.id <= span.last));
}

/** 一节的诗行：诗的词按 breaks 切，节末、诗末自动断；不是诗时为空。 */
export function versesCola(lines: Lines, verse: Word[]): Colon[] {
  const poem = poemWords(verse, lines.spans);
  if (poem.length === 0) {
    return [];
  }
  const breaks = new Set(lines.breaks);
  const spanEnds = new Set(lines.spans.map((span) => span.last));
  const result: Colon[] = [];
  let current: string[] = [];
  poem.forEach((word, index) => {
    current.push(word.id);
    const nextIsGap = index < poem.length - 1 && verse.indexOf(poem[index + 1]) !== verse.indexOf(word) + 1;
    if (breaks.has(word.id) || spanEnds.has(word.id) || nextIsGap || index === poem.length - 1) {
      result.push({ id: colonId(word.bcv, result.length + 1), bcv: word.bcv, index: result.length + 1, words: current });
      current = [];
    }
  });
  return result;
}

/** 所有节的诗行，按 id 查。 */
export function colaById(lines: Lines, verses: Map<number, Word[]>): Map<string, Colon> {
  const map = new Map<string, Colon>();
  for (const words of verses.values()) {
    versesCola(lines, words).forEach((colon) => map.set(colon.id, colon));
  }
  return map;
}

/** 按种子或给定的末词，生成一节的 breaks（去掉节末、诗末这些本来就断的）。 */
export function innerBreaks(ends: string[], verse: Word[], spans: PoetryContent['spans']): string[] {
  const poem = poemWords(verse, spans);
  const last = poem.at(-1)?.id;
  return ends.filter((id) => id !== last && poem.some((word) => word.id === id));
}

// ---------------------------------------------------------------- 离合诗

const ACROSTICS: Array<{ start: number; end: number; per: 'verse' | 'colon' | 'stanza8' }> = [
  { start: toBcv(19, 9, 1), end: toBcv(19, 10, 18), per: 'verse' },
  { start: toBcv(19, 25, 1), end: toBcv(19, 25, 22), per: 'verse' },
  { start: toBcv(19, 34, 1), end: toBcv(19, 34, 22), per: 'verse' },
  { start: toBcv(19, 37, 1), end: toBcv(19, 37, 40), per: 'verse' },
  { start: toBcv(19, 111, 1), end: toBcv(19, 111, 10), per: 'colon' },
  { start: toBcv(19, 112, 1), end: toBcv(19, 112, 10), per: 'colon' },
  { start: toBcv(19, 119, 1), end: toBcv(19, 119, 176), per: 'stanza8' },
  { start: toBcv(19, 145, 1), end: toBcv(19, 145, 21), per: 'verse' },
  { start: toBcv(20, 31, 10), end: toBcv(20, 31, 31), per: 'verse' },
  { start: toBcv(25, 1, 1), end: toBcv(25, 4, 22), per: 'verse' },
];

const FINAL_FORMS: Record<string, string> = { 'ך': 'כ', 'ם': 'מ', 'ן': 'נ', 'ף': 'פ', 'ץ': 'צ' };

/** 词的第一个辅音字母（去掉点符；末尾形换成一般形）。 */
export function firstLetter(surface: string): string | undefined {
  const letter = surface.normalize('NFD').replace(/[^א-ת]/g, '')[0];
  return letter ? FINAL_FORMS[letter] ?? letter : undefined;
}

/**
 * 离合诗的字母：诗行 id 或节（`bcv`）→ 字母。哀 3 每三节同一字母、诗 119 每八节同一字母，都按每节首字标出。
 * 诗 111、112 按诗行（切了诗行时），否则按节。
 */
export function acrosticLetters(verses: Map<number, Word[]>, lines: Lines): Map<string, string> {
  const result = new Map<string, string>();
  for (const [bcv, words] of verses) {
    const spec = ACROSTICS.find((item) => bcv >= item.start && bcv <= item.end);
    if (!spec || words.length === 0) {
      continue;
    }
    const cola = spec.per === 'colon' ? versesCola(lines, words) : [];
    if (cola.length > 0) {
      for (const line of cola) {
        const word = words.find((item) => item.id === line.words[0]);
        const letter = word && firstLetter(word.surface);
        if (letter) {
          result.set(line.id, letter);
        }
      }
    } else {
      const letter = firstLetter(words[0].surface);
      if (letter) {
        result.set(String(bcv), letter);
      }
    }
  }
  return result;
}

// ---------------------------------------------------------------- 性别配对

/** 希伯来名词的性（STEPBible 词法 HNcfsa：第 4 位 m/f）；不是名词或通性为 undefined。 */
export function nounGender(morph: string | undefined): 'm' | 'f' | undefined {
  const code = (morph ?? '').split('/').find((part) => /^[HA]N[cpg]/.test(part));
  const gender = code?.[3];
  return gender === 'm' || gender === 'f' ? gender : undefined;
}

/** 一行名词的性：全阳 m、全阴 f、混合 mixed、没有名词 undefined。 */
export function colonGender(words: Word[]): 'm' | 'f' | 'mixed' | undefined {
  const genders = new Set(words.map((word) => nounGender(word.morph)).filter((gender) => gender !== undefined));
  if (genders.size === 0) {
    return undefined;
  }
  return genders.size === 1 ? [...genders][0] : 'mixed';
}

// ---------------------------------------------------------------- 重复词候选

/** Strong 的基本号（H1234），比较同词、同根用。 */
function strongBase(strong: string | undefined): string | undefined {
  const match = /^([HAG]\d{4})/.exec(strong ?? '');
  return match?.[1];
}

/**
 * 首尾呼应、副歌的候选：范围内出现两次以上、且出现在首节和末节（或相隔至少三节）的实词。
 * 返回 `lemma：章:节, 章:节…` 形式的提示，只作线索。
 */
export function repeatCandidates(verses: Map<number, Word[]>, isContent: (word: Word) => boolean): string[] {
  const bcvs = [...verses.keys()].filter((bcv) => !isPsalmTitle(bcv));
  if (bcvs.length < 3) {
    return [];
  }
  const first = bcvs[0];
  const last = bcvs.at(-1)!;
  const seen = new Map<string, { lemma: string; bcvs: number[] }>();
  for (const bcv of bcvs) {
    for (const word of verses.get(bcv) ?? []) {
      const key = strongBase(word.strong);
      if (!key || !isContent(word)) {
        continue;
      }
      const entry = seen.get(key) ?? { lemma: word.lemma ?? word.surface, bcvs: [] };
      if (entry.bcvs.at(-1) !== bcv) {
        entry.bcvs.push(bcv);
      }
      seen.set(key, entry);
    }
  }
  const label = (bcv: number) => `${chapterFromBcv(bcv)}:${bcv % 1000}`;
  return [...seen.values()]
    .filter((entry) => entry.bcvs.length >= 2 && (entry.bcvs.includes(first) && entry.bcvs.includes(last)
      || entry.bcvs.length >= 3 && entry.bcvs.at(-1)! - entry.bcvs[0] >= 3))
    .map((entry) => `${entry.lemma}：${entry.bcvs.map(label).join(', ')}`);
}
