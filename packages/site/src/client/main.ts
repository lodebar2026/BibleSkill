/**
 * 站点脚本。所有页面：明暗切换、选书卷与章。章页另外把数据（data.js）挂成对照阅读与结构图，替换页面里原有的静态经文；
 * 数据没载入时静态经文照样可读，模式、排版、设置按钮不出现。
 */
import type { DiagramData } from '@bs/core';
import { fitColumns, mountDiagram, moveDiagramOptions, setupReadColumns } from '@bs/diagram/client';
import { setupAnchors } from './anchor.js';
import { loadLexicon } from './lexicon.js';
import { setupPopover } from './popover.js';
import { setupRefPicker } from './ref-picker.js';
import { setupTheme } from './theme.js';
import { initViewMode } from './view-mode.js';

declare global {
  interface Window {
    BS_DATA?: DiagramData;
  }
}

const $ = (selector: string) => document.querySelector<HTMLElement>(selector)!;

function setupChapter(reader: HTMLElement, data: DiagramData): void {
  const root = document.body.dataset.root ?? './';
  $('#modeSwitch').hidden = false;
  initViewMode();
  reader.replaceChildren();
  mountDiagram(reader, data, { public: true, loadLexicon: (strong) => loadLexicon(root, strong) });
  if (moveDiagramOptions(reader, $('#settingsDiagram'))) {
    $('#settings').hidden = false;
    setupPopover($('#settingsBtn'), $('#settingsPop'));
  }
  setupReadColumns(reader, () => '');
  fitColumns();
  setupAnchors(data);
}

setupTheme();
setupRefPicker();
const reader = document.querySelector<HTMLElement>('#reader');
if (reader && window.BS_DATA) setupChapter(reader, window.BS_DATA);
