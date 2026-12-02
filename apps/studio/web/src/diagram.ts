/**
 * 结构图：取结构图数据，直接挂在中间区的 #diagram 里（与 pnpm view 生成的静态图同一份脚本、样式，@bs/diagram/client），
 * 这里给它加上选择、右键菜单、点选目标。数据变了就在原地重新挂图，保留滚动位置。
 */
import type { DiagramData } from '@bs/core';
import { mountDiagram } from '@bs/diagram/client';
import { api } from './api.js';
import { $, toast } from './dom.js';
import { openMenu } from './menu.js';
import { openPoemMenu, type PoemTarget } from './poem-menu.js';
import { showReview } from './panels/review.js';
import { state } from './state.js';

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

function clear(): void {
  unmount?.();
  unmount = null;
  host().replaceChildren();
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
  const box = el.querySelector(`[data-box="${state.selected}"]`);
  box?.classList.add('bs-sel');
  if (scroll && box) {
    const rect = box.getBoundingClientRect();
    const view = el.getBoundingClientRect();
    if (rect.top < view.top || rect.bottom > view.bottom) box.scrollIntoView({ block: 'center' });
  }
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
    const poem = poemOf(event.target);
    if (poem?.clauseId) {
      state.select(poem.clauseId);
      return;
    }
    // 框头「待复核」：打开复核页显示原因（确认要在复核页另点）
    if (box && (event.target as Element).closest('.st.needs-review')) {
      showReview(box.dataset.box!);
      return;
    }
    if (box && !(event.target as Element).closest('button')) {
      state.select(box.dataset.box!);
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
}
