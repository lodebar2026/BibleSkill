/**
 * 「对话」面板：一个会话 = 一次译读或一段对话，之后在同一范围里接着聊。
 * 每轮实时显示模型输出、正在做什么与用量，「完整记录」看提示词与每次工具调用的参数和结果（log-view.ts）；
 * 结束后列出本轮改动（点一下定位到那一句），可撤销本轮。
 */
import { renderMarkdown } from '@bs/core/markdown';
import { modelName } from '@bs/core/model-name';
import { mergeToolLines, toolCallLine, unwrapToolCall } from '@bs/core/tool-call';
import { api, events } from '../api.js';
import { diffHtml } from '../diff.js';
import { $, $$, clauseLabel, esc, time, toast } from '../dom.js';
import { reloadDiagram } from '../diagram.js';
import { closeLog, isLogOpen, openLog, pushLog, setLogStatus, usageText, type LogEntry, type Usage } from '../log-view.js';
import { modelOptions } from '../models.js';
import { state } from '../state.js';
import { showTab } from '../tabs.js';
import { clearQuote, pendingQuote, quoteLabel, type Quote } from '../quote.js';
import { agentSessionChoice, refreshAgentSession, resetAgentSession } from './agent-session.js';

type Change = { kind: 'clause' | 'text'; key: string; change: 'added' | 'removed' | 'changed'; before?: string; after?: string };
type Step = { task: 'analyze' | 'translate' | 'compare' | 'diagram'; model?: string; status: string; startedAt?: string; endedAt?: string; error?: string; usage?: Usage };
type Chunk = { range: string; verses: number; analyze?: string; translate?: string; compare?: string };
type Turn = {
  id: string; kind: 'job' | 'chat'; request: string; focus?: string; quote?: Quote; model?: string; steps?: Step[]; chunks?: Chunk[]; status: string;
  output: string; tools: string[]; usage?: Usage; startedAt?: string; endedAt?: string; error?: string; changes: Change[]; undone?: boolean;
};
type Session = { id: string; bookName: string; range: string; title: string; createdAt: string; turns: Turn[] };
type SessionItem = { id: string; range: string; title: string; createdAt: string; turns: number };

const panel = () => $('[data-panel="chat"]');
const STEP = { analyze: '分析', translate: '翻译', compare: '对照纠错', diagram: '结构图' } as const;
const STATUS: Record<string, string> = { queued: '排队', running: '进行中', done: '完成', failed: '失败', cancelled: '已取消', skipped: '跳过' };
let session: Session | null = null;
let source: EventSource | null = null;
let focusNext = false;
/** 消息已发出、服务器还没回：这期间再按回车不重发。 */
let sending = false;
/** 对话框里选的模型（重绘时保留）；没选过就用 config.json 的 models.chat。 */
let chatModel: string | undefined;

/** 跑着的各轮此刻在做什么（来自完整记录的最新一条），每秒刷新已等了多久。 */
const activity = new Map<string, { text: string; since: number }>();

function activityOf(entry: LogEntry): string | null {
  switch (entry.kind) {
    case 'step': return `${STEP[entry.task as keyof typeof STEP] ?? entry.task}开始`;
    case 'prompt': return '已发出提示词，等模型回应';
    case 'tool': {
      const call = unwrapToolCall(entry.name, entry.input);
      return `调用 ${toolCallLine(call.name, call.input)}`;
    }
    case 'tool-result': return '工具已返回，等模型下一步';
    case 'thinking': return '模型在思考';
    case 'text': return '模型在写';
    default: return null;
  }
}

function activityHtml(turn: Turn): string {
  const item = activity.get(turn.id);
  if (turn.status !== 'running' || !item) return turn.status === 'running' ? '<p class="activity" data-activity>启动中…</p>' : '';
  return `<p class="activity" data-activity>${esc(item.text)}…（${Math.round((Date.now() - item.since) / 1000)} 秒）</p>`;
}

const statusLine = (turn: Turn) => `${STATUS[turn.status] ?? turn.status}${turn.usage ? ` · ${usageText(turn.usage)}` : ''}`;

const seconds = (from?: string, to?: string) => (from && to ? `${Math.round((Date.parse(to) - Date.parse(from)) / 1000)} 秒` : '');

function changesHtml(turn: Turn): string {
  // 只列看得出差别的：前后摘要一样的（只动了版本外的字段、显示不出来）不列
  const visible = turn.changes.map((change) => ({ change, diff: diffHtml(change.before, change.after, 'small') })).filter((item) => item.diff);
  if (visible.length === 0) {
    return turn.status === 'done' ? '<p class="muted small">本轮没有改动数据。</p>' : '';
  }
  const label = { added: '新增', removed: '删除', changed: '改' };
  return `<details class="changes" open><summary>本轮改动 ${visible.length} 处${turn.undone ? '（已撤销）' : ''}</summary><ul>${visible.map(({ change, diff }) => `
    <li><button type="button" class="link" data-go="${esc(change.key)}">${esc(clauseLabel(change.key))}</button> ${change.kind === 'text' ? '译文' : '分析'}${label[change.change]}
      ${diff}</li>`).join('')}</ul></details>`;
}

/** 长篇译读的分块进度：几块做完、正在做哪块；展开看每块各步的状态。 */
function chunksHtml(turn: Turn): string {
  const chunks = turn.chunks ?? [];
  if (chunks.length < 2) return '';
  const states = (chunk: Chunk) => (['analyze', 'translate', 'compare'] as const).filter((task) => chunk[task]).map((task) => chunk[task]!);
  const finished = chunks.filter((chunk) => states(chunk).every((status) => status === 'done' || status === 'skipped'));
  const skipped = chunks.filter((chunk) => states(chunk).every((status) => status === 'skipped')).length;
  const current = chunks.find((chunk) => states(chunk).includes('running'));
  const summary = `分 ${chunks.length} 块：完成 ${finished.length}${skipped ? `（其中 ${skipped} 块已做过、跳过）` : ''}${current ? ` · 正在做 ${esc(current.range)}` : ''}`;
  const items = chunks.map((chunk) => {
    const parts = (['analyze', 'translate', 'compare'] as const).filter((task) => chunk[task]).map((task) => `<span class="${chunk[task]}">${STEP[task]}${STATUS[chunk[task]!] ?? chunk[task]}</span>`);
    return `<li>${esc(chunk.range)}<span class="muted">（${chunk.verses} 节）</span> ${parts.join(' · ')}</li>`;
  }).join('');
  return `<details class="chunks"><summary class="small">${summary}</summary><ol class="small">${items}</ol></details>`;
}

function turnHtml(turn: Turn): string {
  const live = turn.status === 'running' || turn.status === 'queued';
  const actions = [
    live ? '<button type="button" data-act="cancel">取消</button>' : '',
    !live && turn.changes.length > 0 && !turn.undone ? '<button type="button" data-act="undo">撤销本轮</button>' : '',
    turn.status !== 'queued' ? '<button type="button" data-act="log" title="发给模型的提示词、模型输出、每次工具调用的参数与结果">完整记录</button>' : '',
  ].join('');
  const output = `<details class="output"${live || turn.kind === 'chat' ? ' open' : ''}><summary>${turn.kind === 'job' ? '模型输出' : `${esc(modelName(turn.model))}${turn.tools.length ? ` · 调用 ${turn.tools.length} 次工具` : ''}`}</summary><div class="md" data-output>${outputHtml(turn.output)}</div></details>`;
  const head = turn.kind === 'job'
    ? `<h4>译读：${esc(turn.request)} <span class="tag ${turn.status}">${STATUS[turn.status] ?? turn.status}</span></h4>
       <ol class="steps">${(turn.steps ?? []).map((step) => `<li class="${step.status}"><b>${STEP[step.task]}</b>${step.model ? ` ${esc(modelName(step.model))}` : ''} · ${STATUS[step.status] ?? step.status} ${seconds(step.startedAt, step.endedAt)}${step.usage ? `<span class="muted small"> · ${esc(usageText(step.usage))}</span>` : ''}${step.error ? `<span class="error small"> ${esc(step.error)}</span>` : ''}</li>`).join('')}</ol>${chunksHtml(turn)}`
    : `<div class="bubble user">${esc(turn.request)}${turn.quote ? `<span class="muted small"> · 针对 ${esc(quoteLabel(turn.quote))}</span>` : turn.focus ? `<span class="muted small"> · 针对 ${esc(clauseLabel(turn.focus))}</span>` : ''}</div>
       <p class="small"><span class="tag ${turn.status}">${STATUS[turn.status] ?? turn.status}</span> <span class="muted">${time(turn.startedAt)} ${seconds(turn.startedAt, turn.endedAt)}${turn.usage ? ` · ${esc(usageText(turn.usage))}` : ''}</span></p>`;
  return `<article class="turn" data-turn="${turn.id}">${head}${activityHtml(turn)}${output}${turn.error ? `<p class="error small">${esc(turn.error)}</p>` : ''}${changesHtml(turn)}<div class="actions left">${actions}</div></article>`;
}

async function renderList(): Promise<void> {
  const select = $<HTMLSelectElement>('#sessionSelect');
  if (!select || !state.data) return;
  const list = await api<SessionItem[]>(`/api/sessions?book=${encodeURIComponent(state.data.bookName)}`).catch(() => []);
  select.innerHTML = `<option value="">新对话（${esc(state.range ?? '')}）</option>${list.map((item) => `<option value="${item.id}"${item.id === session?.id ? ' selected' : ''}>${esc(item.title)} · ${time(item.createdAt)} · ${item.turns} 轮</option>`).join('')}`;
}

function render(): void {
  if (!state.data) {
    panel().innerHTML = '<p class="muted">先打开一章。</p>';
    return;
  }
  panel().innerHTML = `
    <div class="row"><select id="sessionSelect" title="会话"></select></div>
    ${session && session.range !== state.range ? `<p class="muted small">这个会话的范围是 ${esc(session.range)}。</p>` : ''}
    <div id="turns">${session ? session.turns.map(turnHtml).join('') : '<p class="muted small">说说要怎么改，比如「13:41 的引语再直一点」「把 38a 的逻辑关系改成总结前文」。AI 会按 skill 的规则通过 MCP 直接改，改完结构图自动刷新，可撤销。</p>'}</div>
    <form id="chatForm" class="compose">
      <div id="quoteChip"></div>
      <div id="agentSession" class="agent-session small"></div>
      <textarea name="message" rows="3" placeholder="要怎么改？（回车发送，Shift+回车或 Alt+回车换行）"></textarea>
      <div class="row">
        <label class="inline small" data-focus><input type="checkbox" name="focus"${state.selected ? ' checked' : ''}${state.selected ? '' : ' disabled'}> 针对 ${state.selected ? esc(clauseLabel(state.selected)) : '选中的子句'}</label>
        <span class="spacer"></span>
        <select name="model" class="model" title="这一轮用的模型（默认是 config.json 的 models.chat）">${modelOptions(state.server?.models?.chat, chatModel)}</select>
        <button type="submit" class="primary">发送</button>
      </div>
    </form>`;
  void renderList();
  bind();
  renderQuote();
  const turns = $('#turns');
  turns.scrollTop = turns.scrollHeight;
}

/** 当前打开的章（多章范围取第一章）。 */
const currentChapter = () => (state.data ? Math.floor(state.data.startBcv / 1000) % 1000 : undefined);

/** 按此刻的选中内容与模型，重新看这一轮会接着哪个模型会话。 */
function refreshAgent(): void {
  const form = document.querySelector<HTMLFormElement>('#chatForm');
  const range = session?.range ?? state.range;
  if (!form || !range) return;
  const quote = pendingQuote();
  const focus = !quote && form.querySelector<HTMLInputElement>('[name="focus"]')?.checked ? state.selected ?? undefined : undefined;
  void refreshAgentSession({
    range, chapter: currentChapter(), focus,
    startBcv: quote?.startBcv, endBcv: quote?.endBcv,
    model: form.querySelector<HTMLSelectElement>('select.model')?.value || undefined,
  });
}

/** 对照阅读里「问 AI」带来的引用：显示在输入框上方，可去掉；有引用时不再勾「针对选中的子句」。 */
function renderQuote(): void {
  const box = $('#quoteChip');
  if (!box) return;
  const quote = pendingQuote();
  box.innerHTML = quote ? `<div class="quote-chip"><span>针对 ${esc(quoteLabel(quote, 80))}</span><button type="button" title="去掉引用">×</button></div>` : '';
  box.querySelector('button')?.addEventListener('click', clearQuote);
  const focus = $('#chatForm [data-focus]');
  if (focus) focus.hidden = Boolean(quote);
  refreshAgent();
  $<HTMLTextAreaElement>('#chatForm textarea').placeholder = quote ? '想问什么？（回车发送，Shift+回车或 Alt+回车换行）' : '要怎么改？（回车发送，Shift+回车或 Alt+回车换行）';
}

function bind(): void {
  $<HTMLSelectElement>('#sessionSelect').addEventListener('change', (event) => {
    const id = (event.target as HTMLSelectElement).value;
    void (id ? openSession(id) : closeSession());
  });
  const form = $<HTMLFormElement>('#chatForm');
  const textarea = $<HTMLTextAreaElement>('textarea', form);
  $<HTMLSelectElement>('select.model', form).addEventListener('change', (event) => {
    chatModel = (event.target as HTMLSelectElement).value;
    refreshAgent();
  });
  form.querySelector('[name="focus"]')?.addEventListener('change', refreshAgent);
  // 回车发送；Shift+回车、Alt+回车换行。输入法正在选字时的回车只是上屏，不发送
  textarea.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return;
    if (event.repeat && !event.shiftKey && !event.altKey) {
      // 按住回车的自动重复不连发
      event.preventDefault();
      return;
    }
    if (event.altKey) {
      // Alt+回车在文本框里默认不换行，手动插入
      event.preventDefault();
      textarea.setRangeText('\n', textarea.selectionStart, textarea.selectionEnd, 'end');
      textarea.dispatchEvent(new Event('input'));
    } else if (!event.shiftKey) {
      event.preventDefault();
      form.requestSubmit();
    }
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const message = String(data.get('message') ?? '').trim();
    if (!message || !state.range || sending) return;
    sending = true;
    void api<{ sessionId: string }>('/api/chat', {
      sessionId: session?.id, range: session?.range ?? state.range, message,
      quote: pendingQuote() ?? undefined,
      focus: !pendingQuote() && data.get('focus') === 'on' ? state.selected ?? undefined : undefined,
      model: String(data.get('model') ?? '') || undefined,
      chapter: currentChapter(),
      ...agentSessionChoice(),
    }).then(({ sessionId }) => {
      textarea.value = '';
      resetAgentSession();
      clearQuote();
      if (sessionId !== session?.id) return openSession(sessionId);
      return undefined;
    }).catch((error: Error) => toast(error.message, 'error')).finally(() => { sending = false; });
  });
  for (const article of $$('article.turn', panel())) bindTurn(article);
}

/** 一轮里的按钮。只换一轮时只绑这一轮：再调 bind() 会给输入框重复加监听，回车就发好几条。 */
function bindTurn(article: HTMLElement): void {
  const turnId = article.dataset.turn!;
  article.querySelector('[data-act="log"]')?.addEventListener('click', () => {
    const turn = session!.turns.find((item) => item.id === turnId)!;
    const title = turn.kind === 'job' ? `译读 ${session!.range}：${turn.request}` : `对话：${turn.request.slice(0, 40)}`;
    void openLog(session!.id, turnId, title, statusLine(turn)).catch((error: Error) => toast(error.message, 'error'));
  });
  article.querySelector('[data-act="cancel"]')?.addEventListener('click', () => void api(`/api/sessions/${session!.id}/cancel`, { turnId }));
  article.querySelector('[data-act="undo"]')?.addEventListener('click', (event) => {
    // 按两下才撤销（桌面外壳里 confirm() 不一定弹得出来）
    const button = event.currentTarget as HTMLButtonElement;
    if (!button.dataset.armed) {
      button.dataset.armed = '1';
      button.textContent = '再点一下：按改动前写回';
      setTimeout(() => { delete button.dataset.armed; button.textContent = '撤销本轮'; }, 4000);
      return;
    }
    void api(`/api/sessions/${session!.id}/undo`, { turnId }).then(() => toast('已撤销本轮')).catch((error: Error) => toast(error.message, 'error'));
  });
  for (const button of $$<HTMLButtonElement>('[data-go]', article)) {
    button.addEventListener('click', () => state.select(button.dataset.go!));
  }
}

function upsertTurn(turn: Turn): void {
  if (!session) return;
  const index = session.turns.findIndex((item) => item.id === turn.id);
  const previous = index >= 0 ? session.turns[index] : undefined;
  if (index >= 0) session.turns[index] = turn; else session.turns.push(turn);
  const el = $(`article.turn[data-turn="${turn.id}"]`, panel());
  if (el) {
    // 只换这一轮，输入框里写了一半的话不丢
    el.outerHTML = turnHtml(turn);
    bindTurn($(`article.turn[data-turn="${turn.id}"]`, panel()));
  } else {
    render();
  }
  setLogStatus(turn.id, statusLine(turn));
  if (turn.status !== 'running') activity.delete(turn.id);
  const finished = previous && (previous.status === 'running') !== (turn.status === 'running');
  // 一轮结束：它用的模型会话成了最近的，重新看下一轮接哪个
  if (finished && turn.status !== 'running') refreshAgent();
  if ((finished || turn.undone !== previous?.undone) && (turn.changes.length > 0 || turn.undone)) {
    void state.reload().then(reloadDiagram);
  }
}

/** 模型输出：工具调用、出错提示（⚙ / ⚠ 开头的行）单独成行，其余按 Markdown 显示。 */
function outputHtml(text: string): string {
  const parts: string[] = [];
  let prose: string[] = [];
  const flush = () => {
    if (prose.join('').trim()) parts.push(renderMarkdown(prose.join('\n')));
    prose = [];
  };
  // 相邻的同类工具行（读同一个 skill 的几个文件、查几个工具说明）合成一行
  for (const line of mergeToolLines(text.split('\n').filter((item, index, all) => !(item === '' && /^⚙/.test(all[index - 1] ?? '') && /^⚙/.test(all[index + 1] ?? ''))))) {
    if (/^[⚙⚠]/.test(line)) {
      flush();
      parts.push(`<div class="tool-line">${esc(line)}</div>`);
    } else {
      prose.push(line);
    }
  }
  flush();
  return parts.join('');
}

/** 输出分段到达：同一帧里攒着，整段重排一次。 */
const pendingRender = new Set<string>();

function appendOutput(turnId: string, text: string): void {
  const turn = session?.turns.find((item) => item.id === turnId);
  if (!turn) return;
  turn.output += text;
  if (pendingRender.has(turnId)) return;
  pendingRender.add(turnId);
  requestAnimationFrame(() => {
    pendingRender.delete(turnId);
    const box = $(`article.turn[data-turn="${turnId}"] [data-output]`, panel());
    if (!box) return;
    const turns = $('#turns');
    const atBottom = turns.scrollHeight - turns.scrollTop - turns.clientHeight < 40;
    box.innerHTML = outputHtml(turn.output);
    box.scrollTop = box.scrollHeight;
    if (atBottom) turns.scrollTop = turns.scrollHeight;
  });
}

export async function openSession(id: string): Promise<void> {
  source?.close();
  session = await api<Session>(`/api/sessions/${id}`);
  // 中途打开正在跑的会话：从完整记录里找出此刻在做什么
  for (const turn of session.turns.filter((item) => item.status === 'running')) {
    const entries = await api<LogEntry[]>(`/api/sessions/${id}/log/${turn.id}`).catch(() => []);
    const last = entries.findLast((entry) => activityOf(entry) !== null);
    if (last) activity.set(turn.id, { text: activityOf(last)!, since: Date.parse(last.at) });
  }
  render();
  source = events(`/api/sessions/${id}/events`, {
    session: (event: { session: Session }) => {
      session = event.session;
      render();
    },
    turn: (event: { turn: Turn }) => upsertTurn(event.turn),
    output: (event: { turnId: string; text: string }) => appendOutput(event.turnId, event.text),
    log: (event: { turnId: string; entry: LogEntry }) => {
      pushLog(event.turnId, event.entry);
      const text = activityOf(event.entry);
      if (text && activity.get(event.turnId)?.text !== text) activity.set(event.turnId, { text, since: Date.parse(event.entry.at) || Date.now() });
    },
  });
}

function closeSession(): void {
  if (isLogOpen()) closeLog();
  source?.close();
  source = null;
  session = null;
  render();
}

function tick(): void {
  for (const turn of session?.turns ?? []) {
    if (turn.status !== 'running') continue;
    const el = $(`article.turn[data-turn="${turn.id}"] [data-activity]`, panel());
    if (el) el.outerHTML = activityHtml(turn);
  }
}

/** 切到「对话」并在输入框里预填一段话（如对照纠错「接受」后的改译要求），由用户看过再发。 */
export function prefillChat(text: string): void {
  showTab('chat', 'focus');
  const textarea = $<HTMLTextAreaElement>('#chatForm textarea');
  if (!textarea) return;
  textarea.value = text;
  textarea.dispatchEvent(new Event('input'));
  textarea.focus();
}

export function setupChatPanel(): void {
  setInterval(tick, 1000);
  state.on('data', () => {
    if (!panel().querySelector('#chatForm')) render();
  });
  state.on('select', () => {
    const box = $<HTMLInputElement>('#chatForm [name="focus"]');
    if (box) {
      box.disabled = !state.selected;
      box.checked = Boolean(state.selected);
      box.parentElement!.lastChild!.textContent = ` 针对 ${state.selected ? clauseLabel(state.selected) : '选中的子句'}`;
    }
  });
  addEventListener('bs:tab', (event) => {
    const { tab, hint } = (event as CustomEvent).detail;
    if (tab === 'chat' && hint === 'focus') focusNext = true;
    if (tab === 'chat' && focusNext) {
      focusNext = false;
      $<HTMLTextAreaElement>('#chatForm textarea')?.focus();
    }
  });
  addEventListener('bs:quote', renderQuote);
  addEventListener('bs:session', (event) => {
    showTab('chat');
    void openSession((event as CustomEvent).detail.id);
  });
  addEventListener('bs:range', () => {
    if (session && session.range !== state.range) closeSession();
  });
  render();
}
