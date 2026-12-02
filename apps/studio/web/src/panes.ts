/**
 * 右侧面板可收起，让结构图占满：顶栏右端的按钮，或快捷键 ⌘\。
 * 收起状态记在界面偏好（prefs.ts）；要显示右侧某一页时自动展开（showTab）。
 */
import { $ } from './dom.js';
import { getPref, setPref } from './prefs.js';

export type Pane = 'side';

const PANES: Record<Pane, { cls: string; key: string; button: string; open: string; closed: string; name: string; shortcut: string }> = {
  side: { cls: 'side-collapsed', key: 'bs-side-collapsed', button: '#sideToggle', open: '面板 ▸', closed: '◂ 面板', name: '右侧面板', shortcut: '⌘\\' },
};

export const isCollapsed = (pane: Pane) => document.body.classList.contains(PANES[pane].cls);

export function setCollapsed(pane: Pane, collapsed: boolean): void {
  const meta = PANES[pane];
  document.body.classList.toggle(meta.cls, collapsed);
  const button = $(meta.button);
  button.textContent = collapsed ? meta.closed : meta.open;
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

export function setupPanes(): void {
  for (const pane of Object.keys(PANES) as Pane[]) {
    setCollapsed(pane, getPref(PANES[pane].key) === '1');
    $(PANES[pane].button).addEventListener('click', () => toggle(pane));
  }
  addEventListener('keydown', handlePaneKey);
}
