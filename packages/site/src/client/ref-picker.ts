/**
 * 选书卷与章，与 app 的顶栏书卷菜单相同：左边旧约、新约简称网格，右边所选书卷的章号网格，按审校状态着色。
 * 没公开的章是灰的，不能点；没有脚本时按钮就是普通链接，去书卷页选。
 */
import type { CatalogBook } from '../catalog.js';
import { setupPopover } from './popover.js';

declare global {
  interface Window {
    BS_BOOKS?: CatalogBook[];
  }
}

const esc = (value: string) => value.replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]!);

export function setupRefPicker(): void {
  const books = window.BS_BOOKS;
  const pop = document.querySelector<HTMLElement>('#refPop');
  const button = document.querySelector<HTMLElement>('#refBtn');
  if (!books || books.length === 0 || !pop || !button) return;
  const { root = './', book: slug, chapter } = document.body.dataset;
  const current = books.find((book) => book.slug === slug);
  // 没在看哪一卷时，先停在第一卷有公开内容的
  const start = current ?? books.find((book) => Object.keys(book.open).length > 0) ?? books[0];
  let selected = start;

  const grid = (list: CatalogBook[], label: string) => (list.length === 0 ? '' : `<div class="rpp-section"><div class="rpp-sec-title">${label}</div><div class="rpp-books">${list.map((book) =>
    `<button type="button" data-pick="${book.slug}" title="${esc(book.name)}" class="rpp-book${book === selected ? ' active' : ''}${book === current ? ' cur' : ''}${Object.keys(book.open).length > 0 ? ' has' : ''}">${esc(book.abbr)}</button>`).join('')}</div></div>`);
  const cell = (number: number) => {
    const open = selected.open[number];
    if (!open) return `<button type="button" class="rpp-ch todo" title="尚未公开" disabled>${number}</button>`;
    const here = selected === current && String(number) === chapter;
    return `<a class="rpp-ch ${open.state}${here ? ' cur' : ''}" href="${root}${selected.slug}/${number}/" title="${esc(open.label)}"${here ? ' aria-current="page"' : ''}>${number}</a>`;
  };
  const render = () => {
    const scrolled = pop.querySelector('.rpp-books-pane')?.scrollTop ?? 0;
    pop.innerHTML = `<div class="rpp-cols">
      <div class="rpp-books-pane">${grid(books.filter((book) => book.ot), '旧约')}${grid(books.filter((book) => !book.ot), '新约')}</div>
      <div class="rpp-chapters">
        <div class="rpp-ch-title">${esc(selected.name)}</div>
        <div class="rpp-ch-grid">${Array.from({ length: selected.chapters }, (_, i) => cell(i + 1)).join('')}</div>
        <div class="rpp-legend"><span><i class="done"></i>已审校</span><span><i class="half"></i>未审校</span><span><i class="todo"></i>尚未公开</span></div>
      </div></div>`;
    pop.querySelector('.rpp-books-pane')!.scrollTop = scrolled;
  };
  pop.addEventListener('click', (event) => {
    const picked = (event.target as Element).closest<HTMLElement>('[data-pick]');
    if (!picked) return;
    selected = books.find((book) => book.slug === picked.dataset.pick)!;
    render();
    pop.querySelector<HTMLElement>(`[data-pick="${selected.slug}"]`)?.focus();
  });
  button.setAttribute('role', 'button');
  setupPopover(button, pop, () => {
    selected = start;
    render();
  });
}
