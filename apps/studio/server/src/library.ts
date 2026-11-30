/**
 * 已有数据：扫描工作目录的 <书名>/chNN/，列出有子句分析或译文的章及其状态；某卷的全部章号（给「未做的章」）。
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { chapterFromBcv, findBookByName, listBooks, toBcv, type ClauseEntity, type ClauseText } from '@bs/core';
import type { Workspace } from './workspace.js';

export type ChapterStatus = {
  chapter: number;
  /** 有子句分析的节数、有译文的节数。 */
  analyzed: number;
  translated: number;
  /** 待复核、有歧义的子句数。 */
  needsReview: number;
  ambiguous: number;
  /** 最后修改时间（ISO）。 */
  mtime: string;
};

export type BookStatus = { bookId: number; bookName: string; isOT: boolean; chapters: ChapterStatus[] };

const verseCount = (bcvs: number[]) => new Set(bcvs).size;

async function chapterStatus(ws: Workspace, bookName: string, chapter: number, dir: string): Promise<ChapterStatus | null> {
  const files = ['clause_entities.json', 'clauses.json'].map((name) => path.join(dir, name)).filter((file) => existsSync(file));
  if (files.length === 0) {
    return null;
  }
  const store = ws.deps.store;
  const [entities, texts]: [ClauseEntity[], ClauseText[]] = await Promise.all([store.readClauseEntities(bookName, chapter), store.readClauseTexts(bookName, chapter)]);
  if (entities.length === 0 && texts.length === 0) {
    return null;
  }
  return {
    chapter,
    analyzed: verseCount(entities.map((clause) => Number(clause.id.match(/^\d+/)![0]))),
    translated: verseCount(texts.map((text) => text.bcv)),
    needsReview: entities.filter((clause) => clause.status === 'needs-review').length,
    ambiguous: entities.filter((clause) => clause.status === 'ambiguous').length,
    mtime: new Date(Math.max(...files.map((file) => statSync(file).mtimeMs))).toISOString(),
  };
}

export async function scanLibrary(ws: Workspace): Promise<BookStatus[]> {
  const books: BookStatus[] = [];
  for (const book of listBooks()) {
    const bookDir = path.join(ws.workdir, book.name);
    if (!existsSync(bookDir)) {
      continue;
    }
    const chapters: ChapterStatus[] = [];
    for (const name of readdirSync(bookDir)) {
      const match = /^ch(\d+)$/.exec(name);
      if (!match) {
        continue;
      }
      const status = await chapterStatus(ws, book.name, Number(match[1]), path.join(bookDir, name));
      if (status) {
        chapters.push(status);
      }
    }
    if (chapters.length > 0) {
      books.push({ bookId: book.id, bookName: book.name, isOT: book.id <= 39, chapters: chapters.sort((a, b) => a.chapter - b.chapter) });
    }
  }
  return books;
}

/** 某卷在数据库里的全部章号。 */
export function bookChapters(ws: Workspace, bookName: string): number[] {
  const book = findBookByName(bookName);
  if (!book) {
    throw new Error(`不认识的书名：${bookName}`);
  }
  const tokens = ws.deps.db.tokensInRange(toBcv(book.id, 1, 0), toBcv(book.id, 999, 999));
  return [...new Set(tokens.map((token) => chapterFromBcv(token.bcv)))].sort((a, b) => a - b);
}

export function allBooks() {
  return listBooks().map((book) => ({ bookId: book.id, bookName: book.name, isOT: book.id <= 39 }));
}
