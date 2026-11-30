/**
 * 左栏：工作目录里已有数据的书卷与章（状态：已分析 / 已翻译 / 待复核），点一章打开；「未做的章」直接带入译读。
 */
import { api } from './api.js';
import { $, $$, esc, time } from './dom.js';
import { openJobDialog } from './jobs.js';

type ChapterStatus = { chapter: number; analyzed: number; translated: number; needsReview: number; ambiguous: number; mtime: string };
type BookStatus = { bookId: number; bookName: string; isOT: boolean; chapters: ChapterStatus[] };
type Book = { bookId: number; bookName: string; isOT: boolean };

const nav = () => $('#library');
const OPEN_KEY = 'bs-library-open';
let books: BookStatus[] = [];
let current: string | null = null;
let onOpen: (range: string) => void = () => {};

function chapterHtml(book: BookStatus, chapter: ChapterStatus): string {
  const range = `${book.bookName} ${chapter.chapter}`;
  const status = chapter.translated > 0 ? (chapter.translated < chapter.analyzed ? '部分已译' : '已译') : '已分析';
  return `<li><button type="button" data-range="${esc(range)}" class="${range === current ? 'cur' : ''}" title="${esc(`分析 ${chapter.analyzed} 节 · 译文 ${chapter.translated} 节 · ${time(chapter.mtime)}`)}">
    <span>${chapter.chapter}</span><span class="st ${chapter.translated > 0 ? 'done' : 'half'}">${status}</span>
    ${chapter.needsReview > 0 ? `<span class="badge" title="待复核">${chapter.needsReview}</span>` : ''}</button></li>`;
}

function render(): void {
  const open = new Set(JSON.parse(localStorage.getItem(OPEN_KEY) ?? '[]') as string[]);
  const currentBook = current?.split(' ')[0];
  nav().innerHTML = `${books.length === 0 ? '<p class="muted small">这个工作目录里还没有分析过的章。点上方「译读」开始。</p>' : ''}
    ${books.map((book) => `<details data-book="${esc(book.bookName)}"${open.has(book.bookName) || book.bookName === currentBook ? ' open' : ''}>
      <summary>${esc(book.bookName)} <span class="muted small">${book.chapters.length} 章</span></summary>
      <ul>${book.chapters.map((chapter) => chapterHtml(book, chapter)).join('')}</ul>
      <button type="button" class="link small" data-todo="${esc(book.bookName)}">未做的章…</button>
    </details>`).join('')}
    <button type="button" class="link small" data-other>其他书卷…</button>
    <div id="todo"></div>`;
  for (const button of $$<HTMLButtonElement>('[data-range]', nav())) {
    button.addEventListener('click', () => onOpen(button.dataset.range!));
  }
  for (const details of $$<HTMLDetailsElement>('details[data-book]', nav())) {
    details.addEventListener('toggle', () => {
      const set = new Set(JSON.parse(localStorage.getItem(OPEN_KEY) ?? '[]') as string[]);
      if (details.open) set.add(details.dataset.book!); else set.delete(details.dataset.book!);
      localStorage.setItem(OPEN_KEY, JSON.stringify([...set]));
    });
  }
  for (const button of $$<HTMLButtonElement>('[data-todo]', nav())) {
    button.addEventListener('click', () => void showTodo(button.dataset.todo!));
  }
  $('[data-other]', nav()).addEventListener('click', () => void showBooks());
}

/** 某卷还没有数据的章，点一下打开译读对话框。 */
async function showTodo(bookName: string): Promise<void> {
  const chapters = await api<number[]>(`/api/book-chapters?book=${encodeURIComponent(bookName)}`);
  const done = new Set(books.find((book) => book.bookName === bookName)?.chapters.map((chapter) => chapter.chapter) ?? []);
  const todo = chapters.filter((chapter) => !done.has(chapter));
  $('#todo').innerHTML = `<h4>${esc(bookName)} 未做的章</h4>${todo.length === 0 ? '<p class="muted small">都做过了。</p>'
    : `<div class="chips">${todo.map((chapter) => `<button type="button" data-job="${esc(`${bookName} ${chapter}`)}">${chapter}</button>`).join('')}</div>`}`;
  for (const button of $$<HTMLButtonElement>('[data-job]', $('#todo'))) {
    button.addEventListener('click', () => openJobDialog(button.dataset.job!));
  }
}

async function showBooks(): Promise<void> {
  const all = await api<Book[]>('/api/books');
  $('#todo').innerHTML = `<h4>书卷</h4><div class="chips">${all.map((book) => `<button type="button" data-book-todo="${esc(book.bookName)}">${esc(book.bookName)}</button>`).join('')}</div>`;
  for (const button of $$<HTMLButtonElement>('[data-book-todo]', $('#todo'))) {
    button.addEventListener('click', () => void showTodo(button.dataset.bookTodo!));
  }
}

export async function loadLibrary(): Promise<void> {
  books = await api<BookStatus[]>('/api/library').catch(() => []);
  render();
}

export function markCurrent(range: string | null): void {
  current = range;
  for (const button of $$<HTMLButtonElement>('[data-range]', nav())) {
    button.classList.toggle('cur', button.dataset.range === range);
  }
}

export function setupLibrary(open: (range: string) => void): void {
  onOpen = open;
}
