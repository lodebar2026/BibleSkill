/**
 * 调模型做一步工作：提示词、claude 的工具与 MCP 配置，以及命令行（scripts/run-passage.mjs）用的纯文本调用。
 * studio（译读、对话、语法书与词典的翻译）经 ACP 调用（acp-host.ts），提示词与 claude 的工具配置也取自这里。
 *
 * - claude：Claude Code CLI（claude -p），只带 Read 一个内置工具和工作目录 .mcp.json 里的 MCP，
 *   不加载用户级 MCP、claude.ai 连接器与 skill 列表；config.json 的 hideTools 不放进上下文。
 * - agy：经 scripts/agy-pty.py 在伪终端里跑（agy 输出纯文本时只有挂在 TTY 上才输出）。
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ModelSpec } from './config.js';

/** 仓库根目录（core/dist 往上三级），agy-pty.py 在它的 scripts/ 下。 */
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

export type SkillTask = 'analyze' | 'translate' | 'compare';
/** 命令行另有 outline（整卷列大纲，不分块）；编辑器的译读只有上面三种。 */
export type AgentTask = SkillTask | 'outline';
export const TASK_SKILLS: Record<AgentTask, string> = { outline: 'bible-outline', analyze: 'bible-analyze', translate: 'bible-translate', compare: 'bible-compare' };

/** 译读一步的请求：范围、是否标出争议。 */
export function taskAsk(task: AgentTask, range: string, disputes = false): string {
  if (task === 'outline') {
    // 没有人在旁边确认：已有译文的标题只预览，不写入
    return `列大纲 ${range}：按原文通读、先定主线、再按主线定大单元与小标题、submit_outline 提交。只做这个范围，提交后就结束，不要 apply_outline。`;
  }
  const disputesAsk = disputes ? '，并标出解经争议（briefing 与提交都传 disputes: true）' : '';
  if (task === 'compare') {
    // 译读里没有人在旁边确认：只对照、提交清单，不重译
    return `对照纠错 ${range}：取 briefing、逐节判断、submit_comparison 提交（做到第 4 步取 comparison_report 为止），不要重新分析或重译。完成后用一段话总结主要差异。`;
  }
  // 结果已写入工作目录，界面会显示：收尾只要总结，不再贴子句或译文全文（省输出 token）
  return task === 'analyze'
    ? `切分 ${range}${disputesAsk}。完成后用一段话总结切分结果${disputes ? '与标为 ambiguous 的地方' : ''}，不要逐节列出子句。`
    : `翻译 ${range}${disputesAsk}。译文已写入、界面会显示，收尾时不要再贴出译文（跳过展示译文那一步）：用一段话总结${disputes ? '争议与' : ''}取舍，新增术语、带 note 的用词偏离各用一行列出（词与译法即可）。`;
}

/** 分部分列完后的最后一轮：只看全部标题，不重读原文。 */
export const outlineUnifyAsk = (book: string) => `统一 ${book} 的大纲：各部分已分别列好。build_outline_briefing 给整卷取全部大单元与标题，按 outline-task.md「统一全卷」检查，要改的几条用 submit_outline 的 patch: true 提交；都合适就不改。不要重读原文，不要 apply_outline。最后用一段话说明改了什么。`;

/** SKILL.md 去掉 frontmatter：claude 不加载 skill 列表，直接把它作提示词，也省一轮 Skill 调用。 */
const skillBody = (dir: string) => readFileSync(path.join(dir, 'SKILL.md'), 'utf8').replace(/^---\n[\s\S]*?\n---\n/, '').trim();

/** 各任务「开始前先读」、与这一块经文无关的 references（旧约分析另加句型说明）。按需读的（诗歌、争议）不在这里。 */
export function taskReferences(task: AgentTask, isOT: boolean): string[] {
  if (task === 'analyze') return ['principles.md', 'analyze-task.md', ...(isOT ? ['clause-type-guidance-hebrew.md'] : [])];
  if (task === 'translate') return ['principles.md', 'literalness.md', 'translate-task.md'];
  if (task === 'outline') return ['outline-task.md'];
  return ['compare-task.md', 'principles.md'];
}

/**
 * 跑一步的提示词：SKILL.md 与必读的 references 全文放进系统提示（追加在 Claude Code / agy 精简 agent 的系统提示后面），用户消息只写这一块的请求。
 * skillsRoot：claude 用 .claude/skills，agy 用 .agents/skills（内容相同，模型要读别的 references 时按这个目录找）。
 * 系统提示在缓存前缀里、与范围无关：同一本书连着做几块时，后面几块直接读缓存（约 0.1 倍），
 * 不像让模型自己 Read 那样每个会话重新写入缓存（1.25 倍），也省掉读文件那一轮。
 */
export function skillMessages(workdir: string, task: AgentTask, ask: string, isOT: boolean, skillsRoot = '.claude/skills'): { system: string; prompt: string } {
  const dir = path.join(workdir, skillsRoot, TASK_SKILLS[task]);
  const files = taskReferences(task, isOT).filter((file) => existsSync(path.join(dir, 'references', file)));
  const attached = files.map((file) => `<reference path="references/${file}">\n${readFileSync(path.join(dir, 'references', file), 'utf8').trim()}\n</reference>`);
  const system = [
    skillBody(dir),
    `（skill 目录：${dir}；文中 references/ 等相对路径都相对这个目录。下面已附上 ${files.map((file) => `references/${file}`).join('、')} 的全文，`
      + '不要再读这几个文件；其他 references（如诗歌、争议）按上文说的，需要时再读。）',
    ...attached,
  ].join('\n\n');
  return { system, prompt: ask };
}

function workdirConfig(workdir: string): { hideTools?: Record<string, string[]> } {
  const file = path.join(workdir, 'config.json');
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
}

export type McpServerConfig = { command: string; args?: string[]; env?: Record<string, string> };

/** 工作目录 .mcp.json 里的 MCP 服务器。 */
export function workdirMcpServers(workdir: string): Record<string, McpServerConfig> {
  return JSON.parse(readFileSync(path.join(workdir, '.mcp.json'), 'utf8')).mcpServers ?? {};
}

/** claude 能用的工具：Read 与工作目录各 MCP 服务器的全部工具；hideTools 列出的不放进上下文。 */
export function claudeToolRules(workdir: string): { allowed: string[]; hidden: string[] } {
  const allowed = [...Object.keys(workdirMcpServers(workdir)).map((name) => `mcp__${name}`), 'Read'];
  const hidden = Object.entries(workdirConfig(workdir).hideTools ?? {}).flatMap(([server, tools]) => tools.map((tool) => `mcp__${server}__${tool}`));
  return { allowed, hidden };
}

/** 整段 briefing 可能超过默认的 MCP 输出上限（约 2.5 万 token），超了会落盘、模型再分段读回或重取；tool search 关掉，MCP 工具一开始就在。 */
export function claudeEnv(base: NodeJS.ProcessEnv): Record<string, string> {
  return { ENABLE_TOOL_SEARCH: 'false', MAX_MCP_OUTPUT_TOKENS: base.MAX_MCP_OUTPUT_TOKENS ?? '80000' };
}

export type AgentUsage = { input?: number; output?: number; cacheRead?: number; thinking?: number; seconds?: number; costUsd?: number };

export type AgentOutput =
  /** 模型的文字（纯文本模式下是全部输出）。 */
  | { kind: 'text'; text: string }
  | { kind: 'thinking'; text: string }
  /** 开始：实际用的模型与可用的工具。 */
  | { kind: 'init'; model?: string; tools?: string[] }
  /** 模型调了一个工具；id 用来与结果配对。 */
  | { kind: 'tool'; id: string; name: string; input?: unknown }
  | { kind: 'tool-result'; id: string; output: string; error?: boolean; seconds?: number }
  /** 这一轮的用量（结束时）。 */
  | { kind: 'usage'; usage: AgentUsage }
  /** 模型会话的标题（claude 在头几轮后生成）。 */
  | { kind: 'title'; title: string }
  /** CLI 的其他输出（stderr 等）。 */
  | { kind: 'log'; text: string };

export type AgentRun = {
  workdir: string;
  spec: ModelSpec;
  /** 给 claude 的提示词（一般是 skillMessages 的 prompt）。 */
  prompt: string;
  /** 追加到 claude 系统提示后面的内容（skillMessages 的 system）。 */
  systemPrompt?: string;
  /** 给 agy 的提示词；agy 自己会按名字加载工作目录里的 skill，所以可以只写「用 xx skill ……」。缺省同 prompt。 */
  agyPrompt?: string;
  /** agy 加 --dangerously-skip-permissions（默认加）。 */
  skipPermissions?: boolean;
  onOutput?: (output: AgentOutput) => void;
  signal?: AbortSignal;
  env?: NodeJS.ProcessEnv;
};

export type AgentResult = { code: number; error?: string };

/** claude -p 的参数：Read + 工作目录的 MCP，关掉 tool search，MCP 工具一开始就在。 */
export function claudeArgs(run: Pick<AgentRun, 'workdir' | 'spec' | 'prompt' | 'systemPrompt'>): string[] {
  const { allowed, hidden } = claudeToolRules(run.workdir);
  return [
    '-p', run.prompt,
    ...(run.systemPrompt ? ['--append-system-prompt', run.systemPrompt] : []),
    '--model', run.spec.model, ...(run.spec.effort ? ['--effort', run.spec.effort] : []),
    '--tools', 'Read',
    '--strict-mcp-config', '--mcp-config', path.join(run.workdir, '.mcp.json'),
    '--disable-slash-commands',
    ...(hidden.length > 0 ? ['--disallowedTools', ...hidden] : []),
    '--allowedTools', ...allowed,
  ];
}

/** 跑一步，输出纯文本；取消（signal）时杀掉整个进程组。 */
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
    env = { ...baseEnv, ...claudeEnv(baseEnv) };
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
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => emit({ kind: 'text', text: chunk }));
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
      const failed = run.signal?.aborted ? '已取消' : code !== 0 ? `退出码 ${code ?? signal}` : undefined;
      finish({ code: code ?? 1, error: failed });
    });
  });
}
