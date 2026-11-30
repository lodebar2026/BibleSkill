/** 页面小工具：选择器、转义、提示条。 */
export const $ = <T extends Element = HTMLElement>(selector: string, root: ParentNode = document) => root.querySelector(selector) as T;
export const $$ = <T extends Element = HTMLElement>(selector: string, root: ParentNode = document) => [...root.querySelectorAll(selector)] as T[];
export const esc = (value: unknown) => String(value ?? '').replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]!);

let toastTimer = 0;
/** 底部提示条；error 为红色且停留更久。 */
export function toast(message: string, kind: 'info' | 'error' = 'info'): void {
  const el = $('#toast');
  el.textContent = message;
  el.className = `show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { el.className = ''; }, kind === 'error' ? 8000 : 3000);
}

/** 子句 id（44013038a）→ 显示编号（13:38a）。 */
export function clauseLabel(id: string): string {
  const match = /^(\d+)(\d{3})(\d{3})([a-z]+)$/.exec(id);
  return match ? `${Number(match[2])}:${Number(match[3])}${match[4]}` : id;
}

export const verseOfKey = (key: string) => Number(key.match(/^\d+/)![0]);
export const chapterOfBcv = (bcv: number) => Math.floor(bcv / 1000) % 1000;

export function time(iso?: string): string {
  return iso ? new Date(iso).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
}
