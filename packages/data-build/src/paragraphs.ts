/**
 * 分段与小标题（可选，构建时给 --paragraphs；新约如 UBS5，旧约如 ESV）。
 *
 * 文件格式（自备，不随仓库分发）：
 *   { "source": "UBS5", "breaks": [ { "book": 44, "chapter": 8, "verse": 1, "letters": 36, "heading": "…" }, … ] }
 * - book：新教 66 卷序号；chapter、verse：原文节号（新约 NA28/UBS5，旧约 BHS）；
 * - letters：本节在分段处之前的字母数（NFD 分解后只数字母，不计重音、标点、空格），0 = 节首；
 * - heading：段前的小标题，没有就省略。
 *
 * 可选的 lines：新约引诗（UBS5 的 q 行）的排法，位置写法同 breaks，另带 kind：
 *   { "book": 44, "chapter": 2, "verse": 17, "letters": 0, "kind": "line", "level": 1 }
 * - line：两行以上的引诗，每行一条，level 是缩进级（q1/q2/q3 → 1/2/3）；
 * - short：只有一行的短诗句（阅读时接在正文里，只标出范围）；
 * - end：引诗结束、正文接回处（长引诗之后另起一行但不算新段；短诗句到这里为止）。
 *
 * 分段落到主干词上：按原文节号把主干词分组，在节内数字母，落到恰好在 letters 处开始的那个词（旧约主干是语素，要落在词的首个语素上）；
 * letters 等于整节字母数时（分段在节末，如可 16:8 短结尾之后、罗 16:23 之后），落到下一个主干词。
 */
import { readFileSync } from 'node:fs';
import { toBcv } from '@bs/core';
import type { Report, TokenRow } from './stepbible.js';

export type ParagraphBreak = { book: number; chapter: number; verse: number; letters: number; heading?: string };

export type ParagraphRow = { tokenId: string; bcv: number; heading: string | null };

export const VERSE_LINE_KINDS = ['line', 'short', 'end'] as const;
export type VerseLineBreak = Omit<ParagraphBreak, 'heading'> & { kind: (typeof VERSE_LINE_KINDS)[number]; level?: number };
export type VerseLineRow = { tokenId: string; bcv: number; kind: VerseLineBreak['kind']; level: number | null };

export function loadParagraphs(file: string): { source: string; breaks: ParagraphBreak[]; lines: VerseLineBreak[] } {
  const data = JSON.parse(readFileSync(file, 'utf8')) as { source?: string; breaks?: ParagraphBreak[]; lines?: VerseLineBreak[] };
  if (!Array.isArray(data.breaks)) {
    throw new Error(`${file} 里没有 breaks 数组`);
  }
  const lines = (data.lines ?? []).filter((line) => VERSE_LINE_KINDS.includes(line.kind));
  return { source: data.source ?? 'paragraphs', breaks: data.breaks, lines };
}

export function letterCount(text: string): number {
  return text.normalize('NFD').replace(/[^\p{L}]/gu, '').length;
}

type LocatableToken = Pick<TokenRow, 'id' | 'bcv' | 'surface' | 'maculaBcv'>;

/** 原文节号 + 节内字母偏移 → 主干词。对不上的（字母数超出本节、落在词中间、节不存在）记进 report，返回 undefined。 */
function wordLocator(tokens: LocatableToken[], report: Report, code: string) {
  const byVerse = new Map<number, LocatableToken[]>();
  const next = new Map<string, Pick<TokenRow, 'id' | 'bcv'>>();
  tokens.forEach((token, index) => {
    byVerse.set(token.maculaBcv, [...(byVerse.get(token.maculaBcv) ?? []), token]);
    if (index + 1 < tokens.length) {
      next.set(token.id, tokens[index + 1]);
    }
  });
  return (item: Omit<ParagraphBreak, 'heading'>): Pick<TokenRow, 'id' | 'bcv'> | undefined => {
    const where = `${item.book}:${item.chapter}:${item.verse}+${item.letters}`;
    const words = byVerse.get(toBcv(item.book, item.chapter, item.verse));
    if (!words) {
      report(code, where, '主干里没有这一节');
      return undefined;
    }
    let offset = 0;
    let hit: Pick<TokenRow, 'id' | 'bcv'> | undefined = words.find((word) => {
      if (offset === item.letters) {
        return true;
      }
      offset += letterCount(word.surface);
      return false;
    });
    if (!hit && offset === item.letters) {
      hit = next.get(words.at(-1)!.id);
    }
    if (!hit || (hit.id.startsWith('o') && !hit.id.endsWith('1'))) {
      report(code, where, !hit && offset < item.letters ? `本节只有 ${offset} 个字母` : '分段处落在词中间');
      return undefined;
    }
    return hit;
  };
}

/** 分段 → 主干词。对不上的记进 report，跳过。 */
export function locateParagraphs(tokens: LocatableToken[], breaks: ParagraphBreak[], report: Report): ParagraphRow[] {
  const locate = wordLocator(tokens, report, 'paragraph-unmatched');
  const rows = new Map<string, ParagraphRow>();
  for (const item of breaks) {
    const hit = locate(item);
    if (!hit) continue;
    const heading = item.heading?.trim() || null;
    const existing = rows.get(hit.id);
    rows.set(hit.id, { tokenId: hit.id, bcv: hit.bcv, heading: existing?.heading ?? heading });
  }
  return [...rows.values()];
}

/** 引诗的行 → 主干词。同一个词上有几条时，行首（line、short）优先于 end（上一段引诗刚结束、下一段紧接着开始）。 */
export function locateVerseLines(tokens: LocatableToken[], lines: VerseLineBreak[], report: Report): VerseLineRow[] {
  const locate = wordLocator(tokens, report, 'verse-line-unmatched');
  const rows = new Map<string, VerseLineRow>();
  for (const item of lines) {
    const hit = locate(item);
    if (!hit) continue;
    if (item.kind === 'end' && rows.has(hit.id)) continue;
    rows.set(hit.id, { tokenId: hit.id, bcv: hit.bcv, kind: item.kind, level: item.kind === 'line' ? item.level ?? 1 : null });
  }
  return [...rows.values()];
}
