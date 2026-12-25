/** 工具栏：展开详情与各显示开关、切换明暗。 */
import { layoutChips } from './chips.js';
import { $, $$ } from './dom.js';
import { hidePop } from './pop.js';
import { redraw } from './wires/draw.js';

export function setOpen(box: HTMLElement, open: boolean): void {
  box.classList.toggle('open', open);
  const button = box.querySelector('.det');
  if (button) button.textContent = open ? '详情 ▴' : '详情 ▾';
  layoutChips(box);
  hidePop();
}

export function setupToolbar(): void {
  // 展开详情：开关，打开时所有子句框展开详情，关上时全部收起
  const details = $<HTMLButtonElement>('#details');
  details.addEventListener('click', () => {
    const on = details.getAttribute('aria-pressed') !== 'true';
    details.setAttribute('aria-pressed', String(on));
    $$('.box').forEach((box) => setOpen(box, on));
  });
  $$<HTMLButtonElement>('[data-toggle]').forEach((button) => button.addEventListener('click', () => {
    const on = button.getAttribute('aria-pressed') !== 'true';
    button.setAttribute('aria-pressed', String(on));
    // 页首原文（对照阅读）的语法着色随同样的开关：格与时态、句型与主线、词干与前置
    for (const el of [$('#canvas'), $('#textCard')]) el.classList.toggle(`hide-${button.dataset.toggle}`, !on);
    layoutChips();
    redraw();
  }));
  // 公开网站的明暗按钮在页首，这里没有
  document.querySelector('#theme')?.addEventListener('click', () => {
    const dark = matchMedia('(prefers-color-scheme: dark)').matches;
    const current = document.documentElement.dataset.theme ?? (dark ? 'dark' : 'light');
    document.documentElement.dataset.theme = current === 'dark' ? 'light' : 'dark';
  });
}
