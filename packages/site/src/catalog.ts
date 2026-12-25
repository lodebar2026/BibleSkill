/** 书卷目录：全部书卷的简称、章数与已公开各章的审校状态；选章弹出层（books.js）和首页、书卷页的章号网格都用它。 */
import { BibleDb, bookAbbr, bookSlug, chapterFromBcv, isOldTestamentBook, listBooks } from '@bs/core';
import { esc } from './html.js';
import type { SiteBook, SiteChapter } from './source.js';

/** 一章在目录里的状态：类名与 app 选章弹出层相同（done 绿、half 橙、todo 灰）。 */
export type CatalogChapter = { state: 'done' | 'half'; label: string };
export type CatalogBook = { slug: string; name: string; abbr: string; ot: boolean; chapters: number; open: Record<number, CatalogChapter> };

const status = (chapter: SiteChapter): CatalogChapter => ({ state: chapter.review.state === 'reviewed' ? 'done' : 'half', label: chapter.review.label });

export function buildCatalog(books: SiteBook[], dbPath: string): CatalogBook[] {
  const db = new BibleDb(dbPath);
  return listBooks().flatMap((book) => {
    const last = db.lastVerseOfBook(book.id);
    if (!last) return [];
    const open = Object.fromEntries(books.find((item) => item.bookId === book.id)?.chapters.map((chapter) => [chapter.chapter, status(chapter)]) ?? []);
    return [{ slug: bookSlug(book.id), name: book.name, abbr: bookAbbr(book), ot: isOldTestamentBook(book.id), chapters: chapterFromBcv(last), open }];
  });
}

export const catalogScript = (catalog: CatalogBook[]): string => `window.BS_BOOKS=${JSON.stringify(catalog)};\n`;

/** 章号网格：已公开的是链接，没公开的灰字；prefix 是到书卷页的相对路径。 */
export function chapterGrid(book: CatalogBook, prefix: string): string {
  const cells = Array.from({ length: book.chapters }, (_, i) => i + 1).map((chapter) => {
    const open = book.open[chapter];
    return open ? `<a class="rpp-ch ${open.state}" href="${prefix}${chapter}/" title="${esc(open.label)}">${chapter}</a>` : `<span class="rpp-ch todo" title="尚未公开">${chapter}</span>`;
  });
  return `  <div class="rpp-ch-grid rpp-inline">${cells.join('')}</div>`;
}

export const LEGEND = '<div class="rpp-legend"><span><i class="done"></i>已人工审校</span><span><i class="half"></i>AI 译稿，或审校后有改动</span><span><i class="todo"></i>尚未公开</span></div>';
