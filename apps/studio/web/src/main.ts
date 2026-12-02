/**
 * 原文读经（studio）前端入口：顶栏书卷菜单、中间结构图、右侧子句 / 译文 / 复核 / 对照 / 对话面板，顶栏「译读」。
 */
import { api, events } from './api.js';
import { $, toast } from './dom.js';
import { reloadDiagram, setupDiagram, showRange } from './diagram.js';
import { setupJobs } from './jobs.js';
import { setupLogView } from './log-view.js';
import { setupMenu } from './menu.js';
import { setupPanes } from './panes.js';
import { loadBooks, markCurrent, resetBooks, setupRefPicker } from './ref-picker.js';
import { setupChatPanel } from './panels/chat.js';
import { setupClausePanel } from './panels/clause.js';
import { setupComparePanel } from './panels/compare.js';
import { setupReviewPanel } from './panels/review.js';
import { setupTranslationPanel } from './panels/translation.js';
import { state, type ServerState } from './state.js';
import { setupTabs } from './tabs.js';

let chapterEvents: EventSource | null = null;

async function openRange(range: string): Promise<void> {
  try {
    await state.load(range.trim());
  } catch (error) {
    toast((error as Error).message, 'error');
    return;
  }
  $<HTMLInputElement>('#rangeInput').value = state.range!;
  $('#title').textContent = state.data ? `${state.data.bookName} · ${state.clauses().length} 个子句` : '';
  markCurrent();
  showRange(state.range);
  dispatchEvent(new CustomEvent('bs:range'));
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
  const button = $('#workdir');
  button.textContent = server.workdir ? server.workdir.split('/').filter(Boolean).at(-1)! : '选择工作目录…';
  button.title = server.workdir ? `${server.workdir}（点击更换）` : '选择工作目录';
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

function setup(): void {
  setupPanes();
  setupTabs();
  setupMenu();
  setupDiagram();
  setupLogView();
  setupClausePanel();
  setupTranslationPanel();
  setupReviewPanel();
  setupComparePanel();
  setupChatPanel();
  setupRefPicker((range) => void openRange(range));
  setupJobs((range, sessionId) => {
    void openRange(range).then(() => dispatchEvent(new CustomEvent('bs:session', { detail: { id: sessionId } })));
  });
  $('#workdir').addEventListener('click', () => void chooseWorkdir());
  $<HTMLFormElement>('#rangeForm').addEventListener('submit', (event) => {
    event.preventDefault();
    const value = $<HTMLInputElement>('#rangeInput').value.trim();
    if (value) void openRange(value);
  });
  void start().catch((error: Error) => toast(error.message, 'error'));
}

setup();
