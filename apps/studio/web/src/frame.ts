/**
 * 结构图：iframe 里放与 pnpm view 一样的页面（同源），这里给它挂上选择、右键菜单、点选目标。
 * 刷新时保留滚动位置。
 */
import { withToken } from './api.js';
import { $ } from './dom.js';
import { openMenu } from './menu.js';
import { showReview } from './panels/review.js';
import { state } from './state.js';
import { setSideCollapsed } from './tabs.js';

const frame = () => $<HTMLIFrameElement>('#diagram');
const doc = () => frame().contentDocument;

const INJECTED = `
body > header { display: none; }
.box.bs-sel { outline: 2px solid #2f6fde; outline-offset: 3px; }
body.bs-pick-clause .box:hover { outline: 2px dashed #e08a00; outline-offset: 3px; cursor: crosshair; }
body.bs-pick-word #canvas [data-id]:hover { background: #ffd98a; cursor: crosshair; }
.st.needs-review { cursor: pointer; }
`;

type Pick = { kind: 'clause' | 'word'; resolve: (value: { clauseId: string; wordId?: string } | null) => void };
let picking: Pick | null = null;
let saved: { y: number; x: number } | null = null;

function boxOf(target: EventTarget | null): HTMLElement | null {
  return (target as Element | null)?.closest?.('[data-box]') as HTMLElement | null;
}

function wordOf(target: EventTarget | null): HTMLElement | null {
  const el = (target as Element | null)?.closest?.('[data-id]') as HTMLElement | null;
  return el && el.closest('#canvas') ? el : null;
}

/** iframe 里的坐标 → 外层页面坐标。 */
function outer(event: MouseEvent): { x: number; y: number } {
  const rect = frame().getBoundingClientRect();
  return { x: rect.left + event.clientX, y: rect.top + event.clientY };
}

function attach(): void {
  const d = doc();
  if (!d?.body) return;
  const style = d.createElement('style');
  style.textContent = INJECTED;
  d.head.append(style);
  d.addEventListener('click', (event) => {
    const box = boxOf(event.target);
    if (picking) {
      event.preventDefault();
      event.stopPropagation();
      const word = wordOf(event.target);
      if (picking.kind === 'word' && !word) return;
      if (!box) return;
      finishPick({ clauseId: box.dataset.box!, wordId: word?.dataset.id });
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
  d.addEventListener('contextmenu', (event) => {
    const box = boxOf(event.target);
    if (!box || picking) return;
    event.preventDefault();
    state.select(box.dataset.box!);
    openMenu(outer(event), box.dataset.box!, wordOf(event.target)?.dataset.id);
  });
  d.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') finishPick(null);
    // 焦点在结构图里时，⌘\ 也能收起 / 展开右侧面板
    if (event.key === '\\' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      setSideCollapsed(!document.body.classList.contains('side-collapsed'));
    }
  });
  highlight();
  if (saved) {
    const scroller = d.querySelector('.scroller');
    frame().contentWindow!.scrollTo(0, saved.y);
    if (scroller) scroller.scrollLeft = saved.x;
    saved = null;
  }
}

export function highlight(scroll = false): void {
  const d = doc();
  if (!d?.body) return;
  d.querySelectorAll('.bs-sel').forEach((el) => el.classList.remove('bs-sel'));
  if (!state.selected) return;
  const box = d.querySelector(`[data-box="${state.selected}"]`);
  box?.classList.add('bs-sel');
  if (scroll && box) {
    const rect = box.getBoundingClientRect();
    if (rect.top < 0 || rect.bottom > frame().clientHeight) box.scrollIntoView({ block: 'center' });
  }
}

export function showRange(range: string | null): void {
  $('#empty').hidden = Boolean(range);
  frame().hidden = !range;
  if (range) {
    saved = null;
    frame().src = withToken(`/diagram?range=${encodeURIComponent(range)}`);
  }
}

/** 数据变了：重新载入图，保留滚动位置。 */
export function reloadDiagram(): void {
  const win = frame().contentWindow;
  if (!state.range || !win) return;
  saved = { y: win.scrollY, x: doc()?.querySelector('.scroller')?.scrollLeft ?? 0 };
  frame().src = withToken(`/diagram?range=${encodeURIComponent(state.range)}&_=${Date.now()}`);
}

function finishPick(value: { clauseId: string; wordId?: string } | null): void {
  if (!picking) return;
  const { resolve } = picking;
  picking = null;
  doc()?.body.classList.remove('bs-pick-clause', 'bs-pick-word');
  $('#pickBar').hidden = true;
  resolve(value);
}

/** 在图上点一个子句框（或一个词）；Esc、取消时为 null。 */
export function pick(kind: 'clause' | 'word', prompt: string): Promise<{ clauseId: string; wordId?: string } | null> {
  finishPick(null);
  $('#pickText').textContent = prompt;
  $('#pickBar').hidden = false;
  doc()?.body.classList.add(`bs-pick-${kind}`);
  return new Promise((resolve) => { picking = { kind, resolve }; });
}

export function setupFrame(): void {
  frame().addEventListener('load', attach);
  $('#pickCancel').addEventListener('click', () => finishPick(null));
  addEventListener('keydown', (event) => { if (event.key === 'Escape') finishPick(null); });
  addEventListener('bs:diagram-reload', reloadDiagram);
  state.on('select', () => highlight(true));
}
