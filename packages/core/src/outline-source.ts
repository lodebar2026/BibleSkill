/**
 * 列大纲用的原文：按段落分行、去掉不影响看结构的符号，太长的书卷按固定的分界分几部分。命令行（分部分各开一个会话）与 MCP 简报共用。
 *
 * 省 token：只给文字，不带词条、词法、词义；希伯来文去元音与重音，希腊文去重音与气号；位置写「16:11」，不写词 id。
 */
import type { BibleDb, Token } from './db.js';
import { bookById, toBcv, type ScriptureRange } from './ref.js';

/** 一次给全文的上限（字符）；超过就按 OUTLINE_PARTS 分几部分。 */
export const OUTLINE_FULL_LIMIT = 60_000;

const verseLabel = (bcv: number) => `${Math.floor(bcv / 1000) % 1000}:${bcv % 1000}`;

/** 一段原文。start 为 null：范围从段落中间开始，接着前一段，不能加标题。at 是段首的位置，节中的段首写「8:1b」。 */
/** section：分段数据里带小标题的段首（大段起点），标题就放在这些位置；标题文字本身不给模型。 */
export type OutlineRow = { start: string | null; at: string; section?: true; tokens: Token[] };

/** 按段首把词分段。 */
export function outlineRows(tokens: Token[], starts: Set<string>, sections: Set<string> = new Set()): OutlineRow[] {
  const rows: OutlineRow[] = [];
  let bcv = 0;
  let middle = 0;
  tokens.forEach((token) => {
    const verseInitial = token.bcv !== bcv;
    if (verseInitial) {
      bcv = token.bcv;
      middle = 0;
    }
    if (starts.has(token.id)) {
      if (!verseInitial) middle += 1;
      rows.push({ start: token.id, at: verseLabel(token.bcv) + (verseInitial ? '' : String.fromCharCode(97 + middle)), ...(sections.has(token.id) ? { section: true as const } : {}), tokens: [] });
    } else if (rows.length === 0) rows.push({ start: null, at: '', tokens: [] });
    rows.at(-1)!.tokens.push(token);
  });
  return rows;
}

/** 范围内的段落；没有分段数据的书卷一节一行，节首都可以作段首。 */
export function readOutlineRows(db: Pick<BibleDb, 'tokensInRange' | 'hasParagraphs' | 'paragraphsInRange'>, range: ScriptureRange): OutlineRow[] {
  const tokens = db.tokensInRange(range.startBcv, range.endBcv);
  if (tokens.length === 0) throw new Error(`数据库里没有这段经文：${range.bookName}`);
  const breaks = db.hasParagraphs(range.bookId) ? db.paragraphsInRange(range.startBcv, range.endBcv) : [];
  const starts = db.hasParagraphs(range.bookId)
    ? breaks.map((item) => item.tokenId)
    : tokens.filter((token, index) => token.bcv !== tokens[index - 1]?.bcv).map((token) => token.id);
  // 诗篇「Book Two」这类是卷次标记，不是小标题
  const sections = breaks.filter((item) => item.heading && !/^Book\b/.test(item.heading)).map((item) => item.tokenId);
  return outlineRows(tokens, new Set(starts), new Set(sections));
}

/** 去掉元音、重音与气号后的原文；换节处标节号（跨章时带章号）。 */
export function outlineText(tokens: Token[]): string {
  let bcv = 0;
  const text = tokens.map((token) => {
    const label = verseLabel(token.bcv);
    const mark = bcv !== 0 && token.bcv !== bcv ? `[${Math.floor(token.bcv / 1000) === Math.floor(bcv / 1000) ? label.split(':')[1] : label}] ` : '';
    bcv = token.bcv;
    return `${mark}${token.speechStart ? '“' : ''}${token.surface}${token.after}`;
  }).join('');
  return text.normalize('NFD').replace(/[\u0300-\u036f\u0591-\u05BD\u05BF\u05C0-\u05C2\u05C4-\u05C7]/g, '').normalize('NFC').replace(/\s+/g, ' ').trim();
}

/**
 * 长书卷固定的分界（英文节号）：每部分从哪里开始，第一部分从卷首起，不写。按各卷公认的结构定，并落在分段数据的大段（带小标题的段首）起点上，每部分不超过 OUTLINE_FULL_LIMIT。
 * 没列的书卷都不超过上限，一次做完。要改分法直接改这里；outline-source.test.ts 核对长度与段首。
 */
export const OUTLINE_PARTS: Record<number, string[]> = {
  1: ['12:1', '25:19', '37:1'], // 创：太初；亚伯拉罕；雅各；约瑟
  2: ['19:1'], // 出：出埃及到西奈；西奈立约与会幕
  3: ['17:1'], // 利：献祭、祭司、洁净、赎罪日；圣洁的条例
  4: ['10:11', '22:1'], // 民：西奈；旷野；摩押平原
  5: ['4:44', '29:1'], // 申：第一篇讲论；第二篇讲论（律法）；摩押立约与摩西离世
  9: ['16:1'], // 撒上：撒母耳与扫罗；大卫与扫罗
  11: ['12:1'], // 王上：所罗门；王国分裂
  12: ['18:1'], // 王下：到以色列亡国；犹大
  13: ['10:1'], // 代上：家谱；大卫
  14: ['10:1'], // 代下：所罗门；犹大诸王
  19: ['42:1', '73:1', '90:1', '107:1'], // 诗：五卷
  23: ['40:1', '56:1'], // 赛：1–39；40–55；56–66
  24: ['26:1', '46:1'], // 耶：预言；叙事为主；论列国与附录
  26: ['25:1', '33:1'], // 结：审判以色列；论列国；复兴
  40: ['11:2', '19:1'], // 太：以讲论的收尾句（11:1、19:1）为界
  41: ['8:27'], // 可：加利利；往耶路撒冷
  42: ['9:51', '19:28'], // 路：加利利；上耶路撒冷的路上；耶路撒冷
  43: ['5:1', '13:1'], // 约：从迦拿到迦拿；节期中的工作；离别与受难
  44: ['13:1', '21:17'], // 徒：耶路撒冷到安提阿；保罗的旅程；被捕到罗马
};

/** 整卷（或长范围）分成的几部分，写成经文范围；不超过上限时只有一项。分界处在本库里不是节首的段首时，改用最近的一个。 */
export function outlineParts(db: Pick<BibleDb, 'tokensInRange' | 'hasParagraphs' | 'paragraphsInRange'>, range: ScriptureRange): string[] {
  const rows = readOutlineRows(db, range);
  const { name } = bookById(range.bookId);
  const first = rows[0].tokens[0].bcv;
  const last = rows.at(-1)!.tokens.at(-1)!.bcv;
  const size = rows.reduce((sum, row) => sum + outlineText(row.tokens).length, 0);
  const starts = [first];
  if (size > OUTLINE_FULL_LIMIT) {
    const usable = rows.filter((row) => row.start !== null && !/[a-z]$/.test(row.at)).map((row) => row.tokens[0].bcv);
    for (const place of OUTLINE_PARTS[range.bookId] ?? []) {
      const [chapter, verse] = place.split(':').map(Number);
      const wanted = toBcv(range.bookId, chapter, verse);
      // 诗篇的标题是第 0 节，从标题起
      const start = usable.reduce((best, bcv) => (Math.abs(bcv - wanted) < Math.abs(best - wanted) ? bcv : best), usable[0]);
      if (start > starts.at(-1)! && start <= last) starts.push(chapterTitle(usable, start));
    }
  }
  const verses = [...new Set(rows.flatMap((row) => row.tokens.map((token) => token.bcv)))];
  return starts.map((start, index) => {
    const end = index + 1 < starts.length ? verses[verses.indexOf(starts[index + 1]) - 1] : last;
    return `${name} ${verseLabel(start)}-${verseLabel(end)}`;
  });
}

/** 第 1 节前面还有标题（第 0 节）时从标题起。 */
const chapterTitle = (usable: number[], bcv: number) => (bcv % 1000 === 1 && usable.includes(bcv - 1) ? bcv - 1 : bcv);
