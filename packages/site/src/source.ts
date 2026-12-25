/**
 * 从工作目录取要公开的章：先整个复制到临时目录再读（loadDiagram 会把词级对照写回 alignment.json，不能让它碰正式工作目录），
 * 按白名单投影，用完删掉副本。数据库必须是只用开放数据建的那一份。
 */
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  BibleDb, bcvOfTokenId, bookSlug, chapterFingerprint, chapterFromBcv, contentHash, type DiagramData, headingClauses, loadDiagram, type Outline, parseScriptureRange, pendingClauses,
  type PublishChapter, type PublishConfig, readChapterContent, type ReviewState, reviewState, sensitiveNote, toPublicDiagram, untranslatedVerses, type WithheldNote, WorkFileStore,
} from '@bs/core';

export type SiteChapter = {
  slug: string; bookId: number; bookName: string; chapter: number; data: DiagramData;
  /** 公开内容的指纹，定版本号用；审校标记的指纹见 review。 */
  hash: string; review: ReviewState; pending: string[]; withheld: WithheldNote[]; untranslated: number[];
};
export type SiteBook = { slug: string; bookId: number; bookName: string; units: Outline['units']; chapters: SiteChapter[] };

/** 公开库不能带校勘本、分段文件；返回不合格的理由。 */
export function databaseProblems(dbPath: string): string[] {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const row = db.prepare(`select value from meta where key = 'sources'`).get() as { value: string } | undefined;
    if (!row) return ['数据库没有记来源（meta.sources）'];
    const sources = JSON.parse(row.value) as Record<string, unknown>;
    const given = (value: unknown) => (Array.isArray(value) ? value.length > 0 : Boolean(value));
    return [['criticalText', '校勘本'], ['paragraphs', '分段文件']].filter(([key]) => given(sources[key])).map(([, label]) => `数据库是带${label}建的，不能用来公开`);
  } finally {
    db.close();
  }
}

/** 词典收录的全部 Strong 号（词卡会查到的）。 */
export function allStrongs(dbPath: string): string[] {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return (db.prepare('select distinct strong from token order by strong').all() as Array<{ strong: string }>).map((row) => row.strong).filter(Boolean);
  } finally {
    db.close();
  }
}

/** 复制工作目录（不要对话记录、工具配置这些点开头的），交给 use，完了删掉。 */
export async function withCopy<T>(workdir: string, use: (copy: string) => Promise<T>): Promise<T> {
  const copy = await mkdtemp(path.join(tmpdir(), 'bs-site-'));
  try {
    await cp(workdir, copy, { recursive: true, filter: (source) => source === workdir || !path.basename(source).startsWith('.') });
    return await use(copy);
  } finally {
    await rm(copy, { recursive: true, force: true });
  }
}

export async function loadChapter(db: BibleDb, store: WorkFileStore, item: PublishChapter, config: PublishConfig): Promise<SiteChapter> {
  const range = parseScriptureRange(`${item.bookName} ${item.chapter}`);
  const content = await readChapterContent(store, item.bookName, item.chapter);
  const first = new Map(content.entities.map((clause) => [clause.id, clause.firstWordId]));
  const headings = content.outline.headings.filter((heading) => chapterFromBcv(bcvOfTokenId(heading.start)) === item.chapter);
  const titles = new Map([...headingClauses(content.entities, headings)].map(([clauseId, heading]) => [first.get(clauseId)!, heading.title]));
  const published = (ot: string) => {
    try {
      const quoted = parseScriptureRange(ot);
      const [from, to] = [chapterFromBcv(quoted.startBcv), chapterFromBcv(quoted.endBcv)];
      return Array.from({ length: to - from + 1 }, (_, i) => from + i).every((chapter) => config.chapters.some((other) => other.bookId === quoted.bookId && other.chapter === chapter));
    } catch {
      return false;
    }
  };
  const { data, withheld } = toPublicDiagram(await loadDiagram(db, store, range), { titles, approvedNotes: new Set(Object.keys(config.approvedNotes)), quoteAllowed: published });
  return {
    slug: bookSlug(item.bookId), bookId: item.bookId, bookName: item.bookName, chapter: item.chapter, data, hash: contentHash(data),
    review: reviewState(item.reviewed, chapterFingerprint(content, item.bookId, item.chapter)),
    pending: pendingClauses(content.entities), withheld, untranslated: untranslatedVerses(data),
  };
}

export async function loadBooks(workdir: string, dbPath: string, config: PublishConfig): Promise<SiteBook[]> {
  const problems = databaseProblems(dbPath);
  if (problems.length > 0) throw new Error(problems.join('；'));
  return withCopy(workdir, async (copy) => {
    const db = new BibleDb(dbPath);
    const store = new WorkFileStore(copy);
    const books: SiteBook[] = [];
    for (const item of config.chapters) {
      let book = books.find((other) => other.bookId === item.bookId);
      if (!book) {
        const { units } = await store.readOutline(item.bookName);
        // 单元说明也是写给自己看的，点名词典、译本的不带
        book = { slug: bookSlug(item.bookId), bookId: item.bookId, bookName: item.bookName, chapters: [], units: units.map((unit) => ({ ...unit, summary: sensitiveNote(unit.summary) ? '' : unit.summary })) };
        books.push(book);
      }
      book.chapters.push(await loadChapter(db, store, item, config));
    }
    return books;
  });
}
