/**
 * 对照阅读「左右」排版的两栏宽度：默认按算法定比例，让原文、译文两栏尽量一样高；
 * 中间的虚线可以拖动改宽度（这一范围里一直用拖出来的比例，换范围后回到自动），双击恢复自动。
 *
 * 算法：栏越宽越矮，「原文高 − 译文高」随原文栏占比单调递减，在 [MIN, MAX] 里二分找差值变号处。
 * app 与公开网站共用；样式在 apps/studio/web/styles/view-mode.css。
 * 量高度时临时让两栏按内容定高（.measuring），平时两栏拉成一样高，虚线从头画到尾。
 */

const MIN = 0.25;
const MAX = 0.75;
/** 拖动时允许的范围比自动的宽一些。 */
const DRAG_MIN = 0.15;
const DRAG_MAX = 0.85;

let manual: { range: string; ratio: number } | null = null;
let currentRange: () => string = () => '';
let lastWidth = 0;

const active = () => document.body.matches('.mode-read.read-cols');
const parts = () => {
  const card = document.querySelector<HTMLElement>('#textCard');
  const text = card?.querySelector<HTMLElement>('#text');
  const trans = card?.querySelector<HTMLElement>('#trans');
  return card && text && trans ? { card, text, trans } : null;
};

function setRatio(card: HTMLElement, ratio: number): void {
  card.style.setProperty('--cols', `minmax(0, ${ratio}fr) minmax(0, ${1 - ratio}fr)`);
}

/** 二分找让两栏最接近等高的原文栏占比。 */
function autoRatio(card: HTMLElement, text: HTMLElement, trans: HTMLElement): number {
  card.classList.add('measuring');
  let lo = MIN;
  let hi = MAX;
  for (let i = 0; i < 12; i += 1) {
    const mid = (lo + hi) / 2;
    setRatio(card, mid);
    if (text.offsetHeight > trans.offsetHeight) lo = mid; else hi = mid;
  }
  card.classList.remove('measuring');
  return (lo + hi) / 2;
}

/** 分隔线放在两栏间隙正中，从栏顶到栏底。 */
function placeSplit(card: HTMLElement, text: HTMLElement): void {
  let split = card.querySelector<HTMLElement>('.col-split');
  if (!split) {
    split = document.createElement('div');
    split.className = 'col-split';
    split.title = '拖动调整两栏宽度，双击恢复自动';
    card.append(split);
    bindDrag(split);
  }
  const gap = parseFloat(getComputedStyle(card).columnGap) || 0;
  Object.assign(split.style, { left: `${text.offsetLeft + text.offsetWidth + gap / 2}px`, top: `${text.offsetTop}px`, height: `${text.offsetHeight}px` });
}

/** 按当前范围定比例（拖过就用拖的，否则自动）并放好分隔线。 */
export function fitColumns(): void {
  const found = parts();
  if (!found || !active()) return;
  const { card, text, trans } = found;
  lastWidth = card.clientWidth;
  setRatio(card, manual && manual.range === currentRange() ? manual.ratio : autoRatio(card, text, trans));
  placeSplit(card, text);
}

function bindDrag(split: HTMLElement): void {
  split.addEventListener('pointerdown', (event) => {
    const found = parts();
    if (!found) return;
    event.preventDefault();
    split.setPointerCapture(event.pointerId);
    split.classList.add('dragging');
    const { card, text, trans } = found;
    const gap = parseFloat(getComputedStyle(card).columnGap) || 0;
    const move = (e: PointerEvent) => {
      const left = text.getBoundingClientRect().left;
      const width = trans.getBoundingClientRect().right - left - gap;
      const ratio = Math.min(DRAG_MAX, Math.max(DRAG_MIN, (e.clientX - left - gap / 2) / width));
      manual = { range: currentRange(), ratio };
      setRatio(card, ratio);
      placeSplit(card, text);
    };
    const up = () => {
      split.classList.remove('dragging');
      split.removeEventListener('pointermove', move);
      split.removeEventListener('pointerup', up);
      split.removeEventListener('pointercancel', up);
    };
    split.addEventListener('pointermove', move);
    split.addEventListener('pointerup', up);
    split.addEventListener('pointercancel', up);
  });
  split.addEventListener('dblclick', () => {
    manual = null;
    fitColumns();
  });
}

/** stage：看它的宽度变化；range：现在看的范围（拖出来的比例只管这一范围）。 */
export function setupReadColumns(stage: HTMLElement, range: () => string): void {
  currentRange = range;
  // 挂好图（换范围、数据变了重挂）、切到左右排版时重新定宽；字体载入后高度会变，再算一次
  addEventListener('bs:diagram-mounted', fitColumns);
  addEventListener('bs:view', () => requestAnimationFrame(fitColumns));
  void document.fonts?.ready.then(fitColumns);
  // 中间区变宽变窄（窗口、收起右侧面板）时重算；只看宽度，免得自己改高度又触发
  let timer = 0;
  new ResizeObserver(() => {
    const card = parts()?.card;
    if (!card || card.clientWidth === lastWidth) return;
    clearTimeout(timer);
    timer = window.setTimeout(fitColumns, 120);
  }).observe(stage);
}
