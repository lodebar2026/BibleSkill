/**
 * 地图栏：主区右边的一栏（#mapPane，在经文与右侧面板之间），上面是焦点标签与地图工具，中间地图，下面时间轴。
 * 顶栏「地图」按钮或 ⌘⇧M 开关；左边的分隔线可拖动改宽度，双击恢复 45%。开关与宽度记在界面偏好。
 * 地图开着时 + / − 缩放（焦点不在输入框里时）。
 */
import { $ } from '../dom.js';
import { getPref, setPref } from '../prefs.js';
import { mountFocusBar } from './focus-bar.js';
import { MapView } from './map.js';
import { bg, onBg } from './store.js';
import { Timeline } from './timeline.js';

const OPEN_KEY = 'bs-map-open';
const RATIO_KEY = 'bs-map-ratio';
const DEFAULT_RATIO = 0.45;

let map: MapView | null = null;

export const isMapOpen = () => document.body.classList.contains('map-open');

function setRatio(ratio: number): void {
  $('#layout').style.setProperty('--map-ratio', String(ratio));
}

export function setMapOpen(open: boolean): void {
  document.body.classList.toggle('map-open', open);
  const button = $('#mapToggle');
  button.setAttribute('aria-pressed', String(open));
  button.title = `${open ? '关闭' : '打开'}地图与时间轴（⌘⇧M）`;
  setPref(OPEN_KEY, open ? '1' : '');
  bg.setActive('map', open);
  if (open) requestAnimationFrame(() => map?.render());
  // 经文栏变窄：左右排版重算两栏宽度
  dispatchEvent(new CustomEvent('bs:view'));
}

/** 在地图上看某个地点：没开就打开，平移到它。 */
export function showOnMap(id: string): void {
  if (!isMapOpen()) setMapOpen(true);
  requestAnimationFrame(() => map?.reveal(id));
}

function bindSplit(split: HTMLElement): void {
  split.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    split.setPointerCapture(event.pointerId);
    split.classList.add('dragging');
    const layout = $('#layout').getBoundingClientRect();
    const side = $('#side').getBoundingClientRect().width;
    const move = (e: PointerEvent) => {
      const ratio = Math.min(0.75, Math.max(0.2, (layout.right - side - e.clientX) / (layout.width - side)));
      setRatio(ratio);
      setPref(RATIO_KEY, ratio.toFixed(3));
    };
    const up = () => {
      split.classList.remove('dragging');
      split.removeEventListener('pointermove', move);
      split.removeEventListener('pointerup', up);
      dispatchEvent(new CustomEvent('bs:view'));
    };
    split.addEventListener('pointermove', move);
    split.addEventListener('pointerup', up);
  });
  split.addEventListener('dblclick', () => {
    setRatio(DEFAULT_RATIO);
    setPref(RATIO_KEY, '');
    dispatchEvent(new CustomEvent('bs:view'));
  });
}

export function setupMapPane(): void {
  const pane = $('#mapPane');
  map = new MapView($('.bg-map', pane));
  new Timeline($('.bg-tl', pane));
  mountFocusBar($('.bg-map-focus', pane));
  bindSplit($('.bg-split', pane));
  setRatio(Number(getPref(RATIO_KEY)) || DEFAULT_RATIO);
  $('[data-map-zoom="in"]', pane).addEventListener('click', () => map?.zoom(1.6));
  $('[data-map-zoom="out"]', pane).addEventListener('click', () => map?.zoom(1 / 1.6));
  $('[data-map-zoom="all"]', pane).addEventListener('click', () => map?.fit());
  $('#mapToggle').addEventListener('click', () => setMapOpen(!isMapOpen()));
  addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.code === 'KeyM') {
      event.preventDefault();
      setMapOpen(!isMapOpen());
      return;
    }
    const target = event.target as Element | null;
    if (!isMapOpen() || event.metaKey || event.ctrlKey || event.altKey || target?.closest?.('input, textarea, select, [contenteditable="true"], dialog[open]')) return;
    if (event.key === '+' || event.key === '=') map?.zoom(1.6);
    else if (event.key === '-') map?.zoom(1 / 1.6);
  });
  onBg((what) => {
    // 聚焦到地点时把它移进视野
    if (what === 'focus' && bg.focus && isMapOpen() && bg.find(bg.focus)?.kind === 'place') map?.reveal(bg.focus);
  });
  setMapOpen(getPref(OPEN_KEY) === '1');
}
