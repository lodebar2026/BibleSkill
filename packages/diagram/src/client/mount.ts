/**
 * 把结构图挂进一个元素：静态页挂在 body 上（main.ts），编辑器挂在中间区的 div 里（@bs/diagram/client）。
 * 返回拆除函数：撤掉挂在 window / document 上的监听、停掉待画的连线，清空元素。同一时间只挂一张图。
 */
import type { DiagramData } from '@bs/core';
import { layoutChips } from './chips.js';
import { setupCopy } from './copy.js';
import { $, setScope } from './dom.js';
import { foldToRoots, resetFolds, setupFolds } from './folds.js';
import { renderForest } from './forest.js';
import { initModel, poemMode, setPoemMode, setView, type ViewOptions } from './model.js';
import { renderMarks, resetMarks } from './poetry/marks.js';
import { bindWords, resetPop, setupPop } from './pop.js';
import { renderSkeleton } from './skeleton.js';
import { renderText } from './text.js';
import { setupToolbar } from './toolbar.js';
import { cancelRedraw, redraw } from './wires/draw.js';
import { resetTrunks } from './wires/routes.js';

export { moveDiagramOptions } from './options.js';
export { fitColumns, setupReadColumns } from './read-cols.js';

/**
 * public：公开网站，不显示页头、本机命令和空的「详情」；loadLexicon：数据里不带词典，点开时按 Strong 取，并写明来源与许可。
 * 两项不给时照常（编辑器、静态图）。
 */
export type MountOptions = { subtitle?: string; hash?: string } & ViewOptions;

export function mountDiagram(host: HTMLElement, data: DiagramData, options: MountOptions = {}): () => void {
  const abort = new AbortController();
  const { signal } = abort;
  setScope(host, signal);
  resetFolds();
  resetTrunks();
  resetPop();
  resetMarks();
  setView({ public: options.public, loadLexicon: options.loadLexicon });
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
    $('#details').click();
  }
  if (options.hash === '#roots') {
    foldToRoots();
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

/** 只要词卡，不画图：host 里已写好原文（词带 data-id），给它们挂上悬停加亮与词卡（公开网站的语法文章）。 */
export function mountWords(host: HTMLElement, words: DiagramData['words'], options: ViewOptions = {}): void {
  setScope(host);
  resetPop();
  setView(options);
  initModel({ words, lexicon: {}, clauses: [] as DiagramData['clauses'] } as DiagramData);
  const pop = document.createElement('div');
  pop.id = 'pop';
  host.append(pop);
  setupPop();
}
