/**
 * 章页的两种模式：对照阅读（左右 cols、逐节上下 rows、只看译文 zh；默认左右）与结构图。都是给 body 换类名，由样式切换显示。
 * 各自记着滚到哪；选择记在本机，网址里的 ?view=diagram 优先，切换时写回网址，方便分享。
 */
import { getPref, setPref } from './prefs.js';

export type Mode = 'read' | 'diagram';
const LAYOUTS = ['rows', 'cols', 'zh'] as const;
type Layout = (typeof LAYOUTS)[number];

const wide = matchMedia('(min-width: 900px)');
const scrollOf: Partial<Record<Mode, number>> = {};
let mode: Mode = 'read';
let layout: Layout = 'cols';

const buttons = (name: string) => [...document.querySelectorAll<HTMLButtonElement>(`button[data-${name}]`)];
export const currentMode = (): Mode => mode;

function applyLayout(): void {
  // 两栏只在宽屏用：窄屏时按逐节排，选择留着，转成宽屏就恢复
  const shown = layout === 'cols' && !wide.matches ? 'rows' : layout;
  for (const item of LAYOUTS) document.body.classList.toggle(`read-${item}`, item === shown);
  for (const button of buttons('layout')) button.setAttribute('aria-pressed', String(button.dataset.layout === shown));
  dispatchEvent(new CustomEvent('bs:view'));  // 两栏宽度重算（@bs/diagram 的 read-cols.ts）
}

function applyMode(): void {
  document.body.classList.toggle('mode-read', mode === 'read');
  document.body.classList.toggle('mode-diagram', mode === 'diagram');
  for (const button of buttons('mode')) button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
  document.querySelector<HTMLElement>('#layoutSwitch')!.hidden = mode !== 'read';
}

function setMode(next: Mode): void {
  if (next === mode) return;
  scrollOf[mode] = scrollY;
  mode = next;
  applyMode();
  setPref('mode', mode);
  const url = new URL(location.href);
  if (mode === 'diagram') url.searchParams.set('view', 'diagram');
  else url.searchParams.delete('view');
  history.replaceState(null, '', url);
  scrollTo(0, scrollOf[mode] ?? 0);
  requestAnimationFrame(() => {
    // 结构图藏着时量不出大小：显示出来后重排成分块、重画连线（结构图听着 resize）
    dispatchEvent(new Event('resize'));
    scrollTo(0, scrollOf[mode] ?? 0);
  });
}

/** 挂图之前调用：先定下模式与排版，挂上时尺寸就是对的。 */
export function initViewMode(): void {
  const asked = new URLSearchParams(location.search).get('view');
  mode = (asked ?? getPref('mode')) === 'diagram' ? 'diagram' : 'read';
  layout = LAYOUTS.find((item) => item === getPref('layout')) ?? 'cols';
  applyMode();
  applyLayout();
  for (const button of buttons('mode')) button.addEventListener('click', () => setMode(button.dataset.mode as Mode));
  for (const button of buttons('layout')) {
    button.addEventListener('click', () => {
      layout = button.dataset.layout as Layout;
      setPref('layout', layout);
      applyLayout();
    });
  }
  wide.addEventListener('change', applyLayout);
}
