/** 章级人工审核：标记、取消、列出状态，以及逐条批准点名词典等的译注。只由人在命令行用。 */
import { BibleDb, chapterFingerprint, parseChapter, pendingClauses, type PublishChapter, PublishFile, readChapterContent, reviewState, WorkFileStore } from '@bs/core';
import { loadChapter, withCopy } from './source.js';

const label = (item: { bookName: string; chapter: number }) => `${item.bookName} ${item.chapter}`;

async function find(workdir: string, input: string): Promise<PublishChapter> {
  const wanted = parseChapter(input);
  const found = (await new PublishFile(workdir).read()).chapters.find((item) => item.bookId === wanted.bookId && item.chapter === wanted.chapter);
  if (!found) throw new Error(`发布清单里没有 ${label(wanted)}：先在 publish.yaml 的 chapters 下加一行`);
  return found;
}

export async function markReviewed(workdir: string, input: string, today: string): Promise<string> {
  const item = await find(workdir, input);
  const content = await readChapterContent(new WorkFileStore(workdir), item.bookName, item.chapter);
  if (content.texts.length === 0) throw new Error(`${label(item)} 还没有译文`);
  await new PublishFile(workdir).setReviewed(item, { at: today, hash: chapterFingerprint(content, item.bookId, item.chapter) });
  const pending = pendingClauses(content.entities);
  return `${label(item)}：已标为人工审校（${today}）。${pending.length > 0 ? `\n还有 ${pending.length} 个待复核的子句，页面上照样标出：${pending.join('、')}` : ''}`;
}

export async function undoReviewed(workdir: string, input: string): Promise<string> {
  const item = await find(workdir, input);
  await new PublishFile(workdir).setReviewed(item, null);
  return `${label(item)}：已取消人工审校标记。`;
}

export async function listReviews(workdir: string): Promise<string> {
  const store = new WorkFileStore(workdir);
  const { chapters } = await new PublishFile(workdir).read();
  const lines = await Promise.all(chapters.map(async (item) => {
    const content = await readChapterContent(store, item.bookName, item.chapter);
    const pending = pendingClauses(content.entities).length;
    return `${label(item)}\t${reviewState(item.reviewed, chapterFingerprint(content, item.bookId, item.chapter)).label}${pending > 0 ? `\t待复核子句 ${pending}` : ''}`;
  }));
  return lines.join('\n') || '发布清单里还没有章。';
}

/** 列出这一章不公开的译注；approve 给出指纹（或 all）时批准。 */
export async function reviewNotes(workdir: string, dbPath: string, input: string, approve: string[]): Promise<string> {
  const file = new PublishFile(workdir);
  const item = await find(workdir, input);
  const config = await file.read();
  const { withheld } = await withCopy(workdir, (copy) => loadChapter(new BibleDb(dbPath), new WorkFileStore(copy), item, config));
  if (approve.length === 0) {
    return withheld.length === 0 ? `${label(item)}：没有要看的译注。`
      : `${withheld.map((note) => `${note.hash}  ［${note.reason}］ ${note.text}`).join('\n')}\n\n以上 ${withheld.length} 条不会公开。要公开的：review --notes ${label(item)} --approve <指纹>（可重复；all 为全部）`;
  }
  const chosen = approve.includes('all') ? withheld : approve.map((hash) => {
    const note = withheld.find((other) => other.hash === hash);
    if (!note) throw new Error(`${label(item)} 没有这条待批准的译注：${hash}`);
    return note;
  });
  await file.approveNotes(chosen);
  return `${label(item)}：批准 ${chosen.length} 条，重新 build 后公开。`;
}
