/**
 * 把结构图挂进一个元素：静态页挂在 body 上（main.ts），编辑器挂在中间区的 div 里（@bs/diagram/client）。
 * 返回拆除函数：撤掉挂在 window / document 上的监听、停掉待画的连线，清空元素。同一时间只挂一张图。
 */
import type { DiagramData } from '@bs/core';
import { layoutChips } from './chips.js';
import { setupCopy } from './copy.js';
import { $, $$, setScope } from './dom.js';
import { resetFolds, setupFolds } from './folds.js';
import { renderForest } from './forest.js';
import { initModel, poemMode, setPoemMode } from './model.js';
import { renderMarks, resetMarks } from './poetry/marks.js';
import { bindWords, resetPop, setupPop } from './pop.js';
import { renderSkeleton } from './skeleton.js';
import { renderText } from './text.js';
import { setOpen, setupToolbar } from './toolbar.js';
import { cancelRedraw, redraw } from './wires/draw.js';
import { resetTrunks } from './wires/routes.js';

export type MountOptions = { subtitle?: string; hash?: string };

export function mountDiagram(host: HTMLElement, data: DiagramData, options: MountOptions = {}): () => void {
  const abort = new AbortController();
  const { signal } = abort;
  setScope(host, signal);
  resetFolds();
  resetTrunks();
  resetPop();
  resetMarks();
  initModel(data);
  renderSkeleton(options.subtitle ?? '');
  renderText();
  renderForest();
  renderMarks();
  setupFolds();
  setupToolbar();
  // 诗行视图与子句树切换：整个重画结构图（收起的分支不保留）
  $('#poemView')?.addEventListener('click', (event) => {
    setPoemMode(!poemMode);
    (event.currentTarget as HTMLElement).setAttribute('aria-pressed', String(poemMode));
    resetFolds();
    $('#forest').replaceChildren();
    renderForest();
    renderMarks();
    bindWords($('#forest'));
    layoutChips();
    redraw();
  });
  const resized = new ResizeObserver(redraw);
  resized.observe($('#forest'));
  addEventListener('resize', () => {
    layoutChips();
    redraw();
  }, { signal });
  layoutChips();
  void document.fonts?.ready.then(() => {
    if (signal.aborted) return;
    layoutChips();
    redraw();
  });
  setupPop();
  setupCopy();
  if (options.hash === '#open') {
    $$('.box').forEach((box) => setOpen(box, true));
  }
  if (options.hash === '#roots') {
    $('#foldAll').click();
  }
  return () => {
    abort.abort();
    resized.disconnect();
    cancelRedraw();
    resetPop();
    host.replaceChildren();
    host.classList.remove('bs-diagram', 'ot');
  };
}
