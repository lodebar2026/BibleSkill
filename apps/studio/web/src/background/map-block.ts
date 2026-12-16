/**
 * 「背景」页签顶部的地图块：标题行带地图工具（全部、放大、缩小），下面地图与时间轴。
 * 可折叠（展开状态记在界面偏好）；地图下沿可拖动改高度，双击恢复。
 * ⌘⇧M 切到「背景」页签并展开地图；地图可见时 + / − 缩放（焦点不在输入框里时）。
 */
import { $ } from '../dom.js';
import { getPref, setPref } from '../prefs.js';
import { currentTab, showTab } from '../tabs.js';
import { MapView } from './map.js';
import { bg, onBg } from './store.js';
import { Timeline } from './timeline.js';

const OPEN_KEY = 'bs-bg-open-map';
const HEIGHT_KEY = 'bs-map-height';
const DEFAULT_HEIGHT = 300;

let map: MapView | null = null;
let block: HTMLDetailsElement | null = null;

const isMapVisible = () => currentTab() === 'background' && Boolean(block?.open);

function setHeight(px: number): void {
  block?.style.setProperty('--bg-map-h', `${px}px`);
}

/** 切到「背景」页签、展开地图块并滚到它。 */
function openMap(): void {
  if (currentTab() !== 'background') showTab('background');
  if (block && !block.open) block.open = true;
  block?.scrollIntoView({ block: 'nearest' });
}

/** 在地图上看某个地点：打开地图块，平移到它。 */
export function showOnMap(id: string): void {
  openMap();
  requestAnimationFrame(() => map?.reveal(id));
}

function bindResize(handle: HTMLElement, mapEl: HTMLElement): void {
  handle.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    handle.classList.add('dragging');
    const top = mapEl.getBoundingClientRect().top;
    const move = (e: PointerEvent) => {
      const px = Math.round(Math.min(800, Math.max(160, e.clientY - top)));
      setHeight(px);
      setPref(HEIGHT_KEY, String(px));
    };
    const up = () => {
      handle.classList.remove('dragging');
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
  });
  handle.addEventListener('dblclick', () => {
    setHeight(DEFAULT_HEIGHT);
    setPref(HEIGHT_KEY, '');
  });
}

export function setupMapBlock(root: HTMLElement): void {
  block = $<HTMLDetailsElement>('.bg-map-block', root);
  const mapEl = $('.bg-map', block);
  map = new MapView(mapEl);
  new Timeline($('.bg-tl', block));
  bindResize($('.bg-map-resize', block), mapEl);
  setHeight(Number(getPref(HEIGHT_KEY)) || DEFAULT_HEIGHT);
  block.open = getPref(OPEN_KEY) !== '0';
  block.addEventListener('toggle', () => {
    setPref(OPEN_KEY, block!.open ? '' : '0');
    if (block!.open) requestAnimationFrame(() => map?.render());
  });
  // 工具按钮在 summary 里：不让点击折叠
  const zoom = (selector: string, action: () => void) => $(selector, block!).addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    action();
  });
  zoom('[data-map-zoom="in"]', () => map?.zoom(1.6));
  zoom('[data-map-zoom="out"]', () => map?.zoom(1 / 1.6));
  zoom('[data-map-zoom="all"]', () => map?.fit());
  addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.code === 'KeyM') {
      event.preventDefault();
      openMap();
      return;
    }
    const target = event.target as Element | null;
    if (!isMapVisible() || event.metaKey || event.ctrlKey || event.altKey || target?.closest?.('input, textarea, select, [contenteditable="true"], dialog[open]')) return;
    if (event.key === '+' || event.key === '=') map?.zoom(1.6);
    else if (event.key === '-') map?.zoom(1 / 1.6);
  });
  onBg((what) => {
    // 聚焦到地点时把它移进视野
    if (what === 'focus' && bg.focus && isMapVisible() && bg.find(bg.focus)?.kind === 'place') map?.reveal(bg.focus);
  });
}
