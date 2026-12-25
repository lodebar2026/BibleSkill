/**
 * 站点脚本。所有页面：明暗切换。章页另外把数据（data.js）挂成对照阅读与结构图，替换页面里原有的静态经文；
 * 数据没载入时静态经文照样可读，模式按钮不出现。
 */
import type { DiagramData } from '@bs/core';
import { mountDiagram } from '@bs/diagram/client';
import { setupAnchors } from './anchor.js';
import { fitColumns } from './columns.js';
import { loadLexicon } from './lexicon.js';
import { getPref, setPref } from './prefs.js';
import { initViewMode } from './view-mode.js';

declare global {
  interface Window {
    BS_DATA?: DiagramData;
  }
}

function setupTheme(): void {
  const root = document.documentElement;
  const saved = getPref('theme');
  if (saved === 'dark' || saved === 'light') root.dataset.theme = saved;
  document.querySelector('#theme')?.addEventListener('click', () => {
    const dark = (root.dataset.theme ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) === 'dark';
    root.dataset.theme = dark ? 'light' : 'dark';
    setPref('theme', root.dataset.theme);
  });
}

function setupChapter(reader: HTMLElement, data: DiagramData): void {
  const root = document.body.dataset.root ?? './';
  document.querySelector<HTMLElement>('#bar')!.hidden = false;
  initViewMode();
  reader.replaceChildren();
  mountDiagram(reader, data, { public: true, loadLexicon: (strong) => loadLexicon(root, strong) });
  fitColumns();
  void document.fonts?.ready.then(fitColumns);
  let width = innerWidth;
  addEventListener('resize', () => {
    if (innerWidth === width) return;
    width = innerWidth;
    fitColumns();
  });
  setupAnchors(data);
}

setupTheme();
const reader = document.querySelector<HTMLElement>('#reader');
if (reader && window.BS_DATA) setupChapter(reader, window.BS_DATA);
