/**
 * 「对话」页里一轮的显示（参考 Claude Code：突出用户的话、模型的回答、改了什么）：
 * - 用户气泡，引用只写一个简短小标签；
 * - 模型输出按段排（@bs/core/chat-output）：文字整宽显示；连续的工具调用压成一行摘要，点开逐项列出（准备步骤淡色）；
 * - 跑着的时候末尾一行转圈，写此刻在做什么、等了几秒；
 * - 有改动才有改动卡片，「撤销本轮」在卡片右上；
 * - 一轮里不放元信息：模型、思考级别、缓存、用量在输入框上方的信息栏（整个会话一行；turnStateHtml 是它的右半）。
 * 译读轮：步骤一行小标签，分块的显示进度条，模型输出照旧收起。
 */
import type { AskQuestion } from '@bs/core/ask-user';
import { parseTurnOutput, toolsSummary, type Segment } from '@bs/core/chat-output';
import { renderMarkdown } from '@bs/core/markdown';
import { modelName } from '@bs/core/model-name';
import { toolCallLine, unwrapToolCall } from '@bs/core/tool-call';
import { diffHtml } from '../diff.js';
import { clauseLabel, esc } from '../dom.js';
import { ICON } from '../icons.js';
import { sumUsage, usageBrief, usageText, type LogEntry, type Usage } from '../usage.js';
import { clauseQuoteLabel, quoteLabel, type Quote } from '../quote.js';
import { askFormHtml } from './ask-form.js';

type Change = { kind: 'clause' | 'text'; key: string; change: 'added' | 'removed' | 'changed'; before?: string; after?: string };
type Step = { task: 'analyze' | 'translate' | 'compare' | 'diagram'; model?: string; status: string; startedAt?: string; endedAt?: string; error?: string; usage?: Usage; agentSessionIds?: string[] };
type Chunk = { range: string; verses: number; analyze?: string; translate?: string; compare?: string };
export type Turn = {
  id: string; kind: 'job' | 'chat'; request: string; focus?: string; quote?: Quote; model?: string; steps?: Step[]; chunks?: Chunk[]; status: string;
  output: string; tools: string[]; usage?: Usage; startedAt?: string; endedAt?: string; error?: string; changes: Change[]; undone?: boolean; agentNote?: string;
  agentSessionId?: string; questions?: AskQuestion[];
};

const STEP = { analyze: '分析', translate: '翻译', compare: '对照纠错', diagram: '结构图' } as const;
const STATUS: Record<string, string> = { queued: '排队', running: '进行中', done: '完成', failed: '失败', cancelled: '已取消', skipped: '跳过', interrupted: '中断' };
const STEP_ICON: Record<string, string> = { queued: '○', done: '✓', failed: '✗', cancelled: '–', skipped: '–' };
/** 改动卡片里先列几处。 */
const CHANGES_SHOWN = 5;

export const isLive = (turn: Turn) => turn.status === 'running' || turn.status === 'queued';
export const statusText = (status: string) => STATUS[status] ?? status;

/** 跑着的各轮此刻在做什么（来自完整记录的最新一条），每秒刷新已等了多久。 */
export const activity = new Map<string, { text: string; since: number }>();

export function activityOf(entry: LogEntry): string | null {
  switch (entry.kind) {
    case 'step': return `${STEP[entry.task as keyof typeof STEP] ?? entry.task}开始`;
    case 'prompt': return '已发出提示词，等模型回应';
    case 'tool': {
      const call = unwrapToolCall(entry.name, entry.input);
      return toolCallLine(call.name, call.input);
    }
    case 'tool-result': return '工具已返回，等模型下一步';
    case 'thinking': return '模型在思考';
    case 'text': return '模型在写';
    default: return null;
  }
}

const spinner = '<span class="spin" aria-hidden="true"></span>';

export function activityHtml(turn: Turn): string {
  if (turn.status !== 'running') return '';
  const item = activity.get(turn.id);
  const text = item ? `${esc(item.text)}<span class="secs">${Math.round((Date.now() - item.since) / 1000)} 秒</span>` : '启动中';
  return `<p class="activity" data-activity>${spinner}<span class="what">${text}</span></p>`;
}

/** 折叠块的展开状态：用户点过的记下来（输出、状态一变就整段重画，不能丢）。 */
export const openState = new Map<string, boolean>();

const details = (key: string, fallback: boolean) => ((openState.get(key) ?? fallback) ? ' open' : '');

function toolsHtml(turn: Turn, segment: Extract<Segment, { kind: 'tools' }>, key: string, last: boolean): string {
  const errors = segment.items.some((item) => item.errors.length);
  const items = segment.items.map((item) => `<li class="${item.prep ? 'prep' : ''}">${esc(item.line)}${item.count > 1 ? `<span class="n"> ×${item.count}</span>` : ''}${item.errors.map((error) => `<div class="err">⚠ ${esc(error)}</div>`).join('')}</li>`).join('');
  // 跑着时最后一段默认展开，看得到正在调用什么
  return `<details class="tools${errors ? ' has-error' : ''}" data-key="${key}"${details(key, last && turn.status === 'running')}><summary>${esc(toolsSummary(segment.items))}</summary><ul>${items}</ul></details>`;
}

/** 思考展开与否：整个会话一个开关（chat.ts 按会话设置），点任何一段思考都展开 / 收起这个会话里的全部思考。 */
export const thinkingView = { open: false };

/** 收起时摘要里预览的一句。 */
const preview = (markdown: string) => {
  const line = markdown.replace(/[*_`#>]/g, '').replace(/\s+/g, ' ').trim();
  return line.length > 60 ? `${line.slice(0, 60)}…` : line;
};

function thinkingHtml(markdown: string): string {
  return `<details class="thinking" data-thinking${thinkingView.open ? ' open' : ''}><summary title="点了展开 / 收起本会话的全部思考"><span class="label">思考</span><span class="preview">${esc(preview(markdown))}</span></summary><div class="md">${renderMarkdown(markdown)}</div></details>`;
}

/** 模型输出按段排。 */
export function outputHtml(turn: Turn): string {
  const segments = parseTurnOutput(turn.output);
  const lastTools = segments.findLastIndex((segment) => segment.kind === 'tools');
  return segments.map((segment, index) => {
    if (segment.kind === 'text') return `<div class="md">${renderMarkdown(segment.markdown)}</div>`;
    if (segment.kind === 'section') return `<h5 class="section">${esc(segment.title)}</h5>`;
    if (segment.kind === 'notice') return `<p class="notice">⚠ ${esc(segment.text)}</p>`;
    if (segment.kind === 'thinking') return thinkingHtml(segment.markdown);
    return toolsHtml(turn, segment, `${turn.id}:tools:${index}`, index === lastTools && index === segments.length - 1);
  }).join('');
}

/** 引用的简短说明（发送行、气泡下方用）。 */
export function shortQuote(quote: Quote | undefined, clause: string | undefined): { short: string; full: string } | null {
  if (quote) return { short: quoteLabel(quote, 12), full: quoteLabel(quote, 200) };
  if (clause) return { short: clauseLabel(clause), full: clauseQuoteLabel(clause, 200) };
  return null;
}

function changesHtml(turn: Turn): string {
  // 只列看得出差别的：前后摘要一样的（只动了版本外的字段、显示不出来）不列
  const visible = turn.changes.map((change) => ({ change, diff: diffHtml(change.before, change.after, 'small') })).filter((item) => item.diff);
  if (turn.changes.length === 0) return turn.kind === 'job' && turn.status === 'done' ? '<p class="muted small">没有改动。</p>' : '';
  const label = { added: '新增', removed: '删除', changed: '改' };
  const li = ({ change, diff }: (typeof visible)[number]) => `<li><button type="button" class="link" data-go="${esc(change.key)}">${esc(clauseLabel(change.key))}</button> ${change.kind === 'text' ? '译文' : '分析'}${label[change.change]} ${diff}</li>`;
  const more = visible.slice(CHANGES_SHOWN);
  const key = `${turn.id}:changes`;
  const undo = !isLive(turn) && !turn.undone ? '<button type="button" class="link" data-act="undo">撤销本轮</button>' : '';
  return `<section class="changes${turn.undone ? ' undone' : ''}">
    <header><b>改了 ${visible.length || turn.changes.length} 处</b>${turn.undone ? '<span class="muted">（已撤销）</span>' : ''}${undo}</header>
    ${visible.length ? `<ul>${visible.slice(0, CHANGES_SHOWN).map(li).join('')}</ul>` : ''}
    ${more.length ? `<details data-key="${key}"${details(key, false)}><summary class="small">还有 ${more.length} 处</summary><ul>${more.map(li).join('')}</ul></details>` : ''}
  </section>`;
}

const seconds = (from?: string, to?: string) => (from && to ? `${Math.round((Date.parse(to) - Date.parse(from)) / 1000)} 秒` : '');

/** 不是完成、进行中的轮次在末尾标出状态（失败、已取消、排队、中断）。 */
function stateHtml(turn: Turn): string {
  return turn.status !== 'done' && turn.status !== 'running' ? `<div class="turn-state"><span class="tag ${turn.status}">${esc(statusText(turn.status))}</span></div>` : '';
}

/**
 * 信息栏右半：正在跑的一轮的进度（转圈、已跑几秒、用量、取消）或排队中；不在跑时写整个对话合计的 token（悬停看细分）。
 * 左半的模型会话（缓存倒计时）、模型、思考级别在 chat.ts / agent-session.ts。
 */
export function turnStateHtml(turns: Turn[] | undefined): string {
  const turn = turns?.at(-1);
  if (!turns || !turn) return '';
  const usage = usageBrief(turn.usage) ? `<span class="stat" title="${esc(usageText(turn.usage))}">${ICON.tokens}${esc(usageBrief(turn.usage).replace(' token', ''))}</span>` : '';
  const cancel = '<button type="button" class="link" data-act="cancel">取消</button>';
  if (turn.status === 'running') {
    const secs = turn.startedAt ? Math.max(0, Math.round((Date.now() - Date.parse(turn.startedAt)) / 1000)) : 0;
    return `<span class="turn-progress running" data-turn="${turn.id}">${spinner}<span>${secs} 秒</span>${usage}${cancel}</span>`;
  }
  if (turn.status === 'queued') return `<span class="turn-progress" data-turn="${turn.id}">排队中${cancel}</span>`;
  // 不在跑：写整个对话合计用了多少 token（打开历史对话时也看得到）
  const total = sumUsage(turns.map((item) => item.usage));
  const brief = usageBrief(total);
  return brief ? `<span class="turn-progress"><span class="stat" title="这个对话合计：${esc(usageText(total))}">${ICON.tokens}${esc(brief.replace(' token', ''))}</span></span>` : '';
}

/** 对话上次用的模型会话（对话轮记在 agentSessionId，译读记在各步的 agentSessionIds）。 */
export function lastAgentSession(turns: Turn[] | undefined): string | undefined {
  for (const turn of [...(turns ?? [])].reverse()) {
    const id = turn.agentSessionId ?? turn.steps?.flatMap((step) => step.agentSessionIds ?? []).at(-1);
    if (id) return id;
  }
  return undefined;
}

/** 译读的分块进度：进度条 + 几块做完、正在做哪块；展开看每块各步的状态。 */
function chunksHtml(turn: Turn): string {
  const chunks = turn.chunks ?? [];
  if (chunks.length < 2) return '';
  const states = (chunk: Chunk) => (['analyze', 'translate', 'compare'] as const).filter((task) => chunk[task]).map((task) => chunk[task]!);
  const finished = chunks.filter((chunk) => states(chunk).every((status) => status === 'done' || status === 'skipped'));
  const skipped = chunks.filter((chunk) => states(chunk).every((status) => status === 'skipped')).length;
  const current = chunks.find((chunk) => states(chunk).includes('running'));
  const percent = Math.round((finished.length / chunks.length) * 100);
  const summary = `<span class="bar"><i style="width:${percent}%"></i></span>${finished.length} / ${chunks.length} 块${skipped ? `<span class="muted">（${skipped} 块已做过）</span>` : ''}${current ? `<span class="muted"> · 正在做 ${esc(current.range)}</span>` : ''}`;
  const items = chunks.map((chunk) => {
    const parts = (['analyze', 'translate', 'compare'] as const).filter((task) => chunk[task]).map((task) => `<span class="${chunk[task]}">${STEP[task]}${statusText(chunk[task]!)}</span>`);
    return `<li>${esc(chunk.range)}<span class="muted">（${chunk.verses} 节）</span> ${parts.join(' · ')}</li>`;
  }).join('');
  const key = `${turn.id}:chunks`;
  return `<details class="chunks" data-key="${key}"${details(key, false)}><summary class="small">${summary}</summary><ol class="small">${items}</ol></details>`;
}

function jobHtml(turn: Turn): string {
  const steps = (turn.steps ?? []).map((step) => {
    const icon = step.status === 'running' ? spinner : `<span class="icon">${STEP_ICON[step.status] ?? ''}</span>`;
    const meta = [step.model ? modelName(step.model) : '', seconds(step.startedAt, step.endedAt)].filter(Boolean).join(' ');
    return `<span class="step ${step.status}" title="${esc(statusText(step.status))}${step.usage ? ` · ${esc(usageText(step.usage))}` : ''}">${icon}${STEP[step.task]}${meta ? `<span class="muted"> ${esc(meta)}</span>` : ''}</span>`;
  }).join('');
  const errors = (turn.steps ?? []).filter((step) => step.error).map((step) => `<p class="error small">${STEP[step.task]}：${esc(step.error)}</p>`).join('');
  const key = `${turn.id}:output`;
  const output = turn.output.trim()
    ? `<details class="output" data-key="${key}"${details(key, false)}><summary>模型输出</summary><div class="answer" data-output>${outputHtml(turn)}</div></details>`
    : '';
  return `<h4>译读 ${esc(turn.request)}</h4><div class="steps">${steps}</div>${errors}${chunksHtml(turn)}${activityHtml(turn)}${output}`;
}

const ASK_TYPE = { single: '单选', multi: '多选', yesno: '是 / 否' } as const;

/** 等用户回答：这一轮问了问题、已经结束、后面还没有别的轮次。 */
export const awaitsAnswer = (turn: Turn, latest: boolean) => Boolean(turn.questions?.length) && latest && !isLive(turn);

/** 模型的问题（ask_user）：等回答时问题表单就在这一轮里（ask-form.ts）；之后收起，回答在下一轮的气泡里。 */
function askHtml(turn: Turn, latest: boolean): string {
  const questions = turn.questions ?? [];
  if (questions.length === 0) return '';
  if (awaitsAnswer(turn, latest)) {
    return `<section class="ask-card"><header><b>等你确认${questions.length > 1 ? ` ${questions.length} 个问题` : ''}</b></header>${askFormHtml(turn.id, questions)}</section>`;
  }
  const list = `<ol>${questions.map((question) => `<li>${esc(question.question)}<span class="muted small">（${ASK_TYPE[question.type]}）</span></li>`).join('')}</ol>`;
  const key = `${turn.id}:ask`;
  return `<details class="ask-card done" data-key="${key}"${details(key, false)}><summary>问了你 ${questions.length} 个问题</summary>${list}</details>`;
}

function chatHtml(turn: Turn): string {
  const ref = shortQuote(turn.quote, turn.focus);
  return `<div class="bubble user">${esc(turn.request)}</div>${ref ? `<div class="ref" title="${esc(ref.full)}">${esc(ref.short)}</div>` : ''}
    <div class="answer" data-output>${outputHtml(turn)}</div>${activityHtml(turn)}`;
}

/** latest：会话的最后一轮（问题只在最后一轮可以回答）。 */
export function turnHtml(turn: Turn, latest = false): string {
  return `<article class="turn ${turn.kind}" data-turn="${turn.id}">${turn.kind === 'job' ? jobHtml(turn) : chatHtml(turn)}${turn.error ? `<p class="error small">${esc(turn.error)}</p>` : ''}${askHtml(turn, latest)}${changesHtml(turn)}${stateHtml(turn)}</article>`;
}
