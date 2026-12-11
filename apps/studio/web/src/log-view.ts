/**
 * 一轮的完整记录（盖在结构图上显示，宽一些好看长内容）：发给模型的提示词、模型的文字与思考、
 * 每次工具调用的参数与结果（点开才渲染，太长的先显示前一段）、用量。跑着的那一轮实时追加。
 */
import { renderMarkdown } from '@bs/core/markdown';
import { modelName } from '@bs/core/model-name';
import { toolArgsSummary, toolLabel, toolRawName, unwrapToolCall } from '@bs/core/tool-call';
import { api } from './api.js';
import { $, esc } from './dom.js';

export type Usage = { input?: number; output?: number; cacheRead?: number; thinking?: number; seconds?: number; costUsd?: number };
type Base = { at: string; step?: string };
export type LogEntry = Base & (
  | { kind: 'text' | 'thinking' | 'log'; text: string }
  | { kind: 'init'; model?: string; tools?: string[] }
  | { kind: 'tool'; id: string; name: string; input?: unknown }
  | { kind: 'tool-result'; id: string; output: string; error?: boolean; seconds?: number }
  | { kind: 'usage'; usage: Usage }
  | { kind: 'prompt'; text: string; model: string }
  | { kind: 'step'; task: string; model?: string; range?: string }
);
type ToolResult = Extract<LogEntry, { kind: 'tool-result' }>;

const STEP: Record<string, string> = { analyze: '分析', translate: '翻译', compare: '对照纠错', diagram: '结构图' };
const PREVIEW = 20_000;

let current: { sessionId: string; turnId: string; start: number; last?: LogEntry; lastEl?: HTMLElement } | null = null;
const inputs = new Map<string, unknown>();
const results = new Map<string, ToolResult>();
const prompts: string[] = [];
/** 显示成 Markdown 的文字块的原文（分段到达时接着拼）。 */
const mdText = new WeakMap<HTMLElement, string>();

const view = () => $('#logView');
const list = () => $('#logEntries');
const count = (text: string) => `${text.length.toLocaleString()} 字`;

export const tokens = (n?: number) => (n === undefined ? '' : n >= 1000 ? `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1)}k` : String(n));

export function usageText(usage?: Usage): string {
  if (!usage) return '';
  return [
    usage.input !== undefined ? `输入 ${tokens(usage.input)}` : '',
    usage.cacheRead ? `（缓存 ${tokens(usage.cacheRead)}）` : '',
    usage.output !== undefined ? ` · 输出 ${tokens(usage.output)}` : '',
    usage.thinking ? ` · 思考 ${tokens(usage.thinking)}` : '',
    usage.costUsd ? ` · $${usage.costUsd.toFixed(2)}` : '',
  ].join('');
}

function elapsed(at: string): string {
  if (!current) return '';
  const seconds = Math.max(0, Math.round((Date.parse(at) - current.start) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** 长内容先放前一段，点「显示全部」再放全文。 */
function longPre(text: string, cls = ''): string {
  if (text.length <= PREVIEW) return `<pre class="${cls}">${esc(text)}</pre>`;
  const index = prompts.push(text) - 1;
  return `<pre class="${cls}">${esc(text.slice(0, PREVIEW))}</pre><button type="button" class="link" data-full="${index}">显示全部（${count(text)}）</button>`;
}

function resultState(result?: ToolResult): string {
  if (!result) return '<span class="state running">进行中…</span>';
  return `<span class="state ${result.error ? 'error' : 'ok'}">${result.error ? '✗ 出错' : '✓'}${result.seconds !== undefined ? ` ${result.seconds.toFixed(1)} 秒` : ''} · ${count(result.output)}</span>`;
}

function entryHtml(entry: LogEntry): string {
  const at = `<span class="at">${elapsed(entry.at)}</span>`;
  switch (entry.kind) {
    case 'step':
      return `<h3 class="log-step">${at}${entry.range ? `${esc(entry.range)} ` : ''}${esc(STEP[entry.task] ?? entry.task)}${entry.model ? ` · ${esc(modelName(entry.model))}` : ''}</h3>`;
    case 'prompt': {
      const index = prompts.push(entry.text) - 1;
      return `<details class="log-item log-prompt" data-lazy="${index}"><summary>${at}<b>输入</b> 发给 ${esc(modelName(entry.model))} 的提示词 · ${count(entry.text)}</summary><div class="body"></div></details>`;
    }
    case 'init':
      return `<details class="log-item"><summary>${at}开始${entry.model ? ` · ${esc(modelName(entry.model))}` : ''} · 可用工具 ${entry.tools?.length ?? 0} 个</summary><pre>${esc((entry.tools ?? []).join('\n'))}</pre></details>`;
    case 'thinking':
      return `<div class="log-item log-thinking">${at}<span class="label">思考</span><div class="md" data-md>${renderMarkdown(entry.text)}</div></div>`;
    case 'text':
      return `<div class="log-item log-text">${at}<div class="md" data-md>${renderMarkdown(entry.text)}</div></div>`;
    case 'log':
      return `<div class="log-item log-raw">${at}<pre data-text>${esc(entry.text)}</pre></div>`;
    case 'tool': {
      // 旧记录里 agy 的调用还包在 call_mcp_tool 里
      const call = unwrapToolCall(entry.name, entry.input);
      return `<details class="log-item log-tool" data-tool="${esc(entry.id)}"><summary>${at}⚙ <b title="${esc(toolRawName(call.name))}">${esc(toolLabel(call.name))}</b> <code>${esc(toolArgsSummary(call.input, undefined, 120))}</code> ${resultState(results.get(entry.id))}</summary><div class="body"></div></details>`;
    }
    case 'tool-result':
      return $(`[data-tool="${CSS.escape(entry.id)}"]`, list()) ? '' : `<div class="log-item log-raw">${at}工具结果${longPre(entry.output)}</div>`;
    case 'usage':
      return `<p class="log-item log-usage">${at}用量：${esc(usageText(entry.usage))}${entry.usage.seconds !== undefined ? ` · 用时 ${Math.round(entry.usage.seconds)} 秒` : ''}</p>`;
  }
}

function toolBody(id: string): string {
  const input = inputs.get(id);
  const result = results.get(id);
  return `<div class="label">参数</div><pre>${esc(typeof input === 'string' ? input : JSON.stringify(input, null, 2) ?? '')}</pre>
    <div class="label">结果</div>${result ? longPre(result.output, result.error ? 'error' : '') : '<p class="muted small">还没返回。</p>'}`;
}

function add(entry: LogEntry): void {
  if (!current) return;
  if (entry.kind === 'tool') inputs.set(entry.id, unwrapToolCall(entry.name, entry.input).input);
  if (entry.kind === 'tool-result') {
    results.set(entry.id, entry);
    const tool = $(`[data-tool="${CSS.escape(entry.id)}"]`, list());
    if (tool) {
      tool.querySelector('.state')!.outerHTML = resultState(entry);
      if ((tool as HTMLDetailsElement).open) tool.querySelector('.body')!.innerHTML = toolBody(entry.id);
      return;
    }
  }
  const last = current.last;
  if (last && current.lastEl && (entry.kind === 'text' || entry.kind === 'thinking' || entry.kind === 'log') && last.kind === entry.kind && last.step === entry.step) {
    const md = current.lastEl.querySelector<HTMLElement>('[data-md]');
    if (md) {
      // 文字分段到达：攒成全文再整段重排 Markdown
      const text = (mdText.get(md) ?? '') + entry.text;
      mdText.set(md, text);
      md.innerHTML = renderMarkdown(text);
    } else {
      current.lastEl.querySelector('[data-text]')!.textContent += entry.text;
    }
  } else {
    const html = entryHtml(entry);
    if (!html) return;
    list().insertAdjacentHTML('beforeend', html);
    current.lastEl = list().lastElementChild as HTMLElement;
    const md = current.lastEl.querySelector<HTMLElement>('[data-md]');
    if (md && (entry.kind === 'text' || entry.kind === 'thinking')) mdText.set(md, entry.text);
  }
  current.last = entry;
}

function follow(): void {
  if ($<HTMLInputElement>('#logFollow').checked) list().scrollTop = list().scrollHeight;
}

/** 打开某一轮的完整记录。 */
export async function openLog(sessionId: string, turnId: string, title: string, status: string): Promise<void> {
  const entries = await api<LogEntry[]>(`/api/sessions/${sessionId}/log/${turnId}`);
  current = { sessionId, turnId, start: entries[0] ? Date.parse(entries[0].at) : Date.now() };
  inputs.clear();
  results.clear();
  prompts.length = 0;
  // 结果先收齐，工具那一行一次就能显示状态
  for (const entry of entries) if (entry.kind === 'tool-result') results.set(entry.id, entry);
  list().innerHTML = entries.length ? '' : '<p class="muted">还没有记录（这一轮是在加上完整记录之前跑的，或还在排队）。</p>';
  for (const entry of entries) add(entry);
  $('#logTitle').textContent = title;
  setLogStatus(turnId, status);
  view().hidden = false;
  follow();
}

export function closeLog(): void {
  view().hidden = true;
  current = null;
}

export const isLogOpen = (turnId?: string) => current !== null && (turnId === undefined || current.turnId === turnId);

/** 跑着的那一轮来了一条新记录。 */
export function pushLog(turnId: string, entry: LogEntry): void {
  if (!current || current.turnId !== turnId) return;
  if (!list().querySelector('.log-item, .log-step')) list().innerHTML = '';
  add(entry);
  follow();
}

export function setLogStatus(turnId: string, status: string): void {
  if (current?.turnId === turnId) $('#logStatus').textContent = status;
}

export function setupLogView(): void {
  $('#logClose').addEventListener('click', closeLog);
  addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && isLogOpen() && $('#pickBar').hidden) closeLog();
  });
  list().addEventListener('toggle', (event) => {
    const details = event.target as HTMLDetailsElement;
    if (!details.open) return;
    const body = details.querySelector('.body');
    if (!body) return;
    if (details.dataset.tool) body.innerHTML = toolBody(details.dataset.tool);
    else if (details.dataset.lazy && !body.innerHTML) body.innerHTML = longPre(prompts[Number(details.dataset.lazy)]);
  }, true);
  list().addEventListener('click', (event) => {
    const button = (event.target as Element).closest<HTMLButtonElement>('[data-full]');
    if (!button) return;
    (button.previousElementSibling as HTMLElement).textContent = prompts[Number(button.dataset.full)];
    button.remove();
  });
  // 手动往上翻时不再跟随，翻回底部再跟随
  list().addEventListener('scroll', () => {
    const atBottom = list().scrollHeight - list().scrollTop - list().clientHeight < 40;
    $<HTMLInputElement>('#logFollow').checked = atBottom;
  });
}
