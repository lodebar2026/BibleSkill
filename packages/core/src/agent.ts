/**
 * 调模型做一步工作（子句分析、翻译、结构图编辑器里的对话）：按 config.json 的 models 选 claude 或 agy。
 * scripts/run-passage.mjs（命令行）与 studio（译读、对话）共用这一份，提示词与参数只在这里拼。
 *
 * - claude：Claude Code CLI（claude -p），只带 Read 一个内置工具和工作目录 .mcp.json 里的 MCP，
 *   不加载用户级 MCP、claude.ai 连接器与 skill 列表；config.json 的 hideTools 不放进上下文。
 * - agy：stream-json 时直接跑 agy -p --output-format stream-json（studio）；纯文本时经 scripts/agy-pty.py
 *   在伪终端里跑（agy 输出纯文本时只有挂在 TTY 上才输出，命令行）。
 *
 * stream-json 下两者都逐条给出模型文字、工具调用（参数）与结果、用量，studio 存成每轮的完整记录。
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ModelSpec } from './config.js';
import { unwrapToolCall } from './tool-call.js';

/** 仓库根目录（core/dist 往上三级），agy-pty.py 在它的 scripts/ 下。 */
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

export type SkillTask = 'analyze' | 'translate';
export const TASK_SKILLS: Record<SkillTask, string> = { analyze: 'bible-analyze', translate: 'bible-translate' };

/** 译读一步的请求：范围、是否标出争议。 */
export function taskAsk(task: SkillTask, range: string, disputes = false): string {
  const disputesAsk = disputes ? '，并标出异文与解经争议（briefing 与提交都传 disputes: true）' : '';
  return task === 'analyze'
    ? `切分 ${range}${disputesAsk}。完成后用一段话总结切分结果${disputes ? '与标为 ambiguous 的地方' : ''}。`
    : `翻译 ${range}${disputesAsk}。完成后用一段话总结译文${disputes ? '、争议' : ''}与取舍。`;
}

/** SKILL.md 去掉 frontmatter 直接作提示词：关掉 skill 列表，也省一轮 Skill 调用。 */
export function skillPrompt(workdir: string, skill: string, ask: string): string {
  const dir = path.join(workdir, '.claude/skills', skill);
  const body = readFileSync(path.join(dir, 'SKILL.md'), 'utf8').replace(/^---\n[\s\S]*?\n---\n/, '').trim();
  return `${body}\n\n（skill 目录：${dir}；文中 references/ 等相对路径都相对这个目录。）\n\n${ask}`;
}

function workdirConfig(workdir: string): { hideTools?: Record<string, string[]> } {
  const file = path.join(workdir, 'config.json');
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
}

export type AgentUsage = { input?: number; output?: number; cacheRead?: number; thinking?: number; seconds?: number; costUsd?: number };

export type AgentOutput =
  /** 模型的文字（纯文本模式下是全部输出）。 */
  | { kind: 'text'; text: string }
  | { kind: 'thinking'; text: string }
  /** 开始：实际用的模型与可用的工具（stream-json）。 */
  | { kind: 'init'; model?: string; tools?: string[] }
  /** 模型调了一个工具；id 用来与结果配对（stream-json）。 */
  | { kind: 'tool'; id: string; name: string; input?: unknown }
  | { kind: 'tool-result'; id: string; output: string; error?: boolean; seconds?: number }
  /** 整步的用量（stream-json 结束时）。 */
  | { kind: 'usage'; usage: AgentUsage }
  /** CLI 的其他输出（stderr、不是 JSON 的行）。 */
  | { kind: 'log'; text: string };

export type AgentRun = {
  workdir: string;
  spec: ModelSpec;
  /** 给 claude 的完整提示词（一般是 skillPrompt）。 */
  prompt: string;
  /** 给 agy 的提示词；agy 自己会按名字加载工作目录里的 skill，所以可以只写「用 xx skill ……」。缺省同 prompt。 */
  agyPrompt?: string;
  /** agy 加 --dangerously-skip-permissions（默认加）。 */
  skipPermissions?: boolean;
  /** 输出：text 为纯文本（命令行），stream-json 为逐条给出文字、工具调用与结果（studio）。 */
  format?: 'text' | 'stream-json';
  /** 接着上一轮会话：claude --resume，agy（stream-json）--conversation。 */
  resume?: string;
  onOutput?: (output: AgentOutput) => void;
  signal?: AbortSignal;
  env?: NodeJS.ProcessEnv;
};

export type AgentResult = { code: number; sessionId?: string; error?: string };

/** claude -p 的参数：Read + 工作目录的 MCP，关掉 tool search，MCP 工具一开始就在。 */
export function claudeArgs(run: Pick<AgentRun, 'workdir' | 'spec' | 'prompt' | 'format' | 'resume'>): string[] {
  const mcpConfig = path.join(run.workdir, '.mcp.json');
  const mcp = JSON.parse(readFileSync(mcpConfig, 'utf8')).mcpServers ?? {};
  const allowed = [...Object.keys(mcp).map((name) => `mcp__${name}`), 'Read'];
  const hidden = Object.entries(workdirConfig(run.workdir).hideTools ?? {}).flatMap(([server, tools]) => tools.map((tool) => `mcp__${server}__${tool}`));
  return [
    '-p', run.prompt,
    '--model', run.spec.model, ...(run.spec.effort ? ['--effort', run.spec.effort] : []),
    ...(run.format === 'stream-json' ? ['--output-format', 'stream-json', '--verbose'] : []),
    ...(run.resume ? ['--resume', run.resume] : []),
    '--tools', 'Read',
    '--strict-mcp-config', '--mcp-config', mcpConfig,
    '--disable-slash-commands',
    ...(hidden.length > 0 ? ['--disallowedTools', ...hidden] : []),
    '--allowedTools', ...allowed,
  ];
}

type ParseState = { sessionId?: string; error?: string; tools: Map<string, number> };
type Emit = (output: AgentOutput) => void;

const asText = (value: unknown): string => {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    return value.map((item) => (item && typeof item === 'object' && 'text' in item ? String((item as { text: unknown }).text) : JSON.stringify(item))).join('\n');
  }
  return value === undefined || value === null ? '' : JSON.stringify(value, null, 2);
};

type ClaudeBlock = { type: string; text?: string; thinking?: string; id?: string; name?: string; input?: unknown; tool_use_id?: string; content?: unknown; is_error?: boolean };
type ClaudeEvent = {
  type?: string;
  subtype?: string;
  session_id?: string;
  model?: string;
  tools?: string[];
  message?: { content?: ClaudeBlock[] | string };
  is_error?: boolean;
  result?: string;
  duration_ms?: number;
  total_cost_usd?: number;
  usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number };
};

/** claude stream-json 的一行。 */
function claudeLine(event: ClaudeEvent, emit: Emit, state: ParseState): void {
  if (event.session_id) state.sessionId = event.session_id;
  if (event.type === 'system' && event.subtype === 'init') emit({ kind: 'init', model: event.model, tools: event.tools });
  const blocks = Array.isArray(event.message?.content) ? event.message.content : [];
  if (event.type === 'assistant') {
    for (const block of blocks) {
      if (block.type === 'text' && block.text) emit({ kind: 'text', text: `${block.text}\n` });
      if (block.type === 'thinking' && block.thinking) emit({ kind: 'thinking', text: block.thinking });
      if (block.type === 'tool_use' && block.name) emit({ kind: 'tool', id: block.id ?? block.name, name: block.name, input: block.input });
    }
  }
  if (event.type === 'user') {
    for (const block of blocks) {
      if (block.type === 'tool_result') emit({ kind: 'tool-result', id: block.tool_use_id ?? '', output: asText(block.content), error: block.is_error || undefined });
    }
  }
  if (event.type === 'result') {
    const usage = event.usage ?? {};
    emit({ kind: 'usage', usage: {
      input: (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0),
      output: usage.output_tokens, cacheRead: usage.cache_read_input_tokens,
      seconds: event.duration_ms === undefined ? undefined : event.duration_ms / 1000, costUsd: event.total_cost_usd,
    } });
    if (event.is_error) state.error = event.result ?? 'claude 报错';
  }
}

type AgyUsage = { input_tokens?: number; output_tokens?: number; thinking_tokens?: number; cache_read_tokens?: number };
type AgyEvent = {
  event?: string;
  conversation_id?: string;
  init?: { model?: string; tools?: string[] };
  step_update?: {
    step_index?: number; state?: string; step_type?: string; tool_name?: string; text_delta?: string; thinking_delta?: string;
    duration_seconds?: number; error?: unknown; tool_info?: { name?: string; parameters?: unknown; output?: unknown; error?: unknown };
  };
  result?: { status?: string; response?: string; error?: unknown; duration_seconds?: number; usage?: AgyUsage };
  error?: unknown;
};

/** agy stream-json 的一行：工具一步先 ACTIVE（带参数）后 DONE（带结果），文字按 text_delta 逐段给。 */
function agyLine(event: AgyEvent, emit: Emit, state: ParseState): void {
  if (event.conversation_id) state.sessionId = event.conversation_id;
  if (event.event === 'init') emit({ kind: 'init', model: event.init?.model, tools: event.init?.tools });
  const step = event.step_update;
  if (step) {
    if (step.text_delta) emit({ kind: 'text', text: step.text_delta });
    if (step.thinking_delta) emit({ kind: 'thinking', text: step.thinking_delta });
    if (step.step_type === 'tool') {
      const id = String(step.step_index ?? step.tool_name);
      if (!state.tools.has(id)) {
        state.tools.set(id, Date.now());
        emit({ kind: 'tool', id, ...unwrapToolCall(step.tool_info?.name ?? step.tool_name ?? '?', step.tool_info?.parameters) });
      }
      if (step.state && step.state !== 'ACTIVE' && step.state !== 'PENDING') {
        const failed = step.state !== 'DONE' || step.tool_info?.error !== undefined || step.error !== undefined;
        const output = asText(step.tool_info?.output ?? step.tool_info?.error ?? step.error ?? step.state);
        emit({ kind: 'tool-result', id, output, error: failed || undefined, seconds: step.duration_seconds });
      }
    } else if (step.state && !['ACTIVE', 'DONE', 'PENDING'].includes(step.state)) {
      emit({ kind: 'log', text: `${step.step_type ?? 'step'} ${step.state}${step.error ? `：${asText(step.error)}` : ''}\n` });
    }
  }
  if (event.event === 'result' && event.result) {
    const usage = event.result.usage ?? {};
    emit({ kind: 'usage', usage: { input: usage.input_tokens, output: usage.output_tokens, cacheRead: usage.cache_read_tokens, thinking: usage.thinking_tokens, seconds: event.result.duration_seconds } });
    if (event.result.status && event.result.status !== 'SUCCESS') {
      state.error = `agy ${event.result.status}${event.result.error ? `：${asText(event.result.error)}` : ''}`;
    }
  }
  if (event.event === 'error' || (event.error && !event.event)) state.error = `agy 报错：${asText(event.error)}`;
}

/** stream-json 的一行 → 输出；不是 JSON 的行原样给出。 */
function streamLine(line: string, cli: ModelSpec['cli'], emit: Emit, state: ParseState): void {
  let event: unknown;
  try {
    event = JSON.parse(line);
  } catch {
    if (line.trim()) {
      emit({ kind: 'log', text: `${line}\n` });
      if (line.includes('AGY_ERROR:')) state.error = line.trim();
    }
    return;
  }
  if (cli === 'claude') claudeLine(event as ClaudeEvent, emit, state); else agyLine(event as AgyEvent, emit, state);
}

/** 跑一步；取消（signal）时杀掉整个进程组。 */
export function runAgent(run: AgentRun): Promise<AgentResult> {
  const emit = run.onOutput ?? (() => {});
  const baseEnv = run.env ?? process.env;
  let command: string;
  let args: string[];
  let env: NodeJS.ProcessEnv;
  let cleanup = () => {};
  if (run.spec.cli === 'claude') {
    command = 'claude';
    args = claudeArgs(run);
    // 整段 briefing 可能超过默认的 MCP 输出上限（约 2.5 万 token），超了会落盘、模型再分段读回或重取
    env = { ...baseEnv, ENABLE_TOOL_SEARCH: 'false', MAX_MCP_OUTPUT_TOKENS: baseEnv.MAX_MCP_OUTPUT_TOKENS ?? '80000' };
  } else if (run.format === 'stream-json') {
    if (run.spec.effort) {
      emit({ kind: 'log', text: `agy 的思考级别写在模型名里（如 gemini-4-argon-high），忽略 @${run.spec.effort}\n` });
    }
    command = 'agy';
    const extra = run.skipPermissions === false ? (baseEnv.AGY_ARGS ?? '').split(/\s+/).filter(Boolean) : ['--dangerously-skip-permissions'];
    args = ['--model', run.spec.model, ...extra, '--output-format', 'stream-json', ...(run.resume ? ['--conversation', run.resume] : []), '-p', run.agyPrompt ?? run.prompt];
    env = baseEnv;
  } else {
    if (run.spec.effort) {
      emit({ kind: 'text', text: `agy 的思考级别写在模型名里（如 gemini-4-argon-high），忽略 @${run.spec.effort}\n` });
    }
    const dir = mkdtempSync(path.join(tmpdir(), 'bibleskill-run-'));
    const promptFile = path.join(dir, 'prompt.txt');
    writeFileSync(promptFile, run.agyPrompt ?? run.prompt);
    cleanup = () => rmSync(dir, { recursive: true, force: true });
    command = 'python3';
    args = [path.join(REPO_ROOT, 'scripts/agy-pty.py')];
    env = {
      ...baseEnv,
      AGY_MODEL: run.spec.model,
      AGY_PROMPT_FILE: promptFile,
      AGY_IDLE: baseEnv.AGY_IDLE ?? '150',
      AGY_HARD: baseEnv.AGY_HARD ?? '3600',
      AGY_ARGS: run.skipPermissions === false ? (baseEnv.AGY_ARGS ?? '') : '--dangerously-skip-permissions',
    };
  }
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd: run.workdir, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    const state: ParseState = { tools: new Map() };
    const stream = run.format === 'stream-json';
    let pending = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      if (!stream) {
        emit({ kind: 'text', text: chunk });
        return;
      }
      pending += chunk;
      const lines = pending.split('\n');
      pending = lines.pop() ?? '';
      lines.forEach((line) => streamLine(line, run.spec.cli, emit, state));
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => emit(stream ? { kind: 'log', text: chunk } : { kind: 'text', text: chunk }));
    const abort = () => {
      try {
        process.kill(-child.pid!, 'SIGTERM');
      } catch {
        child.kill('SIGTERM');
      }
    };
    run.signal?.addEventListener('abort', abort, { once: true });
    let settled = false;
    const finish = (result: AgentResult) => {
      if (settled) return;
      settled = true;
      run.signal?.removeEventListener('abort', abort);
      cleanup();
      resolve(result);
    };
    child.on('error', (error) => finish({ code: 127, error: `启动 ${command} 失败：${error.message}` }));
    child.on('close', (code, signal) => {
      if (stream && pending) streamLine(pending, run.spec.cli, emit, state);
      const failed = run.signal?.aborted ? '已取消' : state.error ?? (code !== 0 ? `退出码 ${code ?? signal}` : undefined);
      finish({ code: code ?? 1, sessionId: state.sessionId, error: failed });
    });
  });
}
