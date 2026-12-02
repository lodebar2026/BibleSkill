/**
 * 主界面的两种模式：对照阅读（只看原文与译文）、结构图（只看结构图）。对照阅读又分两种排版：
 * 逐节上下对照（rows），或左右两栏（cols，原文、译文各自按段落排，保留分段、诗行等原始版式）。
 * 都是给 body 加类名、由样式切换显示（结构图一次挂好，原文、译文、结构图三块都在里面）；选择记在 localStorage。
 */
import { $, $$ } from './dom.js';

export type Mode = 'read' | 'diagram';
export type Layout = 'rows' | 'cols';

const MODE_KEY = 'bs-view-mode';
const LAYOUT_KEY = 'bs-read-layout';

export const currentMode = (): Mode => (document.body.classList.contains('mode-diagram') ? 'diagram' : 'read');

export function setMode(mode: Mode): void {
  const changed = mode !== currentMode() || !document.body.matches('.mode-read, .mode-diagram');
  document.body.classList.toggle('mode-read', mode === 'read');
  document.body.classList.toggle('mode-diagram', mode === 'diagram');
  for (const button of $$<HTMLButtonElement>('[data-mode]')) {
    button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
  }
  $('#layoutSwitch').hidden = mode !== 'read';
  localStorage.setItem(MODE_KEY, mode);
  dispatchEvent(new CustomEvent('bs:view'));
  // 结构图藏着时量不出大小：切回来后让它重排成分块、重画连线（挂图时听着 resize）
  if (changed && mode === 'diagram') requestAnimationFrame(() => dispatchEvent(new Event('resize')));
}

function setLayout(layout: Layout): void {
  document.body.classList.toggle('read-rows', layout === 'rows');
  document.body.classList.toggle('read-cols', layout === 'cols');
  for (const button of $$<HTMLButtonElement>('[data-layout]')) {
    button.setAttribute('aria-pressed', String(button.dataset.layout === layout));
  }
  localStorage.setItem(LAYOUT_KEY, layout);
  dispatchEvent(new CustomEvent('bs:view'));
}

export function setupViewMode(): void {
  setLayout(localStorage.getItem(LAYOUT_KEY) === 'cols' ? 'cols' : 'rows');
  setMode(localStorage.getItem(MODE_KEY) === 'diagram' ? 'diagram' : 'read');
  for (const button of $$<HTMLButtonElement>('[data-mode]')) {
    button.addEventListener('click', () => setMode(button.dataset.mode as Mode));
  }
  for (const button of $$<HTMLButtonElement>('[data-layout]')) {
    button.addEventListener('click', () => setLayout(button.dataset.layout as Layout));
  }
}
