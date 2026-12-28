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
// 希伯来圣经各卷还收了 CDCH 的写法（Nm、Jg、Ec、Mc……）
const BOOK_ABBR: Record<number, string[]> = {
  1: ['Gn', 'Gen', 'Genesis'], 2: ['Ex', 'Exod', 'Exodus'], 3: ['Lv', 'Lev', 'Leviticus'], 4: ['Nu', 'Nm', 'Num', 'Numbers'],
  5: ['Dt', 'Deut', 'Deuteronomy'], 6: ['Jos', 'Josh', 'Joshua'], 7: ['Ju', 'Jg', 'Jdg', 'Judg', 'Judges'], 8: ['Ru', 'Ruth'],
  9: ['1S', '1 Sam', '1 Km', '1 Kgdms', '1 Samuel'], 10: ['2S', '2 Sam', '2 Km', '2 Kgdms', '2 Samuel'],
  11: ['1K', '1 Kgs', '3 Km', '3 Kgdms', '1 Kings'], 12: ['2K', '2 Kgs', '4 Km', '4 Kgdms', '2 Kings'],
  13: ['1C', '1 Ch', '1 Chr', '1 Chronicles'], 14: ['2C', '2 Ch', '2 Chr', '2 Chronicles'], 15: ['Ezr', 'Ezra', '2 Esdr'],
  16: ['Neh', 'Ne', 'Nehemiah'], 17: ['Est', 'Esth', 'Esther'], 18: ['Jb', 'Job'], 19: ['Ps', 'Pss', 'Psalm', 'Psalms'],
  20: ['Pr', 'Prov', 'Proverbs'], 21: ['Qoh', 'Ec', 'Eccl', 'Ecclesiastes'], 22: ['Ct', 'Ca', 'Cant', 'SSol', 'Song'], 23: ['Is', 'Isa', 'Isaiah'],
  24: ['Jr', 'Jer', 'Jeremiah'], 25: ['Lam', 'Lm', 'Lamentations'], 26: ['Ezk', 'Ezek', 'Ezekiel'], 27: ['Da', 'Dn', 'Dan', 'Daniel'],
  28: ['Ho', 'Hos', 'Hosea'], 29: ['Jl', 'Joel'], 30: ['Am', 'Amos'], 31: ['Ob', 'Obad', 'Obadiah'], 32: ['Jon', 'Jonah'],
  33: ['Mi', 'Mc', 'Mic', 'Micah'], 34: ['Na', 'Nah', 'Nahum'], 35: ['Hab', 'Hb', 'Habakkuk'], 36: ['Zeph', 'Zp', 'Zep', 'Zephaniah'],
  37: ['Hg', 'Hag', 'Haggai'], 38: ['Zech', 'Zc', 'Zch', 'Zechariah'], 39: ['Mal', 'Ml', 'Malachi'],
  40: ['Mt', 'Matt', 'Matthew'], 41: ['Mk', 'Mark'], 42: ['Lk', 'Luke'], 43: ['J', 'Jn', 'John'], 44: ['Ac', 'Acts'],
  45: ['Ro', 'Rom', 'Romans'], 46: ['1 Cor', '1 Corinthians'], 47: ['2 Cor', '2 Corinthians'], 48: ['Gal', 'Galatians'],
  49: ['Eph', 'Ephesians'], 50: ['Phil', 'Philippians'], 51: ['Col', 'Colossians'], 52: ['1 Th', '1 Thess', '1 Thessalonians'],
  53: ['2 Th', '2 Thess', '2 Thessalonians'], 54: ['1 Ti', '1 Tim', '1 Timothy'], 55: ['2 Ti', '2 Tim', '2 Timothy'],
  56: ['Tit', 'Titus'], 57: ['Phlm', 'Philemon'], 58: ['Hb', 'Heb', 'Hebrews'], 59: ['Js', 'Jas', 'James'],
  60: ['1 Pt', '1 Pet', '1 Peter'], 61: ['2 Pt', '2 Pet', '2 Peter'], 62: ['1J', '1 Jn', '1 John'], 63: ['2J', '2 Jn', '2 John'],
  64: ['3J', '3 Jn', '3 John'], 65: ['Jd', 'Jude'], 66: ['Rv', 'Rev', 'Revelation'],
};

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 简义的包裹符号：词条转纯文本时把简义包起来，之后按义项取出。 */
const OPEN = '\u27ea';
const CLOSE = '\u27eb';

/** 旧约词干名、词形标签、义项小字母（「b.」）等粗体标签（有的词典粗体多是简义，但也标词干与义项），不算简义。 */
const NOT_GLOSS = /^(qal|ni|nif|niph|pi|piel|pu|pual|hi|hif|hiph|ho|hof|hoph|htp|hit|hitp|hithp|hišt|pil|pol|polel|polal|pilp|peal|pael|haf|aph|itpe|itpa|cj|rd|sf|cs|pl|sg|du|abs|fem|masc|adj|subst|pf|impf|impv|ptc|inf|cstr|pass|with|[a-h])\.?$/i;

/**
 * 词条 HTML → 纯文本（去标签、解实体、压空白），简义用 ⟪ ⟫ 包起来。简义的认法：有 field-transeq（BDAG 的译词等值）就只认它；
 * 没有时认粗体（HALOT 的简义是粗体），不含数字（出处）、不是词干名的。
 */
export function articleText(html: string): string {
  const transeq = /class="field-transeq/.test(html);
  const marked = transeq
    ? html.replace(/<span class="field-transeq[^"]*">((?:<span[^>]*>)?)([^<]+)/g, (_, inner: string, gloss: string) => `${inner}${OPEN}${gloss}${CLOSE}`)
    : html.replace(/(<span[^>]*font-weight:\s*bold[^>]*>)([^<]+)/g, (whole, open: string, gloss: string) =>
      (/\d/.test(gloss) || NOT_GLOSS.test(gloss.trim()) || !/[a-z]/.test(gloss) ? whole : `${open}${OPEN}${gloss}${CLOSE}`));
  return marked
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
 * 「Ac 15:22, 25, 28」里的 25、「Ac 15:23; 23:26」里的 23:26、「Gn 22:8 41:33」里的 41:33 都算，节的范围（15:22–25）也算。
 */
export function citationPositions(text: string, bcv: number): number[] {
  const book = bookFromBcv(bcv);
  const chapter = Math.floor(bcv / 1000) % 1000;
  const verse = bcv % 1000;
  const names = (BOOK_ABBR[book] ?? []).map((name) => escape(name).replace(/^(\d)\\? ?/, '$1\\s?').replace(/ /g, '\\s'));
  if (names.length === 0) return [];
  const head = new RegExp(`(?<![\\p{L}\\d])(?:${names.join('|')})\\.?\\s+(?=\\d+:\\d)`, 'gu');
  // 节号后可紧跟一个字母（13:5f、3:16ab 的 a）；不吃后面的空格，HALOT 只隔空格的连写出处要靠它接下一项
  const item = /^\s*(?:(\d+):)?(\d+)(?:\s*[-–]\s*(\d+))?(?:[a-z]{1,2}(?![a-z]))?/;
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
      // HALOT 连写的出处只用空格隔开（Gn 22:8 41:33 Dt 12:13）：只隔空格时下一项须是「章:节」
      const sep = /^\s*[,;]\s*/.exec(text.slice(at)) ?? /^\s+(?=\d+:\d)/.exec(text.slice(at));
      if (!sep) break;
      // 逗号后是新的书卷名时这一串结束（「Ac 15:23; Js 1:1」由下一轮 head 接着认）
      if (/^\s*[,;]\s*\p{L}/u.test(text.slice(at))) break;
      at += sep[0].length;
    }
  }
  return found;
}

/** 义项标号：圆圈数字、圆圈字母，「β.」「2.」「1a.」「b.」（前面是空白、句首或破折号：「—12.」「—a.」）。「1a.」算数字一级。 */
const MARKER = /[①-⑳]|[ⓐ-ⓩ]|(?<=^|\s|—)(?:[α-ω]|\d{1,2}[a-h]?|[a-h])\.(?=\s)/gu;

const markerKind = (marker: string) => (/[①-⑳]/.test(marker) ? 'circled-digit' : /[ⓐ-ⓩ]/.test(marker) ? 'circled-letter'
  : /^[α-ω]/.test(marker) ? 'greek' : /^\d/.test(marker) ? 'digit' : 'letter');

const clip = (text: string, length: number) => (text.length > length ? `${text.slice(0, length).trimEnd()}…` : text);

/** 本处义项最多给几条简义、合起来最多几个字（省 token）。 */
const GLOSS_COUNT = 6;
const GLOSS_CHARS = 120;
/** 找不到简义时退回的摘录（义项开头）最多几个字。 */
const EXCERPT_CHARS = 120;

/**
 * 词条里列了本节出处的那个义项：给它的简义（BDAG 的 field-transeq、HALOT 的粗体），本义项没有简义时取上一级义项的；
 * 紧挨着本节出处的例句译文作「本节：…」附上。都没有时退回义项开头一段（去掉括号里的文献出处，120 字内）。找不到本节时为 undefined。bcvs 给几处时取第一个找得到的。
 */
type Marker = { at: number; kind: string };

/** 在纯文本词条里找本节出处（end）与它所在的义项：own 是本义项的标号，start 是义项开头，parent 是上一级标号，next 是本节之后的第一个标号。 */
function locate(text: string, bcvs: number[]): { end: number; start: number; own?: Marker; parent?: Marker; next?: Marker } | undefined {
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
  return { end, start, own, parent, next: all.find((marker) => marker.at >= end) };
}

export function senseExcerpt(html: string, bcvs: number[]): string | undefined {
  const text = articleText(html);
  const found = locate(text, bcvs);
  if (!found) return undefined;
  const { end, start, parent } = found;
  const glossRe = () => new RegExp(`${OPEN}([^${CLOSE}]+)${CLOSE}`, 'g');
  // 例句的原文也可能标成 transeq，只要英文
  const clean = (gloss: string) => gloss.trim().replace(/[,;:.]$/, '');
  const english = (gloss: string) => /[a-z]/i.test(gloss);
  // 义项的简义：标号之后 120 字内、第一个出处（数字）之前的那几条；后面标成 transeq 的多是例句的译文（Simon the Zealot），不算
  const headGlosses = (from: number, to: number) => {
    const window = text.slice(from, Math.min(to, from + 120));
    const cut = window.slice(2).search(/\d/);
    const head = cut < 0 ? window : window.slice(0, cut + 2);
    return [...new Set([...head.matchAll(glossRe())].map((match) => clean(match[1])).filter(english))];
  };
  const glosses = headGlosses(start, end);
  const picked = glosses.length > 0 ? glosses : parent ? headGlosses(parent.at, start) : [];
  // 紧挨着本节出处的例句译文，往往就是词典对本节的翻译（Ac 15:26 men who have risked … their lives）
  // 例句与本节出处之间不能隔着别的经文出处（否则是别处的例句：Mt 5:26 you will never be released from there … Ac 15:24）
  const segment = text.slice(start, end);
  const before = [...segment.matchAll(glossRe())].filter((match) => {
    const gap = segment.slice(match.index! + match[0].length);
    return gap.length <= 150 && (gap.match(/\d+:\d+/g) ?? []).length <= 1 && english(match[1]);
  }).at(-1);
  const example = before ? clean(before[1]) : undefined;
  if (picked.length > 0 || example) {
    const head = clip(picked.slice(0, GLOSS_COUNT).join('; '), GLOSS_CHARS);
    return [head, example && !picked.includes(example) ? `本节：${clip(example, 80)}` : ''].filter(Boolean).join(' ｜ ');
  }
  // 括号里多是词典引的古典、教父文献出处，可以嵌套：由内向外反复去
  let body = text.slice(start, end).replace(new RegExp(`[${OPEN}${CLOSE}]`, 'g'), '');
  for (let previous = ''; previous !== body;) {
    previous = body;
    body = body.replace(/\([^()]*\d[^()]*\)/g, '');
  }
  body = body.replace(/\s+([,;.])/g, '$1').replace(/\s+/g, ' ').trim();
  // 只取义项开头（多是释义本身），后面的例句、出处对选词用处不大
  return clip(body, EXCERPT_CHARS);
}

/** 旧约词干名（词条里义项按词干分组，各组标号从 1 重来），senseText 用来标出本义项属于哪个词干。 */
const STEM = /(?<![\p{L}])(Qal|Ni|Niph|Pi|Piel|Pu|Pual|Hi|Hiph|Ho|Hoph|Htp|Hitp|Hithp|Hišt|Pol|Polel|Polal|Pilp|Peal|Pael|Haf|Aph|Itpe|Itpa)\.?(?=\s)/gu;

/**
 * 圣经以外的出处：死海古卷（1QS 4 3、4QInstr d 77 4、11QT 66 9、CD 9 16）、便西拉（Si 36:21）、穆拉巴阿特与马萨达文献、
 * 陶片铭文（Lachish ost. 4:11）。这些反映第二圣殿时期及以后的用法，直译圣经时不拿来定义项。
 */
const EXTRA_BIBLICAL = String.raw`(?:\d{1,2}Q[\p{L}\d]*(?:\s[a-z])?(?:\s\d+){1,3}|CD\s\d+(?:\s\d+)?|Si\s\d+:\d+(?:[–-]\d+)?|(?:Mur|Mas|XHev|5/6Hev)[\p{L}\d]*(?:\s\d+){1,3}|\p{Lu}\p{Ll}+\sost\.\s\d+(?::\d+)?)`;

/**
 * 去掉义项里只靠圣经以外出处撑着的那一项（「lost item CD 9 16」整项去掉，连同前面的逗号、分号），
 * 夹在圣经出处中间的（「Gn 30:31 ; CD 9 16」）也去掉；括号里只为它作注的连括号去掉。
 */
export function withoutExtraBiblical(text: string): string {
  const item = new RegExp(`[,;][^,;—()]*?(?<![\\p{L}\\d])${EXTRA_BIBLICAL}\\s*(?=[,;.)]|$)`, 'gu');
  // 剩下的（括号里的、项中间的）单去出处
  const bare = new RegExp(`(?<![\\p{L}\\d])${EXTRA_BIBLICAL}`, 'gu');
  // 括号里只是给圣经以外出处作注的（「f. Si 43:29」），连括号去掉
  const note = new RegExp(`\\([^()\\d]*${EXTRA_BIBLICAL}[^()]*\\)`, 'gu');
  return text.replace(note, '').replace(item, '').replace(bare, '')
    .replace(/\(\s*[,;]?\s*\)/g, '').replace(/([,;])\s*([,;.])/g, '$2').replace(/^\s*[,;]\s*/, '');
}

/** senseText 最多给几个字。 */
const SENSE_TEXT_CHARS = 260;

/**
 * 列了本节出处的那个义项的全文（从义项标号到本节之后的下一个标号或词干名），不只简义：动词的支配格、介词搭配（with accus.、אֶל over、+ מִן from）
 * 与相邻义项的分界都在这里。义项前面有词干名时冠上（「Hi. 3. trust in ( בְּ ) …」）。去掉简义的包裹符号与圣经以外的出处（死海古卷、便西拉等），260 字内。
 * 找不到本节、本节出处前面没有义项标号（引在词形表里）时为 undefined。
 */
export function senseText(html: string, bcvs: number[]): string | undefined {
  const text = articleText(html);
  const found = locate(text, bcvs);
  if (!found) return undefined;
  const { end, own, next } = found;
  // 本节出处前面没有义项标号（多半引在词条开头的词形表里）：不是本处义项，不给
  if (!own) return undefined;
  // 词条末尾按介词汇总搭配（「Preps.: (1) לְ to … (2) בְּ in hand Gn 22:6」）时，出处在汇总里：从汇总开头取，不算前面那个义项
  const summary = [...text.slice(own.at, end).matchAll(/(?<![\p{L}])Preps?\.:/gu)].at(-1);
  const start = summary ? own.at + summary.index! : own.at;
  const stem = [...text.slice(0, start).matchAll(STEM)].at(-1)?.[1];
  // 到下一个义项标号或下一个词干名为止（换词干时标号从 1 重来，中间隔着词干的词形表）
  const nextStem = [...text.slice(end).matchAll(STEM)][0];
  const bounds = [next?.at, nextStem ? end + nextStem.index! : undefined].filter((at): at is number => at !== undefined && at - end <= SENSE_TEXT_CHARS);
  const stop = bounds.length > 0 ? Math.min(...bounds) : end + 80;
  let body = withoutExtraBiblical(text.slice(start, Math.max(stop, end)).replace(new RegExp(`[${OPEN}${CLOSE}]`, 'g'), ''));
  body = body.replace(/\s+([,;.)])/g, '$1').replace(/\(\s+/g, '(').replace(/\s+/g, ' ').replace(/[\s—]+$/, '').trim();
  return clip(stem ? `${stem}. ${body}` : body, SENSE_TEXT_CHARS);
}
