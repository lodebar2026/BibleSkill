/**
 * 右侧面板可收起，让结构图占满：顶栏右端的图标按钮（左右两栏的图示，右栏涂满 = 面板展开，空着 = 收起），或快捷键 ⌘\。
 * 收起状态记在界面偏好（prefs.ts）；要显示右侧某一页时自动展开（showTab）。
 * 面板左缘的分隔线可拖动改宽度，记成占整个工作区的比例（窗口缩放时占比不变，20%–70%，不窄于 280px），双击恢复默认 420px。
 */
import { $ } from './dom.js';
import { getPref, setPref } from './prefs.js';

export type Pane = 'side';

const PANES: Record<Pane, { cls: string; key: string; button: string; name: string; shortcut: string }> = {
  side: { cls: 'side-collapsed', key: 'bs-side-collapsed', button: '#sideToggle', name: '右侧面板', shortcut: '⌘\\' },
};

export const isCollapsed = (pane: Pane) => document.body.classList.contains(PANES[pane].cls);

export function setCollapsed(pane: Pane, collapsed: boolean): void {
  const meta = PANES[pane];
  document.body.classList.toggle(meta.cls, collapsed);
  const button = $(meta.button);
  button.title = `${collapsed ? '展开' : '收起'}${meta.name}（${meta.shortcut}）`;
  button.setAttribute('aria-pressed', String(!collapsed));
  setPref(meta.key, collapsed ? '1' : '');
}

export const toggle = (pane: Pane) => setCollapsed(pane, !isCollapsed(pane));

/** ⌘\ 的处理。返回是否处理了。 */
function handlePaneKey(event: KeyboardEvent): boolean {
  if (!(event.metaKey || event.ctrlKey) || event.shiftKey || (event.key !== '\\' && event.code !== 'Backslash')) {
    return false;
  }
  event.preventDefault();
  toggle('side');
  return true;
}

const SIDE_RATIO_KEY = 'bs-side-ratio';
const SIDE_MIN_RATIO = 0.2;
const SIDE_MAX_RATIO = 0.7;

function setSideRatio(ratio: number | null): void {
  const layout = $('#layout');
  if (ratio === null) layout.style.removeProperty('--side');
  else layout.style.setProperty('--side', `max(280px, ${(ratio * 100).toFixed(2)}%)`);
}

function bindSideSplit(split: HTMLElement): void {
  split.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    split.setPointerCapture(event.pointerId);
    split.classList.add('dragging');
    document.body.classList.add('side-resizing');
    const layout = $('#layout').getBoundingClientRect();
    let ratio = 0;
    const move = (e: PointerEvent) => {
      ratio = Math.min(SIDE_MAX_RATIO, Math.max(SIDE_MIN_RATIO, (layout.right - e.clientX) / layout.width));
      setSideRatio(ratio);
    };
    const up = () => {
      split.classList.remove('dragging');
      document.body.classList.remove('side-resizing');
      split.removeEventListener('pointermove', move);
      split.removeEventListener('pointerup', up);
      if (ratio) setPref(SIDE_RATIO_KEY, ratio.toFixed(4));
    };
    split.addEventListener('pointermove', move);
    split.addEventListener('pointerup', up);
  });
  split.addEventListener('dblclick', () => {
    setSideRatio(null);
    setPref(SIDE_RATIO_KEY, '');
  });
}

export function setupPanes(): void {
  const saved = Number(getPref(SIDE_RATIO_KEY));
  setSideRatio(saved > 0 ? saved : null);
  bindSideSplit($('#side .side-split'));
  for (const pane of Object.keys(PANES) as Pane[]) {
    setCollapsed(pane, getPref(PANES[pane].key) === '1');
    $(PANES[pane].button).addEventListener('click', () => toggle(pane));
  }
  addEventListener('keydown', handlePaneKey);
}
