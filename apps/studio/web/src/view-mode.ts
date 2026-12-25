/**
 * 主界面的两种模式：对照阅读（只看原文与译文）、结构图（只看结构图）。对照阅读又分两种排版：
 * 左右两栏（cols，默认；原文、译文各自按段落排，保留分段、诗行等原始版式），或逐节上下对照（rows）。
 * 都是给 body 加类名、由样式切换显示（结构图一次挂好，原文、译文、结构图三块都在里面）；选择记在界面偏好（prefs.ts）。
 * 两种模式共用中间区 #diagram 这一个滚动区：各自记着滚到哪，切换时换回该模式自己的位置，互不影响；打开别的章时都从头开始。
 */
import { $, $$ } from './dom.js';
import { getPref, setPref } from './prefs.js';

export type Mode = 'read' | 'diagram';
export type Layout = 'rows' | 'cols';

const MODE_KEY = 'bs-view-mode';
const LAYOUT_KEY = 'bs-read-layout';

/** 每种模式自己的滚动位置（#diagram 的 scrollTop）。 */
const scrollOf: Partial<Record<Mode, number>> = {};

export const currentMode = (): Mode => (document.body.classList.contains('mode-diagram') ? 'diagram' : 'read');

export function setMode(mode: Mode): void {
  const started = document.body.matches('.mode-read, .mode-diagram');
  const changed = mode !== currentMode() || !started;
  const scroller = $('#diagram');
  if (changed && started) scrollOf[currentMode()] = scroller.scrollTop;
  document.body.classList.toggle('mode-read', mode === 'read');
  document.body.classList.toggle('mode-diagram', mode === 'diagram');
  for (const button of $$<HTMLButtonElement>('[data-mode]')) {
    button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
  }
  $('#layoutSwitch').hidden = mode !== 'read';
  setPref(MODE_KEY, mode);
  dispatchEvent(new CustomEvent('bs:view'));
  if (!changed || !started) return;
  scroller.scrollTop = scrollOf[mode] ?? 0;
  requestAnimationFrame(() => {
    // 结构图藏着时量不出大小：切回来后让它重排成分块、重画连线（挂图时听着 resize），重排后再定一次滚动位置
    if (mode === 'diagram') dispatchEvent(new Event('resize'));
    scroller.scrollTop = scrollOf[mode] ?? 0;
  });
}

function setLayout(layout: Layout): void {
  document.body.classList.toggle('read-rows', layout === 'rows');
  document.body.classList.toggle('read-cols', layout === 'cols');
  for (const button of $$<HTMLButtonElement>('[data-layout]')) {
    button.setAttribute('aria-pressed', String(button.dataset.layout === layout));
  }
  setPref(LAYOUT_KEY, layout);
  dispatchEvent(new CustomEvent('bs:view'));
}

export function setupViewMode(): void {
  addEventListener('bs:range', () => {
    delete scrollOf.read;
    delete scrollOf.diagram;
  });
  setLayout(getPref(LAYOUT_KEY) === 'rows' ? 'rows' : 'cols');
  setMode(getPref(MODE_KEY) === 'diagram' ? 'diagram' : 'read');
  for (const button of $$<HTMLButtonElement>('[data-mode]')) {
    button.addEventListener('click', () => setMode(button.dataset.mode as Mode));
  }
  for (const button of $$<HTMLButtonElement>('[data-layout]')) {
    button.addEventListener('click', () => setLayout(button.dataset.layout as Layout));
  }
}
