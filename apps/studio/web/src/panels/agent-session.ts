/**
 * 对话输入框上方的「模型会话」一行：这一轮会接着哪个模型会话（ACP session），还是新开。
 * 服务端按选中的文字 / 子句、当前打开的章挑做过这几节的最近一个会话，过了缓存期默认新开（server/src/agent-sessions.ts）。
 * 点这一行展开列表，可以改为接着别的会话或新开；发出一轮后回到自动。
 */
import { modelName } from '@bs/core/model-name';
import { api } from '../api.js';
import { $, esc, time } from '../dom.js';

type View = { sessionId: string; title: string; model: string; range: string; lastUsedAt: string; expired: boolean };
type Result = { pick?: View; reason: string; previous?: View; others: View[] };
export type AgentSessionQuery = { range: string; chapter?: number; focus?: string; startBcv?: number; endBcv?: number; model?: string };
/** 用户的选择：自动、新开，或指定一个会话。 */
type Choice = { mode: 'auto' } | { mode: 'new' } | { mode: 'pick'; view: View };

let result: Result | null = null;
let choice: Choice = { mode: 'auto' };
let expanded = false;
let generation = 0;

const box = () => $('#agentSession');

const label = (view: View) => `「${esc(view.title)}」<span class="muted">${esc(view.range)} · ${esc(modelName(view.model))} · ${esc(time(view.lastUsedAt))}${view.expired ? ' · 已过缓存期' : ''}</span>`;

function lineHtml(): string {
  if (!result) return '';
  if (choice.mode === 'new') return '新开模型会话<span class="muted">（你选的）</span>';
  if (choice.mode === 'pick') return `接着 ${label(choice.view)}`;
  if (result.pick) return `接着 ${label(result.pick)}`;
  if (result.reason === 'expired' && result.previous) return `新开模型会话<span class="muted">（${esc(result.previous.title)} ${esc(time(result.previous.lastUsedAt))} 已过缓存期）</span>`;
  return '新开模型会话';
}

function render(): void {
  const el = box();
  if (!el) return;
  const all = result ? [result.pick, result.previous, ...result.others].filter((view): view is View => Boolean(view)) : [];
  if (all.length === 0 && choice.mode === 'auto') {
    el.innerHTML = '';
    return;
  }
  const options = [
    `<li><button type="button" class="link" data-agent-choice="auto">自动<span class="muted">（缓存期内接着最近的，过期新开）</span></button></li>`,
    `<li><button type="button" class="link" data-agent-choice="new">新开模型会话</button></li>`,
    ...all.map((view) => `<li><button type="button" class="link" data-agent-choice="pick" data-agent-session="${esc(view.sessionId)}">接着 ${label(view)}</button></li>`),
  ];
  el.innerHTML = `<button type="button" class="agent-line link" data-agent-toggle title="换一个模型会话">↻ ${lineHtml()}</button>${expanded ? `<ul class="agent-list">${options.join('')}</ul>` : ''}`;
  el.querySelector('[data-agent-toggle]')?.addEventListener('click', () => {
    expanded = !expanded;
    render();
  });
  for (const button of el.querySelectorAll<HTMLButtonElement>('[data-agent-choice]')) {
    button.addEventListener('click', () => {
      const mode = button.dataset.agentChoice;
      const view = all.find((item) => item.sessionId === button.dataset.agentSession);
      choice = mode === 'pick' && view ? { mode: 'pick', view } : mode === 'new' ? { mode: 'new' } : { mode: 'auto' };
      expanded = false;
      // 接着别家的会话时，模型跟着换成那个会话的
      const select = document.querySelector<HTMLSelectElement>('#chatForm select.model');
      if (mode === 'pick' && view && select && [...select.options].some((option) => option.value === view.model)) {
        select.value = view.model;
        select.dispatchEvent(new Event('change'));
      }
      render();
    });
  }
}

/** 选中的内容、模型变了时重新问服务端这一轮会用哪个会话。 */
export async function refreshAgentSession(query: AgentSessionQuery): Promise<void> {
  const current = ++generation;
  const params = new URLSearchParams(Object.entries(query).filter(([, value]) => value !== undefined && value !== '').map(([key, value]) => [key, String(value)]));
  const next = await api<Result>(`/api/agent-sessions?${params}`).catch(() => null);
  if (current !== generation) return;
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
export function resetAgentSession(): void {
  choice = { mode: 'auto' };
  expanded = false;
}
