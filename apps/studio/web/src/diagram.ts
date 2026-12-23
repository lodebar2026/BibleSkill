/**
 * 结构图：取结构图数据，直接挂在中间区的 #diagram 里（与 pnpm view 生成的静态图同一份脚本、样式，@bs/diagram/client），
 * 这里给它加上选择、右键菜单、点选目标。数据变了就在原地重新挂图，保留滚动位置。
 * 原文与译文也在这张图里（对照阅读模式只显示它们，view-mode.ts）：点一个词选中它所在的子句，点一节选中这节的第一个子句。
 * 「对话」页的引用跟着换：点原文词引用这个词，点别处选中子句引用这个子句（quote.ts）。
 */
import type { DiagramData } from '@bs/core';
import { mountDiagram } from '@bs/diagram/client';
import { api } from './api.js';
import { $, toast } from './dom.js';
import { openMenu } from './menu.js';
import { openPoemMenu, type PoemTarget } from './poem-menu.js';
import { showReview } from './panels/review.js';
import { quoteClause, quoteWords } from './quote.js';
import { adoptDiagramOptions, clearDiagramOptions } from './settings.js';
import { state } from './state.js';
import { setMode } from './view-mode.js';

const host = () => $('#diagram');

/** 点选的结果；在诗行视图里点的还带上诗行与整个成分块的词。 */
export type Picked = { clauseId: string; wordId?: string; colonId?: string; chipWords?: string[] };
type Pick = { kind: 'clause' | 'word'; resolve: (value: Picked | null) => void };
let picking: Pick | null = null;
let unmount: (() => void) | null = null;
/** 每次载图加一；回来的数据不是最新一次请求的就丢掉。 */
let loading = 0;

function boxOf(target: EventTarget | null): HTMLElement | null {
  return (target as Element | null)?.closest?.('[data-box]') as HTMLElement | null;
}

/** 诗行视图里的位置：哪一行、哪个成分块（成分块记着所属子句）。 */
function poemOf(target: EventTarget | null): (PoemTarget & { clauseId?: string }) | null {
  const el = target as Element | null;
  const colon = el?.closest?.('.poem [data-colon]') as HTMLElement | null;
  if (!colon) return null;
  const chip = el!.closest('.chip[data-clause]') as HTMLElement | null;
  return {
    colonId: colon.dataset.colon!,
    wordId: wordOf(target)?.dataset.id,
    ...(chip ? { clauseId: chip.dataset.clause!, chipWords: [...chip.querySelectorAll<HTMLElement>('.w[data-id]')].map((w) => w.dataset.id!) } : {}),
  };
}

function wordOf(target: EventTarget | null): HTMLElement | null {
  const el = (target as Element | null)?.closest?.('[data-id]') as HTMLElement | null;
  return el && el.closest('#canvas') ? el : null;
}

/**
 * 对照阅读里点到的子句（选中后「对照」页签等跟着换到这一节）：
 * 原文词、有词级对照的译文（.zw 译的原文词）取词所在的最内层子句；
 * 译文的其他地方取所在这一节的第一个子句——逐节对照看所在的 .vrow，左右两栏的译文看前面最近的节号。
 */
function clauseInText(target: EventTarget | null): string | null {
  const el = target as Element | null;
  if (!el?.closest?.('#textCard')) return null;
  const aligned = el.closest<HTMLElement>('.zw');
  const wordId = el.closest<HTMLElement>('.tok[data-id]')?.dataset.id ?? (aligned?.dataset.w ?? aligned?.dataset.g)?.split(' ')[0];
  if (wordId) {
    const inner = state.clauses().filter((clause) => clause.firstWordId <= wordId && wordId <= clause.lastWordId)
      .sort((a, b) => (a.firstWordId < b.firstWordId ? 1 : -1))[0];
    if (inner) return inner.id;
  }
  const bcv = el.closest<HTMLElement>('.vrow[data-bcv]')?.dataset.bcv ?? verseBefore(el);
  return bcv ? state.clauses().find((clause) => clause.id.startsWith(bcv))?.id ?? null : null;
}

/** 左右两栏的译文：点到的地方前面最近的节号（段落、引诗行切开的后半节前面没有节号，往前找到那一节）。 */
function verseBefore(el: Element): string | undefined {
  const column = el.closest('#trans');
  if (!column) return undefined;
  const numbers = [...column.querySelectorAll<HTMLElement>('.vn[data-bcv]')];
  return numbers.filter((vn) => vn.contains(el) || (vn.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)).at(-1)?.dataset.bcv;
}

function clear(): void {
  unmount?.();
  unmount = null;
  host().replaceChildren();
  clearDiagramOptions();
}

/** 取数据并挂图；keepScroll 时恢复原来的滚动位置。 */
async function load(range: string, keepScroll: boolean): Promise<void> {
  const ticket = ++loading;
  const el = host();
  const saved = keepScroll ? { y: el.scrollTop, x: el.querySelector('.scroller')?.scrollLeft ?? 0 } : null;
  let payload: { data: DiagramData; subtitle: string };
  try {
    payload = await api(`/api/diagram?range=${encodeURIComponent(range)}`);
  } catch (error) {
    if (ticket === loading) toast((error as Error).message, 'error');
    return;
  }
  if (ticket !== loading) return;
  clear();
  if (payload.data.clauses.length === 0) {
    el.innerHTML = '<p class="diagram-note"></p>';
    el.firstElementChild!.textContent = `${payload.data.title} 还没有子句分析：点上方「译读」开始。`;
    return;
  }
  unmount = mountDiagram(el, payload.data, { subtitle: payload.subtitle });
  adoptDiagramOptions(el);
  dispatchEvent(new CustomEvent('bs:diagram-mounted'));
  highlight();
  if (saved) {
    el.scrollTop = saved.y;
    const scroller = el.querySelector('.scroller');
    if (scroller) scroller.scrollLeft = saved.x;
  } else {
    el.scrollTop = 0;
  }
}

export function highlight(scroll = false): void {
  const el = host();
  el.querySelectorAll('.bs-sel').forEach((item) => item.classList.remove('bs-sel'));
  if (!state.selected) return;
  const clause = state.clause(state.selected);
  if (clause) {
    const ids = new Set(state.words(clause).map((word) => word.id));
    el.querySelectorAll<HTMLElement>('#textCard .tok[data-id]').forEach((tok) => { if (ids.has(tok.dataset.id!)) tok.classList.add('bs-sel'); });
  }
  const box = el.querySelector(`[data-box="${state.selected}"]`);
  box?.classList.add('bs-sel');
  if (scroll && box) scrollToView(box);
}

/** 不在可见范围里才滚。 */
function scrollToView(target: Element): void {
  const rect = target.getBoundingClientRect();
  const view = host().getBoundingClientRect();
  if (rect.top < view.top || rect.bottom > view.bottom) target.scrollIntoView({ block: 'center' });
}

/** 滚到选中的子句：结构图里是它的框，对照阅读里是它在原文里的第一个词（另一种模式、排版的藏着，没有大小）。 */
function revealSelected(): void {
  const target = [...host().querySelectorAll('.bs-sel')].find((item) => item.getClientRects().length > 0);
  if (target) scrollToView(target);
}

export function showRange(range: string | null): void {
  $('#empty').hidden = Boolean(range);
  host().hidden = !range;
  if (range) {
    void load(range, false);
  } else {
    loading++;
    clear();
  }
}

/** 数据变了：在原地重新挂图，保留滚动位置。 */
export function reloadDiagram(): void {
  if (state.range) void load(state.range, true);
}

function finishPick(value: Picked | null): void {
  if (!picking) return;
  const { resolve } = picking;
  picking = null;
  host().classList.remove('bs-pick-clause', 'bs-pick-word');
  $('#pickBar').hidden = true;
  resolve(value);
}

/** 在图上点一个子句框（或一个词）；Esc、取消时为 null。 */
export function pick(kind: 'clause' | 'word', prompt: string): Promise<Picked | null> {
  finishPick(null);
  setMode('diagram');
  $('#pickText').textContent = prompt;
  $('#pickBar').hidden = false;
  host().classList.add(`bs-pick-${kind}`);
  return new Promise((resolve) => { picking = { kind, resolve }; });
}

export function setupDiagram(): void {
  const el = host();
  el.addEventListener('click', (event) => {
    const box = boxOf(event.target);
    if (picking) {
      event.preventDefault();
      event.stopPropagation();
      const word = wordOf(event.target);
      if (picking.kind === 'word' && !word) return;
      const poem = poemOf(event.target);
      if (poem?.clauseId) {
        finishPick({ ...poem, clauseId: poem.clauseId });
        return;
      }
      if (!box) return;
      finishPick({ clauseId: box.dataset.box!, wordId: word?.dataset.id });
      return;
    }
    // 点到原文词：记为「词典」页要查的词（不切页签），选子句照旧
    const word = (event.target as Element | null)?.closest?.<HTMLElement>('#canvas [data-id], #textCard .tok[data-id]');
    // 点到有词级对照的中文：查它译的原文词（几个词合译时查第一个；语法带出的字查带出它的词）
    const aligned = word ? null : (event.target as Element | null)?.closest?.<HTMLElement>('#canvas .zw, #textCard .zw');
    const dictId = word?.dataset.id ?? (aligned?.dataset.w ?? aligned?.dataset.g)?.split(' ')[0];
    if (dictId && !getSelection()?.toString()) state.setDictWord(dictId);
    // 选中子句，「对话」页的引用跟着换（不切页签）：点到原文词引用这个词，否则引用这个子句。
    // 先选子句再定引用——选子句会把引用换成子句（quote.ts 听 select）
    const quoteWord = word && !getSelection()?.toString() ? word.dataset.id! : null;
    const choose = (clauseId: string) => {
      state.select(clauseId);
      if (!quoteWord || !quoteWords([quoteWord])) quoteClause();
    };
    const poem = poemOf(event.target);
    if (poem?.clauseId) {
      choose(poem.clauseId);
      return;
    }
    const inText = clauseInText(event.target);
    if (inText) {
      choose(inText);
      return;
    }
    // 框头「待复核」：打开复核页显示原因（确认要在复核页另点）
    if (box && (event.target as Element).closest('.st.needs-review')) {
      showReview(box.dataset.box!);
      return;
    }
    if (box && !(event.target as Element).closest('button')) {
      choose(box.dataset.box!);
    }
  }, true);
  el.addEventListener('contextmenu', (event) => {
    const poem = poemOf(event.target);
    if (poem && !picking) {
      event.preventDefault();
      if (poem.clauseId) state.select(poem.clauseId);
      openPoemMenu({ x: event.clientX, y: event.clientY }, poem);
      return;
    }
    const box = boxOf(event.target);
    if (!box || picking) return;
    event.preventDefault();
    state.select(box.dataset.box!);
    openMenu({ x: event.clientX, y: event.clientY }, box.dataset.box!, wordOf(event.target)?.dataset.id);
  });
  $('#pickCancel').addEventListener('click', () => finishPick(null));
  addEventListener('keydown', (event) => { if (event.key === 'Escape') finishPick(null); });
  addEventListener('bs:diagram-reload', reloadDiagram);
  state.on('select', () => highlight(true));
  state.on('reveal', revealSelected);
}
