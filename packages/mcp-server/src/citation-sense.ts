/**
 * 学术词典的「本处义项」：词条全文里列了本节经文出处的那个义项。
 *
 * 词典的简义只是词条开头几条，常常不是本处的意思（徒 15:25 ἔδοξεν 的前几条是 think / seem，本处在 2bβ「I decide」下，
 * 那里列着 Ac 15:22, 25, 28）。按出处找到义项，briefing 才给得出本处的意思。
 * 只做通用的文字处理：词条 HTML 去标签，按常见的书卷缩写认经文出处，按常见的义项标号（①、ⓐ、β.、2.、b.）截出义项开头。
 */
import { bookFromBcv } from '@bs/core';

/**
 * 各卷在学术词典里常见的写法（按书卷号，1 创世记 … 66 启示录）：BDAG、HALOT、SBL 等的缩写与全名。
 * 数字开头的（1 Cor、1S）数字与字母之间可有可无空格。
 */
const BOOK_ABBR: Record<number, string[]> = {
  1: ['Gn', 'Gen', 'Genesis'], 2: ['Ex', 'Exod', 'Exodus'], 3: ['Lv', 'Lev', 'Leviticus'], 4: ['Nu', 'Num', 'Numbers'],
  5: ['Dt', 'Deut', 'Deuteronomy'], 6: ['Jos', 'Josh', 'Joshua'], 7: ['Ju', 'Jdg', 'Judg', 'Judges'], 8: ['Ru', 'Ruth'],
  9: ['1S', '1 Sam', '1 Km', '1 Kgdms', '1 Samuel'], 10: ['2S', '2 Sam', '2 Km', '2 Kgdms', '2 Samuel'],
  11: ['1K', '1 Kgs', '3 Km', '3 Kgdms', '1 Kings'], 12: ['2K', '2 Kgs', '4 Km', '4 Kgdms', '2 Kings'],
  13: ['1C', '1 Ch', '1 Chr', '1 Chronicles'], 14: ['2C', '2 Ch', '2 Chr', '2 Chronicles'], 15: ['Ezr', 'Ezra', '2 Esdr'],
  16: ['Neh', 'Nehemiah'], 17: ['Est', 'Esth', 'Esther'], 18: ['Jb', 'Job'], 19: ['Ps', 'Pss', 'Psalm', 'Psalms'],
  20: ['Pr', 'Prov', 'Proverbs'], 21: ['Qoh', 'Eccl', 'Ecclesiastes'], 22: ['Ct', 'Cant', 'SSol', 'Song'], 23: ['Is', 'Isa', 'Isaiah'],
  24: ['Jr', 'Jer', 'Jeremiah'], 25: ['Lam', 'Lamentations'], 26: ['Ezk', 'Ezek', 'Ezekiel'], 27: ['Da', 'Dan', 'Daniel'],
  28: ['Ho', 'Hos', 'Hosea'], 29: ['Jl', 'Joel'], 30: ['Am', 'Amos'], 31: ['Ob', 'Obad', 'Obadiah'], 32: ['Jon', 'Jonah'],
  33: ['Mi', 'Mic', 'Micah'], 34: ['Na', 'Nah', 'Nahum'], 35: ['Hab', 'Habakkuk'], 36: ['Zeph', 'Zep', 'Zephaniah'],
  37: ['Hg', 'Hag', 'Haggai'], 38: ['Zech', 'Zch', 'Zechariah'], 39: ['Mal', 'Malachi'],
  40: ['Mt', 'Matt', 'Matthew'], 41: ['Mk', 'Mark'], 42: ['Lk', 'Luke'], 43: ['J', 'Jn', 'John'], 44: ['Ac', 'Acts'],
  45: ['Ro', 'Rom', 'Romans'], 46: ['1 Cor', '1 Corinthians'], 47: ['2 Cor', '2 Corinthians'], 48: ['Gal', 'Galatians'],
  49: ['Eph', 'Ephesians'], 50: ['Phil', 'Philippians'], 51: ['Col', 'Colossians'], 52: ['1 Th', '1 Thess', '1 Thessalonians'],
  53: ['2 Th', '2 Thess', '2 Thessalonians'], 54: ['1 Ti', '1 Tim', '1 Timothy'], 55: ['2 Ti', '2 Tim', '2 Timothy'],
  56: ['Tit', 'Titus'], 57: ['Phlm', 'Philemon'], 58: ['Hb', 'Heb', 'Hebrews'], 59: ['Js', 'Jas', 'James'],
  60: ['1 Pt', '1 Pet', '1 Peter'], 61: ['2 Pt', '2 Pet', '2 Peter'], 62: ['1J', '1 Jn', '1 John'], 63: ['2J', '2 Jn', '2 John'],
  64: ['3J', '3 Jn', '3 John'], 65: ['Jd', 'Jude'], 66: ['Rv', 'Rev', 'Revelation'],
};

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 词条 HTML → 纯文本（去标签、解实体、压空白）。 */
export function articleText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * 文中列出本节（bcv）的出处，返回出处末尾的位置。认「书卷 章:节」开头、后面用逗号分号接的一串：
 * 「Ac 15:22, 25, 28」里的 25、「Ac 15:23; 23:26」里的 23:26 都算，节的范围（15:22–25）也算。
 */
export function citationPositions(text: string, bcv: number): number[] {
  const book = bookFromBcv(bcv);
  const chapter = Math.floor(bcv / 1000) % 1000;
  const verse = bcv % 1000;
  const names = (BOOK_ABBR[book] ?? []).map((name) => escape(name).replace(/^(\d)\\? ?/, '$1\\s?').replace(/ /g, '\\s'));
  if (names.length === 0) return [];
  const head = new RegExp(`(?<![\\p{L}\\d])(?:${names.join('|')})\\.?\\s+(?=\\d+:\\d)`, 'gu');
  const item = /^\s*(?:(\d+):)?(\d+)(?:\s*[-–]\s*(\d+))?\s*[a-z]?/;
  const found: number[] = [];
  for (let match = head.exec(text); match; match = head.exec(text)) {
    let at = match.index + match[0].length;
    let current = 0;
    for (;;) {
      const piece = item.exec(text.slice(at));
      if (!piece) break;
      if (piece[1] === undefined && current === 0) break;
      if (piece[1] !== undefined) current = Number(piece[1]);
      const from = Number(piece[2]);
      const to = piece[3] ? Number(piece[3]) : from;
      at += piece[0].length;
      if (current === chapter && from <= verse && verse <= to) {
        found.push(at);
        break;
      }
      const sep = /^\s*[,;]\s*/.exec(text.slice(at));
      if (!sep) break;
      // 逗号后是新的书卷名时这一串结束（「Ac 15:23; Js 1:1」由下一轮 head 接着认）
      if (/^\s*[,;]\s*\p{L}/u.test(text.slice(at))) break;
      at += sep[0].length;
    }
  }
  return found;
}

/** 义项标号：圆圈数字、圆圈字母，「β.」「2.」「b.」（前面是空白或句首）。 */
const MARKER = /[①-⑳]|[ⓐ-ⓩ]|(?<=^|\s)(?:[α-ω]|\d{1,2}|[a-h])\.(?=\s)/gu;

const markerKind = (marker: string) => (/[①-⑳]/.test(marker) ? 'circled-digit' : /[ⓐ-ⓩ]/.test(marker) ? 'circled-letter'
  : /^[α-ω]/.test(marker) ? 'greek' : /^\d/.test(marker) ? 'digit' : 'letter');

const clip = (text: string, length: number) => (text.length > length ? `${text.slice(0, length).trimEnd()}…` : text);

/**
 * 词条里列了本节的义项摘录：上一级义项的开头、本义项的开头，到出处为止（中间过长时省略）。找不到本节时为 undefined。
 * bcvs 给几处（同一义项在范围内出现几次）时取第一个找得到的。
 */
export function senseExcerpt(html: string, bcvs: number[]): string | undefined {
  const text = articleText(html);
  // 词条用圆圈数字分义项（BDAG）时，「37.」这类普通数字是出处里的节号，不当标号
  const circled = /[\u2460-\u2473]/.test(text);
  const all = [...text.matchAll(MARKER)].map((match) => ({ at: match.index!, kind: markerKind(match[0]) }))
    .filter((marker) => !(circled && marker.kind === 'digit'));
  // 词条开头列词形时也引经文（παραδεδωκώς Ac 15:26）：优先取第一个义项标号之后的出处
  const positions = bcvs.flatMap((bcv) => citationPositions(text, bcv));
  const end = positions.find((at) => all.length > 0 && at > all[0].at) ?? positions[0];
  if (end === undefined) return undefined;
  const markers = all.filter((marker) => marker.at < end);
  const own = markers.at(-1);
  const start = own?.at ?? Math.max(0, end - 300);
  const parent = own ? [...markers].reverse().find((marker) => marker.kind !== own.kind) : undefined;
  const parentHead = parent ? `${clip(text.slice(parent.at, Math.min(own!.at, parent.at + 120)).trim(), 120)} … ` : '';
  const body = text.slice(start, end).trim();
  const ownText = body.length <= 320 ? body : `${body.slice(0, 200).trimEnd()} … ${body.slice(-100).trimStart()}`;
  return `${parentHead}${ownText}`;
}
