/**
 * 旧约词形以 UXLC（Unicode/XML Leningrad Codex，tanach.us，构建时给 --uxlc）为准，词法、Strong、语素切分仍用 TAHOT。
 *
 * 做法：按希伯来节号逐节，把 UXLC 的字母（连同它后面的元音、重音）与 TAHOT 语素的辅音做编辑距离对齐，
 * 每个字母归到对上的那个语素，语素的词形换成 UXLC 的；词后的 maqaf、sof pasuq、paseq 也用 UXLC 的。
 * 主干按读型：取 UXLC 的 <w> 与 <q>，写型 <k> 不进主干（TAHOT 的写型行照旧进异文表）。
 *
 * 一个词的辅音与 TAHOT 不同时（多为抄本只写写型、TAHOT 按读型，或 TAHOT 校改了抄本），只在人工核过的清单
 * （uxlc-reviewed.ts）里有的才换，TAHOT 的形式记进 variantNote；清单里没有的保留 TAHOT，记 build_report。
 *
 * UXLC 的 <pe/>（开放段 פ）、<samekh/>（封闭段 ס）另作分段，供没有分段文件的书卷用。
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { bookByStepCode, toBcv } from '@bs/core';
import type { ParagraphBreak } from './paragraphs.js';
import type { Report, TokenRow, VariantRow } from './stepbible.js';
import { UXLC_REVIEWED, type ReviewedWord } from './uxlc-reviewed.js';

/** UXLC 文件名 → STEPBible 书卷代码。 */
const BOOK_FILES: Record<string, string> = {
  Genesis: 'Gen', Exodus: 'Exo', Leviticus: 'Lev', Numbers: 'Num', Deuteronomy: 'Deu', Joshua: 'Jos', Judges: 'Jdg', Ruth: 'Rut',
  Samuel_1: '1Sa', Samuel_2: '2Sa', Kings_1: '1Ki', Kings_2: '2Ki', Chronicles_1: '1Ch', Chronicles_2: '2Ch', Ezra: 'Ezr',
  Nehemiah: 'Neh', Esther: 'Est', Job: 'Job', Psalms: 'Psa', Proverbs: 'Pro', Ecclesiastes: 'Ecc', Song_of_Songs: 'Sng',
  Isaiah: 'Isa', Jeremiah: 'Jer', Lamentations: 'Lam', Ezekiel: 'Ezk', Daniel: 'Dan', Hosea: 'Hos', Joel: 'Jol', Amos: 'Amo',
  Obadiah: 'Oba', Jonah: 'Jon', Micah: 'Mic', Nahum: 'Nam', Habakkuk: 'Hab', Zephaniah: 'Zep', Haggai: 'Hag', Zechariah: 'Zec',
  Malachi: 'Mal',
};

export type UxlcVerse = {
  /** 本节经文（<w>、<q> 以空格相连，maqaf 后不加空格），不含注记。 */
  text: string;
  /** 本节里的 פ / ס：kind 与它前面的字母数。 */
  breaks: Array<{ kind: 'פ' | 'ס'; letters: number }>;
  /**
   * 写型与读型：读型占本节第 from 到 to（不含）个字母，ketiv 是写型原文（没有写型为 ''）。
   * 有写无读（只有 <k>）时 from = to，写型接在第 from 个字母之前的词后。
   */
  ketivQere: Array<{ from: number; to: number; ketiv: string }>;
};

const LETTER = /[א-ת]/u;
/** 字母后的附加符号：点、重音、CGJ、ZWJ（不含 maqaf 05BE、paseq 05C0、sof pasuq 05C3、倒写 nun 05C6）。 */
const MARK = /[֑-ׇֽֿׁׂׅׄ͏‌‍]/u;

function hebrewLetters(text: string): number {
  return [...text.normalize('NFD')].filter((ch) => LETTER.test(ch)).length;
}

/** 一节的 XML → 经文与分段。 */
export function parseUxlcVerse(xml: string): UxlcVerse {
  let text = '';
  const breaks: UxlcVerse['breaks'] = [];
  const ketivQere: UxlcVerse['ketivQere'] = [];
  /** 还没遇到读型的写型；读型接着写型时并成一组（创 30:11 一个写型 בגד 对两个读型 בָּא גָד）。 */
  let ketiv: string[] = [];
  let open: UxlcVerse['ketivQere'][number] | null = null;
  const flushKetiv = () => {
    if (ketiv.length > 0) {
      const at = hebrewLetters(text);
      ketivQere.push({ from: at, to: at, ketiv: ketiv.join(' ') });
      ketiv = [];
    }
  };
  for (const match of xml.matchAll(/<(w|q|k)>([\s\S]*?)<\/\1>|<(pe|samekh|reversednun)\/>/gu)) {
    const kind = match[1];
    const clean = (inner: string) => inner.replace(/<x>[^<]*<\/x>/gu, '').replace(/<[^>]+>/gu, '').replace(/\s+/gu, ' ').trim();
    if (kind === 'k') {
      open = null;
      ketiv.push(clean(match[2]));
      continue;
    }
    if (kind === 'q') {
      if (!open) {
        open = { from: hebrewLetters(text), to: 0, ketiv: ketiv.join(' ') };
        ketivQere.push(open);
        ketiv = [];
      }
    } else {
      flushKetiv();
      open = null;
    }
    if (match[3] === 'pe' || match[3] === 'samekh') {
      breaks.push({ kind: match[3] === 'pe' ? 'פ' : 'ס', letters: hebrewLetters(text) });
      continue;
    }
    if (match[3] === 'reversednun') {
      text += ' ׆';
      continue;
    }
    const word = clean(match[2]);
    if (word) {
      text += text === '' || text.endsWith('־') ? word : ` ${word}`;
    }
    if (open) {
      open.to = hebrewLetters(text);
    }
  }
  flushKetiv();
  return { text, breaks, ketivQere };
}

/** 读 UXLC Books 目录：希伯来节号的 bcv → 节。 */
export function loadUxlc(dir: string): Map<number, UxlcVerse> {
  const verses = new Map<number, UxlcVerse>();
  const files = new Set(readdirSync(dir));
  for (const [file, code] of Object.entries(BOOK_FILES)) {
    if (!files.has(`${file}.xml`)) {
      throw new Error(`${dir} 里没有 ${file}.xml`);
    }
    const book = bookByStepCode(code).id;
    const xml = readFileSync(path.join(dir, `${file}.xml`), 'utf8');
    for (const chapter of xml.matchAll(/<c n="(\d+)">([\s\S]*?)<\/c>/gu)) {
      for (const verse of chapter[2].matchAll(/<v n="(\d+)">([\s\S]*?)<\/v>/gu)) {
        verses.set(toBcv(book, Number(chapter[1]), Number(verse[1])), parseUxlcVerse(verse[2]));
      }
    }
  }
  return verses;
}

/** UXLC 的 פ / ס → 分段（希伯来节号；节末的落到下一节首词）。 */
export function uxlcParagraphBreaks(verses: Map<number, UxlcVerse>): ParagraphBreak[] {
  const breaks: ParagraphBreak[] = [];
  for (const [bcv, verse] of verses) {
    const book = Math.floor(bcv / 1_000_000);
    const chapter = Math.floor(bcv / 1000) % 1000;
    for (const item of verse.breaks) {
      breaks.push({ book, chapter, verse: bcv % 1000, letters: item.letters });
    }
  }
  return breaks;
}

type Cluster = { letter: string; text: string; sep: string };

/** 经文 → 字母簇（字母 + 附加符号）与其后的分隔（空格、maqaf、paseq、sof pasuq 等）。 */
export function clusters(text: string): Cluster[] {
  const result: Cluster[] = [];
  let leading = '';
  for (const ch of text) {
    if (LETTER.test(ch)) {
      result.push({ letter: ch, text: ch, sep: '' });
    } else if (MARK.test(ch) && result.length > 0 && result.at(-1)!.sep === '') {
      result.at(-1)!.text += ch;
    } else if (result.length > 0) {
      result.at(-1)!.sep += ch;
    } else {
      leading += ch;
    }
  }
  if (leading.trim() && result.length > 0) {
    result[0].text = leading.trim() + result[0].text;
  }
  return result;
}

/** 词后分隔 → TAHOT 的 after 写法：maqaf 不加空格，其余符号后补空格（׃ ׆ → '׃ ׆ '）。 */
export function afterOf(sep: string): string {
  const marks = [...sep.replace(/\s+/gu, '')];
  if (marks.length === 0) {
    return /\s/u.test(sep) ? ' ' : '';
  }
  if (marks.join('') === '־') {
    return '־';
  }
  // 段落标记 פ / ס 前后都有空格（TAHOT 写作 '׃ פ '）
  return `${/^[פס]/u.test(marks[0]) ? ' ' : ''}${marks.join(' ')} `;
}

const consonants = (text: string) => text.replace(/[^א-ת]/gu, '');
/** TAHOT 语素的字母：词形，加上偶尔写进 after 的后半个词（创 14:17 כְּדָרְ + ־לָעֹמֶר）；after 里的段落标记 פ / ס 不算。 */
const tahotLetters = (token: TokenRow) => consonants(token.surface + token.after.replace(/(^|\s)[פס](?=\s|$)/gu, ''));
/** 词尾形与非词尾形当同一个字母（כ/ך 等），对齐时用。 */
const FINALS: Record<string, string> = { ך: 'כ', ם: 'מ', ן: 'נ', ף: 'פ', ץ: 'צ' };
const base = (letter: string) => FINALS[letter] ?? letter;

/** 编辑距离对齐：left 的每个位置对到 right 的哪个位置（-1 = 没对上）。替换也算对上。 */
export function alignLetters(left: string[], right: string[]): number[] {
  const rows = left.length;
  const cols = right.length;
  const cost = Array.from({ length: rows + 1 }, (_, i) => Uint16Array.from({ length: cols + 1 }, (_, j) => i + j));
  for (let i = 1; i <= rows; i += 1) {
    for (let j = 1; j <= cols; j += 1) {
      const sub = base(left[i - 1]) === base(right[j - 1]) ? 0 : 1;
      cost[i][j] = Math.min(cost[i - 1][j] + 1, cost[i][j - 1] + 1, cost[i - 1][j - 1] + sub);
    }
  }
  const owner = new Array<number>(rows).fill(-1);
  for (let i = rows, j = cols; i > 0;) {
    const sub = j > 0 && base(left[i - 1]) === base(right[j - 1]) ? 0 : 1;
    if (j > 0 && cost[i][j] === cost[i - 1][j - 1] + sub) {
      owner[i - 1] = j - 1;
      i -= 1;
      j -= 1;
    } else if (cost[i][j] === cost[i - 1][j] + 1) {
      i -= 1;
    } else {
      j -= 1;
    }
  }
  return owner;
}

/** TAHOT 词行的键：ref 去掉文本类型（`Gen.9.21#07=L` → `Gen.9.21#07`）。 */
export function wordKey(ref: string): string {
  return ref.split('=')[0];
}

export type UxlcStats = { verses: number; changedTokens: number; reviewed: number; unmatchedWords: number; dropped: number };

/**
 * 把旧约主干词的词形换成 UXLC 的。返回新的词数组（清单里标了删去的语素、词已去掉，删去的整词进异文表）。
 */
export function applyUxlc(tokens: TokenRow[], verses: Map<number, UxlcVerse>, report: Report, onVariant: (row: VariantRow) => void,
  reviewed: ReviewedWord[] = UXLC_REVIEWED): { tokens: TokenRow[]; stats: UxlcStats } {
  const reviewedByWord = new Map(reviewed.map((item) => [item.word, item]));
  const usedReviews = new Set<string>();
  const stats: UxlcStats = { verses: 0, changedTokens: 0, reviewed: 0, unmatchedWords: 0, dropped: 0 };
  const byVerse = new Map<number, TokenRow[]>();
  for (const token of tokens) {
    byVerse.set(token.maculaBcv, [...(byVerse.get(token.maculaBcv) ?? []), token]);
  }
  const dropped = new Set<TokenRow>();

  for (const [bcv, verseTokens] of byVerse) {
    const verse = verses.get(bcv);
    if (!verse) {
      report('ot-uxlc-unmatched', verseTokens[0].ref, 'UXLC 里没有这一节，保留 TAHOT');
      continue;
    }
    stats.verses += 1;
    const units = clusters(verse.text);
    // 段落标记接在它前面那个字母的分隔后，随 after 写出
    for (const item of verse.breaks) {
      if (item.letters > 0 && item.letters <= units.length) {
        units[item.letters - 1].sep += ` ${item.kind}`;
      }
    }
    const right = verseTokens.flatMap((token, index) => [...tahotLetters(token)].map((letter) => ({ letter, index })));
    const owner = alignLetters(units.map((unit) => unit.letter), right.map((item) => item.letter));
    // 没对上的字母（UXLC 多出来的）归到前一个字母所在的语素，节首的归到第一个对上的
    const tokenOf = owner.map((j) => (j >= 0 ? right[j].index : -1));
    for (let i = 0; i < tokenOf.length; i += 1) {
      if (tokenOf[i] < 0) {
        tokenOf[i] = i > 0 ? tokenOf[i - 1] : (tokenOf.find((index) => index >= 0) ?? 0);
      }
    }
    const pieces = verseTokens.map(() => [] as number[]);
    tokenOf.forEach((index, i) => pieces[index].push(i));

    // 按词（同一 ref 的语素）处理
    const words = new Map<string, number[]>();
    verseTokens.forEach((token, index) => {
      const key = wordKey(token.ref);
      words.set(key, [...(words.get(key) ?? []), index]);
    });
    for (const [key, indexes] of words) {
      const uxlcLetters = indexes.flatMap((index) => pieces[index].map((i) => units[i].letter)).join('');
      const tahot = indexes.map((index) => tahotLetters(verseTokens[index])).join('');
      const review = reviewedByWord.get(key);
      if (uxlcLetters !== tahot) {
        if (!review || consonants(review.uxlc) !== uxlcLetters || consonants(review.tahot) !== tahot) {
          stats.unmatchedWords += 1;
          report('ot-uxlc-unreviewed', key, `辅音不同：UXLC ${uxlcLetters || '（无）'} / TAHOT ${tahot}，保留 TAHOT`);
          continue;
        }
      } else if (review) {
        report('ot-uxlc-review-stale', key, '清单里有这个词，但辅音已与 TAHOT 相同');
      }
      if (review) {
        usedReviews.add(key);
        stats.reviewed += 1;
      }
      const tahotSurface = indexes.map((index) => verseTokens[index].surface + verseTokens[index].after).join('')
        .replace(/(^|\s)[פס](?=\s|$)/gu, '').replace(/[־׃׀׆\s]+$/u, '');
      if (review?.drop === 'word') {
        const first = verseTokens[indexes[0]];
        onVariant({
          ref: first.ref, bcv: first.bcv, wordNo: Number(key.split('#')[1]), posId: first.id, significant: review.significant ?? false,
          surface: tahotSurface, strong: indexes.map((index) => verseTokens[index].strong).join('/'),
          morph: indexes.map((index) => verseTokens[index].morph).join('/'), glossEn: indexes.map((index) => verseTokens[index].glossEn).join(' '),
          editions: 'TAHOT', textType: first.textType,
        });
        indexes.forEach((index) => dropped.add(verseTokens[index]));
        stats.dropped += 1;
        continue;
      }
      const dropMorphemes = Array.isArray(review?.drop) ? review.drop : [];
      const kept = indexes.filter((_, n) => !dropMorphemes.includes(n + 1));
      indexes.forEach((index, n) => {
        const token = verseTokens[index];
        const morpheme = n + 1;
        if (dropMorphemes.includes(morpheme)) {
          dropped.add(token);
          return;
        }
        const own = pieces[index];
        const isLast = index === kept.at(-1);
        // 语素内部的分隔写进词形（UXLC 把 TAHOT 的一个语素分成两个词时，如创 30:11 בָּ֣א גָ֑ד），语素末的分隔作 after
        const surface = own.map((i, k) => units[i].text + (k < own.length - 1 ? afterOf(units[i].sep) : '')).join('');
        const after = own.length > 0 ? afterOf(units[own.at(-1)!].sep) : (isLast ? token.after : '');
        if (surface && (surface !== token.surface || after !== token.after)) {
          stats.changedTokens += 1;
        }
        if (surface) {
          token.surface = surface;
          token.after = after;
        }
        const strong = review?.strong?.[morpheme];
        if (strong) {
          token.strong = strong;
        }
        const lemma = review?.lemma?.[morpheme];
        if (lemma) {
          token.lemma = lemma;
        }
        const morph = review?.morph?.[morpheme];
        if (morph) {
          token.morph = morph;
        }
        if (review) {
          const note = review.note ?? `TAHOT 作 ${tahotSurface}`;
          token.variantNote = token.variantNote ? `${note} | ${token.variantNote}` : note;
          token.significant = token.significant || (review.significant ?? false);
        }
      });
    }
    // 读型、写型按 UXLC 的 <q>/<k> 重定（TAHOT 的 Q 类型与 UXLC 不全一致，如人工核过的词主干已是抄本的写法）
    verseTokens.forEach((token) => {
      token.qere = false;
      token.ketiv = null;
    });
    for (const group of verse.ketivQere) {
      const owners = [...new Set(tokenOf.slice(group.from, group.to))].map((index) => verseTokens[index]).filter((token) => !dropped.has(token));
      owners.forEach((token) => {
        token.qere = true;
      });
      const holder = owners.at(-1) ?? verseTokens[tokenOf[Math.max(group.from - 1, 0)]];
      if (group.ketiv && holder) {
        holder.ketiv = holder.ketiv ? `${holder.ketiv} ${group.ketiv}` : group.ketiv;
      }
    }
    // 节末没有 sof pasuq 的（十诫的双重音读、UXLC 把节末与下一节连写）补一个空格，免得与下一节连在一起
    const last = verseTokens.filter((token) => !dropped.has(token)).at(-1);
    if (last && !/\s$/u.test(last.after)) {
      last.after += ' ';
    }
  }
  for (const item of reviewed) {
    if (!usedReviews.has(item.word)) {
      report('ot-uxlc-review-unused', item.word, '清单里的词在构建时没有用上');
    }
  }
  report('ot-uxlc', '', `换了 ${stats.changedTokens} 个语素的词形；人工核过的 ${stats.reviewed} 个词；保留 TAHOT 的 ${stats.unmatchedWords} 个词；删去 ${stats.dropped} 个词`);
  return { tokens: tokens.filter((token) => !dropped.has(token)), stats };
}
