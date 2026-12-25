/**
 * 原文读经（studio）前端入口：顶栏书卷菜单与模式切换（对照阅读 / 结构图）、黑夜模式与设置（结构图选项）、中间原文译文或结构图、右侧子句 / 译文 / 复核 / 对照 / 词典 / 语法 / 背景 / 对话面板，可开的地图栏（background/），顶栏「译读」。
 */
import { bookById, bookFromBcv, chapterFromBcv } from '@bs/core/ref';
import { api, events } from './api.js';
import { $, toast, verseOfKey } from './dom.js';
import { reloadDiagram, setupDiagram, showRange } from './diagram.js';
import { setupJobs } from './jobs.js';
import { setupMenu } from './menu.js';
import { setupPanes } from './panes.js';
import { loadPrefs } from './prefs.js';
import { loadBooks, markCurrent, resetBooks, setupRefPicker } from './ref-picker.js';
import { setupChatPanel } from './panels/chat.js';
import { setupClausePanel } from './panels/clause.js';
import { setupComparePanel } from './panels/compare.js';
import { setupLexiconPanel } from './panels/lexicon.js';
import { setupGrammarPanel } from './panels/grammar.js';
import { setupBackgroundPanel } from './panels/background.js';
import { setupBgStore } from './background/store.js';
import { setupTextLinks } from './background/text-links.js';
import { setupReviewPanel } from './panels/review.js';
import { setupTranslationPanel } from './panels/translation.js';
import { state, type ServerState } from './state.js';
import { setupTabs } from './tabs.js';
import { setupSettings } from './settings.js';
import { setupTheme } from './theme.js';
import { setupViewMode } from './view-mode.js';
import { setupReadColumns } from '@bs/diagram/client';
import { setupReadVersion } from './read-version.js';
import { setupQuote } from './quote.js';

let chapterEvents: EventSource | null = null;

async function openRange(range: string): Promise<void> {
  try {
    await state.load(range.trim());
  } catch (error) {
    toast((error as Error).message, 'error');
    return;
  }
  markCurrent();
  showRange(state.range);
  dispatchEvent(new CustomEvent('bs:range'));
}

/** 词典出处、对话的改动卡片：打开那一章（已在当前范围里就不换），选中给的子句，没给时选那一节的第一个子句。 */
async function openVerse(bcv: number, clause?: string): Promise<void> {
  if (!state.inRange(bcv)) {
    await openRange(`${bookById(bookFromBcv(bcv)).name} ${chapterFromBcv(bcv)}`);
    if (!state.inRange(bcv)) return;
  }
  const found = state.clauses().find((item) => item.id === clause) ?? state.clauses().find((item) => verseOfKey(item.id) === bcv);
  if (found) state.reveal(found.id);
}

/** 工作目录里的章被改了（模型、命令行、别的窗口）：数据真有变化才重载结构图。 */
async function onChapterChanged(change: { bookName: string; chapter: number }): Promise<void> {
  void loadBooks();
  if (!state.data || state.data.bookName !== change.bookName || !state.data.chapters.some((item) => item.chapter === change.chapter)) {
    return;
  }
  const before = JSON.stringify(state.data.chapters);
  await state.reload();
  if (JSON.stringify(state.data.chapters) !== before) {
    reloadDiagram();
  }
}

function showWorkdir(server: ServerState): void {
  const name = $('#workdirName');
  name.textContent = server.workdir ? server.workdir.split('/').filter(Boolean).at(-1)! : '未选择';
  name.title = server.workdir ?? '';
  $('#workdir').textContent = server.workdir ? '更换…' : '选择…';
  $('#jobOpen').toggleAttribute('disabled', !server.workdir);
  if (!server.workdir) {
    $('#empty').innerHTML = '还没有打开工作目录。<button type="button" id="chooseWorkdir" class="primary">选择工作目录…</button><p class="muted small">工作目录是运行过 scripts/install.sh 的那个文件夹（里面有 config.json）。</p>';
    $('#chooseWorkdir').addEventListener('click', () => void chooseWorkdir());
  }
}

async function start(): Promise<void> {
  const server = await state.loadServer();
  showWorkdir(server);
  chapterEvents?.close();
  chapterEvents = null;
  if (!server.workdir) {
    showRange(null);
    return;
  }
  chapterEvents = events('/api/events', { chapter: (change) => void onChapterChanged(change) });
  await loadBooks();
  if (server.range) {
    await openRange(server.range);
  } else {
    showRange(null);
  }
}

async function chooseWorkdir(): Promise<void> {
  try {
    const before = state.server?.workdir;
    await api('/api/workdir', {});
    const server = await state.loadServer();
    if (server.workdir !== before) {
      state.range = null;
      state.data = null;
      state.emit('data');
      resetBooks();
      markCurrent();
      await start();
    }
  } catch (error) {
    toast((error as Error).message, 'error');
  }
}

async function setup(): Promise<void> {
  await loadPrefs();
  setupTheme();
  setupSettings();
  setupPanes();
  setupViewMode();
  setupReadColumns($('#stage'), () => state.range ?? '');
  setupReadVersion();
  setupQuote();
  setupTabs();
  setupMenu();
  setupDiagram();
  setupClausePanel();
  setupTranslationPanel();
  setupReviewPanel();
  setupComparePanel();
  setupLexiconPanel();
  setupGrammarPanel();
  setupBgStore();
  setupBackgroundPanel();
  setupTextLinks();
  addEventListener('bs:open-verse', (event) => void openVerse((event as CustomEvent<{ bcv: number; clause?: string }>).detail.bcv, (event as CustomEvent<{ bcv: number; clause?: string }>).detail.clause));
  setupChatPanel();
  setupRefPicker((range) => void openRange(range));
  setupJobs((range, sessionId) => {
    void openRange(range).then(() => dispatchEvent(new CustomEvent('bs:session', { detail: { id: sessionId } })));
  });
  $('#workdir').addEventListener('click', () => void chooseWorkdir());
  void start().catch((error: Error) => toast(error.message, 'error'));
}

void setup();
