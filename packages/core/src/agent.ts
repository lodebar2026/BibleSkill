/**
 * 调模型做一步工作（子句分析、翻译、结构图编辑器里的对话）：按 config.json 的 models 选 claude 或 agy。
 * scripts/run-passage.mjs（命令行）与 studio（译读、对话）共用这一份，提示词与参数只在这里拼。
 *
 * - claude：Claude Code CLI（claude -p），只带 Read 一个内置工具和工作目录 .mcp.json 里的 MCP，
 *   不加载用户级 MCP、claude.ai 连接器与 skill 列表；config.json 的 hideTools 不放进上下文。
 * - agy：经 scripts/agy-pty.py 在伪终端里跑 agy -p（agy 只有挂在 TTY 上才输出）。
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ModelSpec } from './config.js';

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

export type AgentOutput =
  | { kind: 'text'; text: string }
  /** 模型调了一个工具（只在 claude 的 stream-json 下有）。 */
  | { kind: 'tool'; name: string };

export type AgentRun = {
  workdir: string;
  spec: ModelSpec;
  /** 给 claude 的完整提示词（一般是 skillPrompt）。 */
  prompt: string;
  /** 给 agy 的提示词；agy 自己会按名字加载工作目录里的 skill，所以可以只写「用 xx skill ……」。缺省同 prompt。 */
  agyPrompt?: string;
  /** agy 加 --dangerously-skip-permissions（默认加）。 */
  skipPermissions?: boolean;
  /** claude 的输出：text 为结束时一次给出最终回答（命令行），stream-json 为逐条给出文字与工具调用（studio）。 */
  format?: 'text' | 'stream-json';
  /** claude 接着上一轮会话（--resume）。 */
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

type StreamEvent = {
  type?: string;
  session_id?: string;
  message?: { content?: Array<{ type: string; text?: string; name?: string }> };
  is_error?: boolean;
  result?: string;
};

/** claude stream-json 的一行 → 输出；记下 session_id。 */
function streamLine(line: string, emit: (output: AgentOutput) => void, state: { sessionId?: string; error?: string }): void {
  let event: StreamEvent;
  try {
    event = JSON.parse(line) as StreamEvent;
  } catch {
    if (line.trim()) emit({ kind: 'text', text: `${line}\n` });
    return;
  }
  if (event.session_id) state.sessionId = event.session_id;
  if (event.type === 'assistant') {
    for (const block of event.message?.content ?? []) {
      if (block.type === 'text' && block.text) emit({ kind: 'text', text: `${block.text}\n` });
      if (block.type === 'tool_use' && block.name) emit({ kind: 'tool', name: block.name });
    }
  }
  if (event.type === 'result' && event.is_error) state.error = event.result ?? 'claude 报错';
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
    const state: { sessionId?: string; error?: string } = {};
    const stream = run.spec.cli === 'claude' && run.format === 'stream-json';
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
      lines.forEach((line) => streamLine(line, emit, state));
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => emit({ kind: 'text', text: chunk }));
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
      if (stream && pending) streamLine(pending, emit, state);
      const failed = run.signal?.aborted ? '已取消' : state.error ?? (code !== 0 ? `退出码 ${code ?? signal}` : undefined);
      finish({ code: code ?? 1, sessionId: state.sessionId, error: failed });
    });
  });
}
