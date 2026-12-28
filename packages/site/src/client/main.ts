/**
 * 站点脚本。所有页面：明暗切换。经文各页：选书卷与章。语法文章：目录、例句查词、返回上次看的经文；结构图说明另有示例图。章页另外把数据（data.js）挂成对照阅读与结构图，替换页面里原有的静态经文；
 * 数据没载入时静态经文照样可读，模式、排版、设置按钮不出现。
 */
import type { DiagramData } from '@bs/core';
import { fitColumns, mountDiagram, mountWords, moveDiagramOptions, setupReadColumns } from '@bs/diagram/client';
import { setupAnchors } from './anchor.js';
import { setupGrammar } from './grammar.js';
import { type GuideExample, setupGuide } from './guide.js';
import { setupLastRead } from './last-read.js';
import { loadLexicon } from './lexicon.js';
import { setupPopover } from './popover.js';
import { setupRefPicker } from './ref-picker.js';
import { setupTheme } from './theme.js';
import { initViewMode } from './view-mode.js';

declare global {
  interface Window {
    BS_DATA?: DiagramData;
    /** 语法文章例句里的词。 */
    BS_WORDS?: DiagramData['words'];
    /** 结构图说明的示例。 */
    BS_EXAMPLES?: GuideExample[];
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
setupLastRead();
const reader = document.querySelector<HTMLElement>('#reader');
if (reader && window.BS_DATA) setupChapter(reader, window.BS_DATA);

const guide = document.querySelector<HTMLElement>('#guide');
if (guide) {
  setupGrammar(guide);
  const root = document.body.dataset.root ?? './';
  if (window.BS_EXAMPLES) setupGuide(guide, window.BS_EXAMPLES, { public: true, loadLexicon: (strong) => loadLexicon(root, strong) });
}

const article = document.querySelector<HTMLElement>('#grammar');
if (article) {
  setupGrammar(article);
  const root = document.body.dataset.root ?? './';
  if (window.BS_WORDS) mountWords(article, window.BS_WORDS, { public: true, loadLexicon: (strong) => loadLexicon(root, strong) });
}
