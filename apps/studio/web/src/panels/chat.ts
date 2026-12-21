/**
 * 「对话」面板：一个会话 = 一次译读或一段对话，之后在同一范围里接着聊。
 * 一轮怎么显示在 chat-turn.ts；这里管会话列表、输入框、事件流（输出分段到达、状态变化）与跟随滚动。
 * 输入框上方是会话的信息栏：模型会话（缓存倒计时）、模型、思考级别（都可点了换），右边是最后一轮的进度、用时与用量。
 */
import { api, events } from '../api.js';
import { $, esc, time, toast, verseOfKey } from '../dom.js';
import { reloadDiagram } from '../diagram.js';
import { ICON } from '../icons.js';
import { CHAT_FAMILIES, effortsOf, familyLabel, joinModel, splitModel } from '../models.js';
import type { LogEntry } from '../usage.js';
import { state } from '../state.js';
import { showTab } from '../tabs.js';
import { clearQuote, consumeQuote, pendingQuote, quotedClause } from '../quote.js';
import { openAskDialog } from './ask-dialog.js';
import { agentSessionChoice, refreshAgentSession, resetAgentSession, startFreshAgentSession } from './agent-session.js';
import { activity, activityHtml, activityOf, awaitsAnswer, isLive, openState, outputHtml, shortQuote, thinkingView, turnHtml, turnStateHtml, lastAgentSession, type Turn } from './chat-turn.js';

type Session = { id: string; bookName: string; range: string; title: string; createdAt: string; turns: Turn[] };
type SessionItem = { id: string; range: string; title: string; createdAt: string; turns: number };

const panel = () => $('[data-panel="chat"]');
let session: Session | null = null;
let source: EventSource | null = null;
let focusNext = false;
/** 消息已发出、服务器还没回：这期间再按回车不重发。 */
let sending = false;
/** 对话框里选的模型（重绘时保留）；没选过就用 config.json 的 models.chat。 */
let chatModel: string | undefined;
/** 对话记录停在底部时，来了新内容跟到底；往上翻了就不跟，浮出「↓ 最新」。 */
let following = true;

/** 信息栏里展开着的选单（模型、思考级别）。 */
let openPop: 'model' | 'think' | null = null;

/** 这一轮用的模型写法：选过的，或 config.json 的 models.chat。 */
const currentModel = (): string | undefined => chatModel ?? state.server?.models?.chat;

async function renderList(): Promise<void> {
  const select = $<HTMLSelectElement>('#sessionSelect');
  if (!select || !state.data) return;
  const list = await api<SessionItem[]>(`/api/sessions?book=${encodeURIComponent(state.data.bookName)}`).catch(() => []);
  select.innerHTML = `<option value="">新对话（${esc(state.range ?? '')}）</option>${list.map((item) => `<option value="${item.id}"${item.id === session?.id ? ' selected' : ''}>${esc(item.title)} · ${time(item.createdAt)} · ${item.turns} 轮</option>`).join('')}`;
}

const turnsBox = () => $('#turns');

function render(): void {
  if (!state.data) {
    panel().innerHTML = '<p class="muted">先打开一章。</p>';
    return;
  }
  panel().innerHTML = `
    <div class="row session-row"><select id="sessionSelect" title="会话"></select><button type="button" class="new-chat" title="新开一个对话，这一轮也新开模型会话（不带之前的上下文）">${ICON.fresh}新开</button></div>
    ${session && session.range !== state.range ? `<p class="muted small">这个会话的范围是 ${esc(session.range)}。</p>` : ''}
    <div class="turns-wrap">
      <div id="turns">${session ? session.turns.map((turn, index, all) => turnHtml(turn, index === all.length - 1)).join('') : '<p class="muted small">说说要怎么改或想问什么，比如「13:41 的引语再直一点」。</p>'}</div>
      <button type="button" class="to-latest" hidden>↓ 最新</button>
    </div>
    <form id="chatForm" class="compose">
      <div id="chatStatus" class="chat-status">
        <span id="agentSession" class="agent-session"></span>
        <span id="modelPick" class="model-pick"></span>
        <span id="agentWarn" class="agent-warn"></span>
        <span class="spacer"></span>
        <span id="turnState"></span>
      </div>
      <textarea name="message" rows="3" placeholder="要怎么改？（回车发送，Shift+回车或 Alt+回车换行）"></textarea>
      <div class="send-row">
        <span id="quoteChip" class="quote-chip"></span>
        <span class="spacer"></span>
        <button type="submit" class="primary">发送</button>
      </div>
    </form>`;
  void renderList();
  bind();
  renderModel();
  renderQuote();
  renderStatus();
  void checkAgent();
  following = true;
  scrollToEnd();
}

function scrollToEnd(): void {
  const turns = turnsBox();
  if (!turns) return;
  turns.scrollTop = turns.scrollHeight;
  $('.to-latest', panel()).hidden = true;
}

/** 来了新内容：在底部就跟到底，往上翻着就浮出「↓ 最新」。 */
function contentGrew(): void {
  if (following) scrollToEnd();
  else $('.to-latest', panel()).hidden = false;
}

/** 当前打开的章（多章范围取第一章）。 */
const currentChapter = () => (state.data ? Math.floor(state.data.startBcv / 1000) % 1000 : undefined);

/** 按此刻的选中内容与模型，重新看这一轮会接着哪个模型会话。 */
function refreshAgent(): void {
  const form = document.querySelector<HTMLFormElement>('#chatForm');
  const range = session?.range ?? state.range;
  if (!form || !range) return;
  const quote = pendingQuote();
  const focus = quotedClause() ?? undefined;
  void refreshAgentSession({
    range, chapter: currentChapter(), focus,
    startBcv: quote?.startBcv, endBcv: quote?.endBcv,
    model: currentModel(),
    last: lastAgentSession(session?.turns),
  });
}

/**
 * 预检（不调模型）：agy 提前开好模型会话，MCP 在开会话时就连上；开不了（多半是没登录）在信息栏提示，不等发出去才报错。
 * 打开对话页、换模型、点「重试」时做。
 */
let checking = 0;
async function checkAgent(): Promise<void> {
  const mine = ++checking;
  const model = currentModel();
  type Status = { ok: boolean; login?: boolean; message?: string };
  const status = await api<Status>(`/api/agent-status${model ? `?model=${encodeURIComponent(model)}` : ''}`).catch((): Status => ({ ok: true }));
  const box = document.querySelector<HTMLElement>('#agentWarn');
  if (mine !== checking || !box) return;
  if (status.ok) {
    box.innerHTML = '';
    return;
  }
  const text = status.login ? 'agy 未登录：在终端运行 agy，按提示登录 Google 账号' : `模型启动失败：${status.message ?? ''}`;
  box.innerHTML = `<span class="warn" title="${esc(status.message ?? '')}">⚠ ${esc(text)}</span><button type="button" class="link" data-recheck>重试</button>`;
  box.querySelector('[data-recheck]')?.addEventListener('click', () => {
    box.innerHTML = '<span class="muted">检查中…</span>';
    void checkAgent();
  });
}

/** 信息栏里的模型与思考级别：点了展开选单换一个，哪个模型都能换级别（agy 换的是同名不同级别的模型）。 */
function renderModel(): void {
  const box = document.querySelector<HTMLElement>('#modelPick');
  if (!box) return;
  const configured = state.server?.models?.chat;
  const { base, effort } = splitModel(currentModel() ?? joinModel(CHAT_FAMILIES[0].base, 'medium'));
  const defaultBase = configured ? splitModel(configured).base : undefined;
  const families = defaultBase && !CHAT_FAMILIES.some((family) => family.base === defaultBase) ? [...CHAT_FAMILIES, { base: defaultBase, label: familyLabel(defaultBase), efforts: effortsOf(defaultBase) }] : CHAT_FAMILIES;
  const efforts = effortsOf(base);
  const item = (kind: string, value: string, label: string, on: boolean, mark = false) =>
    `<li><button type="button" class="link${on ? ' on' : ''}" data-pick="${kind}" data-value="${esc(value)}">${esc(label)}${mark ? '<span class="muted">（默认）</span>' : ''}</button></li>`;
  const modelPop = openPop === 'model' ? `<ul class="pop">${families.map((family) => item('model', family.base, family.label, family.base === base, family.base === defaultBase)).join('')}</ul>` : '';
  const thinkPop = openPop === 'think' ? `<ul class="pop">${efforts.map((level) => item('think', level, level, level === effort)).join('')}</ul>` : '';
  box.innerHTML = `<span class="pick-wrap"><button type="button" class="chip" data-pop="model" title="这一轮用的模型（默认是 config.json 的 models.chat）；点了换一个">${ICON.model}<span>${esc(familyLabel(base))}</span>${ICON.caret}</button>${modelPop}</span>`
    + `<span class="pick-wrap"><button type="button" class="chip" data-pop="think" title="思考级别；点了换一个">${ICON.think}<span>${esc(effort ?? '默认')}</span>${ICON.caret}</button>${thinkPop}</span>`;
  for (const button of box.querySelectorAll<HTMLButtonElement>('[data-pop]')) {
    button.addEventListener('click', () => {
      const pop = button.dataset.pop as 'model' | 'think';
      openPop = openPop === pop ? null : pop;
      renderModel();
    });
  }
  for (const button of box.querySelectorAll<HTMLButtonElement>('[data-pick]')) {
    button.addEventListener('click', () => {
      const value = button.dataset.value!;
      if (button.dataset.pick === 'model') {
        // 换模型时保留思考级别；新模型没有这一档就用 medium（再没有就用它的第一档）
        const levels = effortsOf(value);
        chatModel = joinModel(value, effort && levels.includes(effort) ? effort : levels.includes('medium') ? 'medium' : levels[0]);
      } else {
        chatModel = joinModel(base, value);
      }
      openPop = null;
      renderModel();
      refreshAgent();
      void checkAgent();
    });
  }
}

/** 引用（quote.ts）：选中的文字（词、整节、「问 AI」的选区），没有时是选中的子句；在发送行左边写个简短说明，悬停看全文，× 去掉。 */
function renderQuote(): void {
  const box = $('#quoteChip');
  if (!box) return;
  const quote = pendingQuote();
  const label = shortQuote(quote ?? undefined, quotedClause() ?? undefined);
  box.innerHTML = label ? `<span class="label" title="针对 ${esc(label.full)}">${esc(label.short)}</span><button type="button" title="去掉引用">×</button>` : '';
  box.querySelector('button')?.addEventListener('click', clearQuote);
  refreshAgent();
  $<HTMLTextAreaElement>('#chatForm textarea').placeholder = quote ? '想问什么？（回车发送，Shift+回车或 Alt+回车换行）' : '要怎么改？（回车发送，Shift+回车或 Alt+回车换行）';
}

function bind(): void {
  $('.new-chat', panel()).addEventListener('click', () => {
    if (session) closeSession();
    startFreshAgentSession();
    $<HTMLTextAreaElement>('#chatForm textarea')?.focus();
  });
  $<HTMLSelectElement>('#sessionSelect').addEventListener('change', (event) => {
    const id = (event.target as HTMLSelectElement).value;
    void (id ? openSession(id) : closeSession());
  });
  const turns = turnsBox();
  turns.addEventListener('scroll', () => {
    following = turns.scrollHeight - turns.scrollTop - turns.clientHeight < 40;
    if (following) $('.to-latest', panel()).hidden = true;
  });
  $('.to-latest', panel()).addEventListener('click', () => {
    following = true;
    scrollToEnd();
  });
  const form = $<HTMLFormElement>('#chatForm');
  const textarea = $<HTMLTextAreaElement>('textarea', form);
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
    const message = textarea.value.trim();
    if (!message || !state.range || sending) return;
    void sendChat({
      message,
      quote: pendingQuote() ?? undefined,
      focus: quotedClause() ?? undefined,
      model: currentModel(),
      ...agentSessionChoice(),
    }).then(() => {
      textarea.value = '';
      resetAgentSession();
      consumeQuote();
    }, () => undefined);
  });
}

/** 发出一轮对话；失败时提示并让调用方知道（Promise 失败）。 */
function sendChat(body: { message: string; quote?: unknown; focus?: string; model?: string; sessionMode?: string; agentSessionId?: string }): Promise<void> {
  if (!state.range || sending) return Promise.reject(new Error('正在发送'));
  sending = true;
  following = true;
  return api<{ sessionId: string }>('/api/chat', {
    sessionId: session?.id, range: session?.range ?? state.range, chapter: currentChapter(), ...body,
  }).then(async ({ sessionId }) => {
    if (sessionId !== session?.id) await openSession(sessionId);
  }).catch((error: Error) => {
    toast(error.message, 'error');
    throw error;
  }).finally(() => { sending = false; });
}

/** 回答模型的问题：发回提问的那个模型会话（过了缓存期也接着用，免得丢了上下文），模型与它相同。 */
function answer(turn: Turn): void {
  if (!turn.questions?.length) return;
  openAskDialog(turn.questions, (text) => sendChat({ message: text, model: turn.model, ...(turn.agentSessionId ? { agentSessionId: turn.agentSessionId } : {}) }));
}

/** 自动弹过窗的轮次（每轮只自动弹一次，关掉后点「回答…」再开）。 */
const asked = new Set<string>();

/** 各轮里的按钮与折叠块：委托在面板上，只绑一次（setupChatPanel）。 */
function bindTurns(): void {
  panel().addEventListener('click', (event) => {
    const target = event.target as Element;
    const go = target.closest<HTMLElement>('[data-go]');
    if (go) {
      // 改动可能在别的章（模型改到会话范围外）：不在当前范围时先打开那一章
      const key = go.dataset.go!;
      dispatchEvent(new CustomEvent('bs:open-verse', { detail: { bcv: verseOfKey(key), clause: key } }));
      return;
    }
    const button = target.closest<HTMLButtonElement>('[data-act]');
    const turnId = button?.closest<HTMLElement>('[data-turn]')?.dataset.turn;
    if (!button || !turnId || !session) return;
    const turn = session.turns.find((item) => item.id === turnId);
    if (!turn) return;
    const act = button.dataset.act;
    if (act === 'answer') {
      answer(turn);
    } else if (act === 'cancel') {
      void api(`/api/sessions/${session.id}/cancel`, { turnId });
    } else if (act === 'undo') {
      // 按两下才撤销（桌面外壳里 confirm() 不一定弹得出来）
      if (!button.dataset.armed) {
        button.dataset.armed = '1';
        button.textContent = '再点一下：按改动前写回';
        setTimeout(() => { delete button.dataset.armed; button.textContent = '撤销本轮'; }, 4000);
        return;
      }
      void api(`/api/sessions/${session.id}/undo`, { turnId }).then(() => toast('已撤销本轮')).catch((error: Error) => toast(error.message, 'error'));
    }
  });
  // 折叠块（工具摘要、模型输出、分块进度、更多改动）用户点过的记下来，重画时保持。
  // 不用 toggle 事件：带 open 插入时也触发，会把跑着时自动展开的当成用户展开的
  panel().addEventListener('click', (event) => {
    const summary = (event.target as Element).closest('summary');
    const details = summary?.parentElement;
    // 思考：整个会话一起展开 / 收起，记在这个会话上
    if (details instanceof HTMLDetailsElement && details.dataset.thinking !== undefined) {
      event.preventDefault();
      setThinkingOpen(!details.open);
      return;
    }
    if (details instanceof HTMLDetailsElement && details.dataset.key && summary === details.querySelector(':scope > summary')) {
      openState.set(details.dataset.key, !details.open);
    }
  });
}

function upsertTurn(turn: Turn): void {
  if (!session) return;
  const index = session.turns.findIndex((item) => item.id === turn.id);
  const previous = index >= 0 ? session.turns[index] : undefined;
  if (index >= 0) session.turns[index] = turn; else session.turns.push(turn);
  const latest = session.turns.at(-1) === turn;
  const el = $(`article.turn[data-turn="${turn.id}"]`, panel());
  if (el) {
    // 只换这一轮，输入框里写了一半的话不丢
    el.outerHTML = turnHtml(turn, latest);
  } else if (turnsBox() && session.turns.length > 1) {
    // 新的一轮：原来的最后一轮不再是最后，它的「回答…」收起
    const before = session.turns.at(-2)!;
    const old = $(`article.turn[data-turn="${before.id}"]`, panel());
    if (old) old.outerHTML = turnHtml(before, false);
    turnsBox().insertAdjacentHTML('beforeend', turnHtml(turn, latest));
  } else {
    render();
  }
  contentGrew();
  renderStatus();
  if (turn.status !== 'running') activity.delete(turn.id);
  const finished = previous && (previous.status === 'running') !== (turn.status === 'running');
  // 一轮开始用某个模型会话、一轮结束：缓存倒计时从这一刻重新算，重新问接哪个会话
  if (finished || turn.agentSessionId !== previous?.agentSessionId) refreshAgent();
  // 模型问了问题、这一轮刚结束：弹窗请用户确认
  if (finished && awaitsAnswer(turn, latest) && !asked.has(turn.id)) {
    asked.add(turn.id);
    answer(turn);
  }
  if ((finished || turn.undone !== previous?.undone) && (turn.changes.length > 0 || turn.undone)) {
    void state.reload().then(reloadDiagram);
  }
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
    box.innerHTML = outputHtml(turn);
    // 译读的模型输出在限高的框里，框内也跟到底
    if (turn.kind === 'job') box.scrollTop = box.scrollHeight;
    contentGrew();
  });
}

/** 思考展开与否按会话记住（localStorage）。 */
const thinkingKey = (id: string) => `bs.chat.thinking.${id}`;

function setThinkingOpen(open: boolean): void {
  thinkingView.open = open;
  if (session) {
    if (open) localStorage.setItem(thinkingKey(session.id), '1');
    else localStorage.removeItem(thinkingKey(session.id));
  }
  for (const details of panel().querySelectorAll<HTMLDetailsElement>('details[data-thinking]')) details.open = open;
}

export async function openSession(id: string): Promise<void> {
  source?.close();
  session = await api<Session>(`/api/sessions/${id}`);
  thinkingView.open = localStorage.getItem(thinkingKey(id)) === '1';
  // 中途打开正在跑的会话：从记录里找出此刻在做什么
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
      const text = activityOf(event.entry);
      if (text && activity.get(event.turnId)?.text !== text) {
        activity.set(event.turnId, { text, since: Date.parse(event.entry.at) || Date.now() });
        refreshActivity(event.turnId);
      }
    },
  });
}

function closeSession(): void {
  source?.close();
  source = null;
  session = null;
  thinkingView.open = false;
  render();
}

/** 跑着那一轮末尾的「在做什么、等了几秒」重写一次。 */
function refreshActivity(turnId: string): void {
  const turn = session?.turns.find((item) => item.id === turnId);
  const el = $(`article.turn[data-turn="${turnId}"] [data-activity]`, panel());
  if (turn && el) el.outerHTML = activityHtml(turn) || '<span data-activity hidden></span>';
}

/** 信息栏右边：最后一轮的进度（转圈、秒数、取消）或用时与用量。 */
function renderStatus(): void {
  const box = document.querySelector('#turnState');
  if (box) box.innerHTML = turnStateHtml(session?.turns);
}

function tick(): void {
  for (const turn of session?.turns ?? []) {
    if (isLive(turn)) refreshActivity(turn.id);
  }
  if (session?.turns.at(-1)?.status === 'running') renderStatus();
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
  bindTurns();
  state.on('data', () => {
    if (!panel().querySelector('#chatForm')) render();
  });
  addEventListener('bs:tab', (event) => {
    const { tab, hint } = (event as CustomEvent).detail;
    if (tab === 'chat' && hint === 'focus') focusNext = true;
    // 回到对话页时再预检一次（可能刚在终端登录过）
    if (tab === 'chat') void checkAgent();
    if (tab === 'chat' && focusNext) {
      focusNext = false;
      $<HTMLTextAreaElement>('#chatForm textarea')?.focus();
    }
  });
  addEventListener('bs:quote', renderQuote);
  // 模型会话列表里改选了别的会话：模型跟着换成它的
  addEventListener('bs:chat-model', (event) => {
    chatModel = (event as CustomEvent).detail.spec;
    renderModel();
    refreshAgent();
    void checkAgent();
  });
  // 点别处收起模型、思考级别的选单
  addEventListener('click', (event) => {
    // 按事件路径判断：点选单按钮时它先重画，被点的元素已不在页面上，contains 会误判为点了别处
    const box = document.querySelector('#modelPick');
    if (openPop && box && !event.composedPath().includes(box)) {
      openPop = null;
      renderModel();
    }
  });
  addEventListener('bs:session', (event) => {
    showTab('chat');
    void openSession((event as CustomEvent).detail.id);
  });
  addEventListener('bs:range', () => {
    if (session && session.range !== state.range) closeSession();
  });
  render();
}
