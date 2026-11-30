/** 右侧面板的页签；showTab 可带一个提示（如打开逻辑关系编辑、对话里带上选中的子句）。 */
import { $, $$ } from './dom.js';

export type Tab = 'clause' | 'translation' | 'review' | 'compare' | 'chat';

export function showTab(tab: Tab, hint?: string): void {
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
  for (const button of $$<HTMLButtonElement>('[data-tab]')) {
    button.addEventListener('click', () => showTab(button.dataset.tab as Tab));
  }
}
