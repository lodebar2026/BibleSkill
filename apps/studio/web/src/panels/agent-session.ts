/**
 * 对话信息栏（输入框上方）里的「模型会话」：只在这一轮接着某个模型会话（ACP session）时显示：一个按钮选接着哪个；
 * 旁边是缓存信息（只是信息）：接着的会话用钟形图标写提示词缓存还剩多久（倒计时，最后一分钟变黄），过期的换带斜线的红色图标。这一轮新开时整块不显示（新开在「对话」页顶部）。
 * 服务端按选中的文字 / 子句、当前打开的章挑做过这几节的最近一个会话，过了缓存期默认新开（server/src/agent-sessions.ts）。
 * 点它展开列表，可以改为接着别的会话或回到自动；新开在「对话」页顶部的「新开」按钮（chat.ts）；发出一轮后回到自动。自动接着的会话缓存到期时重新问一次（变成新开）。
 */
import { modelName } from '@bs/core/model-name';
import { api } from '../api.js';
import { $, esc, time } from '../dom.js';
import { ICON } from '../icons.js';

type View = { sessionId: string; title: string; model: string; range: string; lastUsedAt: string; expired: boolean; expiresAt?: string };
/** last：打开的对话上次用的模型会话（服务端按查询里的 last 返回）。 */
type Result = { pick?: View; reason: string; previous?: View; last?: View; others: View[] };
export type AgentSessionQuery = { range: string; chapter?: number; focus?: string; startBcv?: number; endBcv?: number; model?: string; last?: string };
/** 用户的选择：自动、新开，或指定一个会话。 */
type Choice = { mode: 'auto' } | { mode: 'new' } | { mode: 'pick'; view: View };

let result: Result | null = null;
let choice: Choice = { mode: 'auto' };
let expanded = false;
let generation = 0;
let lastQuery: AgentSessionQuery | null = null;

const box = () => $('#agentSession');

const remaining = (view: View) => (view.expiresAt ? Date.parse(view.expiresAt) - Date.now() : view.expired ? 0 : Infinity);

function countdown(ms: number): string {
  const seconds = Math.ceil(ms / 1000);
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = String(seconds % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** 缓存状态：还在（最后一分钟标黄）、已过期；按 data-expires 每秒重画。 */
function clockHtml(expiresAt: string | undefined, expired: boolean): string {
  const ms = expiresAt ? Date.parse(expiresAt) - Date.now() : expired ? 0 : Infinity;
  if (ms <= 0) return `<span class="cache-state expired" data-expires="${esc(expiresAt ?? '')}">${ICON.expired}<span>已过期</span></span>`;
  if (!Number.isFinite(ms)) return `<span class="cache-state live">${ICON.cache}</span>`;
  return `<span class="cache-state ${ms < 60_000 ? 'low' : 'live'}" data-expires="${esc(expiresAt!)}">${ICON.cache}<span>${countdown(ms)}</span></span>`;
}

const clock = (view: View) => clockHtml(view.expiresAt, view.expired);

const describe = (view: View) => `「${view.title}」${view.range} · ${modelName(view.model)} · 上次 ${time(view.lastUsedAt)}`;

/** 当前选择对应的会话（新开时没有）。 */
function current(): View | undefined {
  if (choice.mode === 'pick') return choice.view;
  if (choice.mode === 'auto') return result?.pick;
  return undefined;
}

/** 缓存信息（只是信息，不能点）：接着的会话的提示词缓存还剩多久，过期了标出。 */
function cacheHtml(view: View, note?: string): string {
  const title = note ?? `提示词缓存${view.expired ? '已过期：接着用要按全价重读上下文' : '还剩多久；过期后接着用要按全价重读上下文'}`;
  return `<span class="cache-info" title="${esc(title)}">${clock(view)}</span>`;
}

function render(): void {
  const el = box();
  if (!el) return;
  const all = result ? [result.pick, result.previous, ...result.others].filter((view): view is View => Boolean(view)) : [];
  // 这一轮新开模型会话时信息栏里不写（新开在顶部，用不着缓存信息）
  const view = current();
  if (!view) {
    expanded = false;
    // 这一轮新开，但打开的是历史对话：照样写它上次用的模型会话的缓存状态（只是信息；自己点了「新开」时不写）
    const last = choice.mode === 'auto' ? result?.last : undefined;
    el.innerHTML = last ? cacheHtml(last, `这个对话上次用的模型会话「${last.title}」：${last.expired ? '提示词缓存已过期，这一轮新开' : '这一轮不接着它'}`) : '';
    return;
  }
  const picked = choice.mode === 'pick' ? choice.view.sessionId : undefined;
  const on = (yes: boolean) => (yes ? ' on' : '');
  const options = [
    `<li><button type="button" class="link${on(choice.mode === 'auto')}" data-agent-choice="auto">自动<span class="muted">（缓存期内接着最近的，过期新开）</span></button></li>`,
    ...all.map((view) => `<li><button type="button" class="link${on(view.sessionId === picked)}" data-agent-choice="pick" data-agent-session="${esc(view.sessionId)}">接着「${esc(view.title)}」<span class="muted">${esc(view.range)} · ${esc(modelName(view.model))}</span> ${clock(view)}</button></li>`),
  ];
  el.innerHTML = `<span class="pick-wrap"><button type="button" class="chip" data-agent-toggle title="接着模型会话 ${esc(describe(view))}${choice.mode === 'pick' ? '（你选的）' : ''}；点了改为接着别的会话或回到自动">${ICON.resume}<span>接着</span>${ICON.caret}</button>${expanded ? `<ul class="pop">${options.join('')}</ul>` : ''}</span>${cacheHtml(view)}`;
  el.querySelector('[data-agent-toggle]')?.addEventListener('click', () => {
    expanded = !expanded;
    render();
  });
  for (const item of el.querySelectorAll<HTMLButtonElement>('[data-agent-choice]')) {
    item.addEventListener('click', () => {
      const mode = item.dataset.agentChoice;
      const view = all.find((entry) => entry.sessionId === item.dataset.agentSession);
      choice = mode === 'pick' && view ? { mode: 'pick', view } : mode === 'new' ? { mode: 'new' } : { mode: 'auto' };
      expanded = false;
      // 接着别的会话时，模型跟着换成那个会话的（chat.ts 听这个事件）
      if (mode === 'pick' && view) dispatchEvent(new CustomEvent('bs:chat-model', { detail: { spec: view.model } }));
      render();
    });
  }
}

/** 点别处收起列表。 */
addEventListener('click', (event) => {
  // 按事件路径判断：点按钮时按钮自己先重画，被点的元素已不在页面上，contains 会误判为点了别处
  const el = box();
  if (expanded && el && !event.composedPath().includes(el)) {
    expanded = false;
    render();
  }
});

/** 每秒：倒计时走一格；自动接着的会话到期了，重新问服务端（变成新开）。 */
function tick(): void {
  const el = box();
  if (!el) return;
  for (const span of el.querySelectorAll<HTMLElement>('[data-expires]')) {
    if (span.dataset.expires) span.outerHTML = clockHtml(span.dataset.expires, false);
  }
  const view = choice.mode === 'auto' ? result?.pick : undefined;
  if (view && remaining(view) <= 0 && !view.expired && lastQuery) {
    view.expired = true;
    void refreshAgentSession(lastQuery);
  }
}

setInterval(tick, 1000);

/** 选中的内容、模型变了时重新问服务端这一轮会用哪个会话。 */
export async function refreshAgentSession(query: AgentSessionQuery): Promise<void> {
  lastQuery = query;
  const mine = ++generation;
  const params = new URLSearchParams(Object.entries(query).filter(([, value]) => value !== undefined && value !== '').map(([key, value]) => [key, String(value)]));
  const next = await api<Result>(`/api/agent-sessions?${params}`).catch(() => null);
  if (mine !== generation) return;
  result = next;
  if (choice.mode === 'pick' && query.model && !query.model.startsWith(`${choice.view.model.split(':')[0]}:`)) choice = { mode: 'auto' };
  render();
}

/** 发送时带上的选择。 */
export function agentSessionChoice(): { sessionMode?: 'new'; agentSessionId?: string } {
  if (choice.mode === 'new') return { sessionMode: 'new' };
  if (choice.mode === 'pick') return { agentSessionId: choice.view.sessionId };
  return {};
}

/** 发出一轮后回到自动（下一轮会接着刚用的会话）。 */
/** 顶部「新开」：这一轮新开模型会话（不带之前的上下文）。 */
export function startFreshAgentSession(): void {
  choice = { mode: 'new' };
  expanded = false;
  render();
}

export function resetAgentSession(): void {
  choice = { mode: 'auto' };
  expanded = false;
}
