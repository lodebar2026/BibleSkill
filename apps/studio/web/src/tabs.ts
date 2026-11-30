/**
 * 右侧面板的页签；showTab 可带一个提示（如打开逻辑关系编辑、对话里带上选中的子句）。
 * 右侧面板可收起（顶栏「面板」按钮或 ⌘\），收起状态记在 localStorage；要显示某一页时自动展开。
 */
import { $, $$ } from './dom.js';

const COLLAPSED_KEY = 'bs-side-collapsed';

export function setSideCollapsed(collapsed: boolean): void {
  document.body.classList.toggle('side-collapsed', collapsed);
  const button = $('#sideToggle');
  button.textContent = collapsed ? '◂ 面板' : '面板 ▸';
  button.title = collapsed ? '展开右侧面板（⌘\\）' : '收起右侧面板（⌘\\）';
  button.setAttribute('aria-pressed', String(!collapsed));
  localStorage.setItem(COLLAPSED_KEY, collapsed ? '1' : '');
}

const sideCollapsed = () => document.body.classList.contains('side-collapsed');

export type Tab = 'clause' | 'translation' | 'review' | 'compare' | 'chat';

export function showTab(tab: Tab, hint?: string): void {
  if (sideCollapsed()) setSideCollapsed(false);
  for (const button of $$<HTMLButtonElement>('[data-tab]')) {
    button.setAttribute('aria-selected', String(button.dataset.tab === tab));
  }
  for (const panel of $$('[data-panel]')) {
    panel.hidden = panel.dataset.panel !== tab;
  }
  dispatchEvent(new CustomEvent('bs:tab', { detail: { tab, hint } }));
}

export function currentTab(): Tab {
  return ($('[data-tab][aria-selected="true"]')?.dataset.tab ?? 'clause') as Tab;
}

export function setupTabs(): void {
  setSideCollapsed(localStorage.getItem(COLLAPSED_KEY) === '1');
  $('#sideToggle').addEventListener('click', () => setSideCollapsed(!sideCollapsed()));
  addEventListener('keydown', (event) => {
    if (event.key === '\\' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      setSideCollapsed(!sideCollapsed());
    }
  });
  for (const button of $$<HTMLButtonElement>('[data-tab]')) {
    button.addEventListener('click', () => showTab(button.dataset.tab as Tab));
  }
}
