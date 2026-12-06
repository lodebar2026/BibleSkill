/**
 * ACP 的 session/update → studio 记录用的 AgentOutput（纯函数，测试见 acp-updates.test.ts）。
 *
 * - 文字、思考按片段给。
 * - 工具调用：claude 适配器先发 tool_call（参数可能还是空的），参数齐了再发 tool_call_update；
 *   参数齐了（或开始执行、结束）时才给出一次 tool，结束（completed / failed）时给 tool-result。
 *   工具名取 name（claude 适配器）、_meta.claudeCode.toolName，再没有就用 title；agy 的 call_mcp_tool 经 unwrapToolCall 拆开。
 * - 会话标题（session_info_update）给 title。
 * - 用量在 session/prompt 的返回里（每轮），见 promptUsage。
 */
import type { AgentOutput, AgentUsage } from './agent.js';
import { unwrapToolCall } from './tool-call.js';

type Content = { type?: string; text?: string; content?: Content };
type ToolFields = {
  toolCallId: string; name?: string | null; title?: string | null; status?: string | null;
  rawInput?: unknown; rawOutput?: unknown; content?: Content[] | null; _meta?: Record<string, unknown> | null;
};
export type AcpUpdate =
  | { sessionUpdate: 'agent_message_chunk' | 'agent_thought_chunk' | 'user_message_chunk'; content: Content }
  | ({ sessionUpdate: 'tool_call' | 'tool_call_update' } & ToolFields)
  | { sessionUpdate: 'session_info_update'; title?: string | null }
  | { sessionUpdate: string; [key: string]: unknown };

type ToolState = { name: string; input: unknown; seen: number; shown?: boolean; done?: boolean };

/** 一轮里跨更新的状态：各工具调用的名字、参数、第一次看到的时间（算耗时）。 */
export class UpdateState {
  readonly tools = new Map<string, ToolState>();
}

const hasInput = (value: unknown) => value !== undefined && value !== null && !(typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0);

function toolName(update: ToolFields): string | undefined {
  const meta = update._meta?.claudeCode as { toolName?: unknown } | undefined;
  if (update.name) return update.name;
  if (typeof meta?.toolName === 'string') return meta.toolName;
  return update.title ?? undefined;
}

function contentText(content: Content | undefined): string {
  if (!content) return '';
  if (content.type === 'text') return content.text ?? '';
  if (content.type === 'content') return contentText(content.content);
  return '';
}

/** 工具结果：rawOutput（字符串或 MCP 的 content 数组）优先，否则拼 content 里的文字。 */
function resultText(update: ToolFields): string {
  const raw = update.rawOutput;
  if (typeof raw === 'string') return raw;
  if (Array.isArray(raw)) {
    return raw.map((item) => (item && typeof item === 'object' && 'text' in item ? String((item as { text: unknown }).text) : JSON.stringify(item))).join('\n');
  }
  if (raw !== undefined && raw !== null) return JSON.stringify(raw, null, 2);
  return (update.content ?? []).map(contentText).filter(Boolean).join('\n') || (update.status ?? '');
}

export function updateOutputs(update: AcpUpdate, state: UpdateState, now = Date.now()): AgentOutput[] {
  switch (update.sessionUpdate) {
    case 'agent_message_chunk': {
      const text = contentText((update as { content: Content }).content);
      return text ? [{ kind: 'text', text }] : [];
    }
    case 'agent_thought_chunk': {
      const text = contentText((update as { content: Content }).content);
      return text ? [{ kind: 'thinking', text }] : [];
    }
    case 'session_info_update': {
      const title = (update as { title?: string | null }).title?.trim();
      return title ? [{ kind: 'title', title }] : [];
    }
    case 'tool_call':
    case 'tool_call_update':
      return toolOutputs(update as ToolFields & { sessionUpdate: string }, state, now);
    default:
      return [];
  }
}

function toolOutputs(update: ToolFields & { sessionUpdate: string }, state: UpdateState, now: number): AgentOutput[] {
  const id = update.toolCallId;
  const tool = state.tools.get(id) ?? { name: '?', input: undefined, seen: now };
  state.tools.set(id, tool);
  const name = toolName(update);
  if (name && (tool.name === '?' || update.sessionUpdate === 'tool_call')) tool.name = name;
  if (hasInput(update.rawInput)) tool.input = update.rawInput;
  const outputs: AgentOutput[] = [];
  const finished = update.status === 'completed' || update.status === 'failed';
  if (!tool.shown && (hasInput(update.rawInput) || update.status === 'in_progress' || finished)) {
    tool.shown = true;
    outputs.push({ kind: 'tool', id, ...unwrapToolCall(tool.name, tool.input) });
  }
  if (finished && !tool.done) {
    tool.done = true;
    outputs.push({ kind: 'tool-result', id, output: resultText(update), error: update.status === 'failed' || undefined, seconds: (now - tool.seen) / 1000 });
  }
  return outputs;
}

type AcpUsage = { inputTokens?: number; outputTokens?: number; cachedReadTokens?: number | null; cachedWriteTokens?: number | null; thoughtTokens?: number | null };

/** session/prompt 返回的用量 → AgentUsage；input 含缓存读写（与 claude 的口径一致）。 */
export function promptUsage(usage: AcpUsage | null | undefined, seconds: number): AgentUsage {
  if (!usage) return { seconds };
  const input = (usage.inputTokens ?? 0) + (usage.cachedReadTokens ?? 0) + (usage.cachedWriteTokens ?? 0);
  return {
    input, output: usage.outputTokens,
    ...(usage.cachedReadTokens ? { cacheRead: usage.cachedReadTokens } : {}),
    ...(usage.thoughtTokens ? { thinking: usage.thoughtTokens } : {}),
    seconds,
  };
}
