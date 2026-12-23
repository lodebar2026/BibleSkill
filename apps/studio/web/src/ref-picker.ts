/**
 * 顶栏书卷菜单：按钮显示当前「书名 章」，旁边上一章 / 下一章；
 * 点开弹出层，左边旧约 / 新约简称网格，右边所选书卷的章号网格，按工作目录里的数据着色
 * （已译 / 已分析 / 未做，待复核数作角标）。点哪一章都直接打开，没分析过的章在结构图处提示先译读。
 */
import { api } from './api.js';
import { $, $$, chapterOfBcv, esc, time } from './dom.js';
import { state } from './state.js';

type ChapterStatus = { chapter: number; analyzed: number; translated: number; needsReview: number; ambiguous: number; mtime: string };
type BookStatus = { bookName: string; chapters: ChapterStatus[] };
type Book = { bookId: number; bookName: string; abbr: string; isOT: boolean; chapters: number; status: Map<number, ChapterStatus> };

let books: Book[] = [];
let selected: string | null = null;
let onOpen: (range: string) => void = () => {};

const root = () => $('#refPicker');
const pop = () => $('#refPop');

function current(): { book: Book | undefined; chapter: number | null } {
  const data = state.data;
  return data ? { book: books.find((book) => book.bookName === data.bookName), chapter: chapterOfBcv(data.startBcv) } : { book: undefined, chapter: null };
}

function chapterClass(status: ChapterStatus | undefined): string {
  if (!status) return 'todo';
  return status.translated > 0 && status.translated >= status.analyzed ? 'done' : 'half';
}

function chapterTitle(status: ChapterStatus | undefined): string {
  return status ? `分析 ${status.analyzed} 节 · 译文 ${status.translated} 节 · ${time(status.mtime)}${status.needsReview ? ` · 待复核 ${status.needsReview}` : ''}` : '未做';
}

function bookGrid(list: Book[], label: string, cur: Book | undefined): string {
  return `<div class="rpp-section"><div class="rpp-sec-title">${label}</div><div class="rpp-books">${list.map((book) => `<button type="button" data-book="${esc(book.bookName)}" title="${esc(book.bookName)}"
    class="rpp-book${book.bookName === selected ? ' active' : ''}${book === cur ? ' cur' : ''}${book.status.size > 0 ? ' has' : ''}">${esc(book.abbr)}</button>`).join('')}</div></div>`;
}

function renderPop(): void {
  const { book: cur, chapter } = current();
  const book = books.find((item) => item.bookName === selected) ?? cur ?? books[0];
  const listed = books.filter((item) => item.chapters > 0);
  pop().innerHTML = `<div class="rpp-cols">
    <div class="rpp-books-pane">${bookGrid(listed.filter((item) => item.isOT), '旧约', cur)}${bookGrid(listed.filter((item) => !item.isOT), '新约', cur)}</div>
    <div class="rpp-chapters">
      <div class="rpp-ch-title">${esc(book?.bookName ?? '')}</div>
      <div class="rpp-ch-grid">${Array.from({ length: book?.chapters ?? 0 }, (_, i) => i + 1).map((n) => {
        const status = book!.status.get(n);
        return `<button type="button" data-chapter="${n}" title="${esc(chapterTitle(status))}" class="rpp-ch ${chapterClass(status)}${book === cur && n === chapter ? ' cur' : ''}">${n}${status?.needsReview ? `<i class="rpp-badge">${status.needsReview}</i>` : ''}</button>`;
      }).join('')}</div>
      <div class="rpp-legend"><span><i class="done"></i>已译</span><span><i class="half"></i>已分析</span><span><i class="todo"></i>未做</span></div>
    </div></div>`;
  for (const button of $$<HTMLButtonElement>('[data-book]', pop())) {
    button.addEventListener('click', () => { selected = button.dataset.book!; renderPop(); });
  }
  for (const button of $$<HTMLButtonElement>('[data-chapter]', pop())) {
    button.addEventListener('click', () => { close(); onOpen(`${book!.bookName} ${button.dataset.chapter}`); });
  }
}

/** 按钮文字与上一章 / 下一章（限本卷内）。 */
function renderBar(): void {
  const { book, chapter } = current();
  $('#refBook').textContent = book ? book.bookName : '选择书卷';
  // 不是整章（译读一小段后打开的 徒 13:38-41）时写出范围本身
  const span = state.range?.replace(/^\S+\s+/, '') ?? '';
  $('#refChapter').textContent = book && chapter ? (/[:\-–]/.test(span) ? span : String(chapter)) : '';
  const nav = (id: string, target: number | null, label: string) => {
    const button = $<HTMLButtonElement>(id);
    const ok = Boolean(book && target && target >= 1 && target <= book.chapters);
    button.disabled = !ok;
    button.title = ok ? `${label} · ${book!.bookName} ${target}` : label === '上一章' ? '已是第一章' : '已是最后一章';
    button.dataset.range = ok ? `${book!.bookName} ${target}` : '';
  };
  nav('#refPrev', chapter ? chapter - 1 : null, '上一章');
  nav('#refNext', chapter ? chapter + 1 : null, '下一章');
}

function open(): void {
  selected = current().book?.bookName ?? null;
  renderPop();
  pop().hidden = false;
  $('#refBtn').setAttribute('aria-expanded', 'true');
}

function close(): void {
  pop().hidden = true;
  $('#refBtn').setAttribute('aria-expanded', 'false');
}

/** 取书卷（换工作目录后重取）与工作目录里各章的状态。 */
export async function loadBooks(): Promise<void> {
  const [all, library] = await Promise.all([
    books.length > 0 ? Promise.resolve(books) : api<Book[]>('/api/books'),
    api<BookStatus[]>('/api/library').catch(() => []),
  ]);
  const status = new Map(library.map((book) => [book.bookName, new Map(book.chapters.map((chapter) => [chapter.chapter, chapter]))]));
  books = all.map((book) => ({ ...book, status: status.get(book.bookName) ?? new Map() }));
  renderBar();
  if (!pop().hidden) renderPop();
}

/** 换了工作目录：书卷数据重取。 */
export function resetBooks(): void {
  books = [];
}

/** 当前范围变了。 */
export function markCurrent(): void {
  renderBar();
  if (!pop().hidden) renderPop();
}

export function setupRefPicker(openRange: (range: string) => void): void {
  onOpen = openRange;
  $('#refBtn').addEventListener('click', () => (pop().hidden ? open() : close()));
  for (const id of ['#refPrev', '#refNext']) {
    const button = $<HTMLButtonElement>(id);
    button.addEventListener('click', () => { if (button.dataset.range) onOpen(button.dataset.range); });
  }
  document.addEventListener('mousedown', (event) => {
    if (!pop().hidden && (!root().contains(event.target as Node) || $('#versionPick').contains(event.target as Node))) close();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !pop().hidden) { event.stopPropagation(); close(); }
  }, true);
}
