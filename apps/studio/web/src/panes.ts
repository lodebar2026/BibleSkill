/**
 * 左栏（书卷与章）、右侧面板可各自收起，让结构图占满：顶栏两端的按钮，或快捷键
 * ⌘\ 收起 / 展开右侧面板、⌘⇧\ 收起 / 展开左栏（焦点在结构图里也行，见 frame.ts）。
 * 收起状态记在 localStorage；要显示右侧某一页时自动展开（showTab）。
 */
import { $ } from './dom.js';

export type Pane = 'library' | 'side';

const PANES: Record<Pane, { cls: string; key: string; button: string; open: string; closed: string; name: string; shortcut: string }> = {
  library: { cls: 'lib-collapsed', key: 'bs-library-collapsed', button: '#libToggle', open: '◂ 书卷', closed: '书卷 ▸', name: '左栏', shortcut: '⌘⇧\\' },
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
  localStorage.setItem(meta.key, collapsed ? '1' : '');
}

export const toggle = (pane: Pane) => setCollapsed(pane, !isCollapsed(pane));

/** ⌘\ / ⌘⇧\ 的处理；结构图 iframe 里的按键也交给它。返回是否处理了。 */
export function handlePaneKey(event: KeyboardEvent): boolean {
  if (!(event.metaKey || event.ctrlKey) || (event.key !== '\\' && event.key !== '|' && event.code !== 'Backslash')) {
    return false;
  }
  event.preventDefault();
  toggle(event.shiftKey ? 'library' : 'side');
  return true;
}

export function setupPanes(): void {
  for (const pane of Object.keys(PANES) as Pane[]) {
    setCollapsed(pane, localStorage.getItem(PANES[pane].key) === '1');
    $(PANES[pane].button).addEventListener('click', () => toggle(pane));
  }
  addEventListener('keydown', handlePaneKey);
}
