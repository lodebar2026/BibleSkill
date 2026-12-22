/**
 * 两家 ACP agent 怎么启动、session 怎么配置（acp-host.ts 用）。
 *
 * - claude：@agentclientprotocol/claude-agent-acp 适配器（Claude Agent SDK）。PATH 上有 claude 时用本机的 Claude Code（CLAUDE_CODE_EXECUTABLE），
 *   登录与版本都跟本机一致。session 的配置经 _meta.claudeCode.options 交给 Claude Code，与 claudeArgs 相同：只带 Read 与工作目录
 *   .mcp.json 的 MCP，不加载用户级设置、MCP 与 skill；hideTools 列出的工具不放进上下文。
 * - agy：agy acp --dangerously-skip-permissions；MCP 与 skill 由 agy 按工作目录自己的配置加载。
 *   工作目录装了 .agents/agents/bibleskill/agent.md（install.sh）时加 --agent bibleskill：不要 agy 自带的系统提示与内置工具
 *   （excludeDefaultComponents，只留 read_file），每次请求的底量从约 15–18k 降到约 5.5k；这样 agy 也不列 skill，
 *   译读把 skill 经系统提示交给模型（agent.ts 的 skillMessages），对话的开场说明写了 skill 的路径。
 *   agy 不认 ACP 的 systemPrompt 字段，追加的系统提示放 _meta.antigravity.systemPrompt.append。
 *
 * 用途 text（语法书、词典的翻译）只要文字：claude 不带任何工具与 MCP，系统提示整个换成给定的（override）；agy 只能追加（append）。
 * 测试用 BS_ACP_CLAUDE / BS_ACP_AGY 换成假的 agent 命令（整行，空格分隔）。
 */
import { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { claudeEnv, claudeToolRules, workdirMcpServers } from './agent.js';
import type { ModelSpec } from './config.js';

export type AgentCli = ModelSpec['cli'];
export type SessionPurpose = 'work' | 'text';
export type AgentLaunch = { command: string; args: string[]; env: NodeJS.ProcessEnv };

/** PATH 里的可执行文件（绝对路径）；找不到返回 undefined。 */
export function which(command: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (path.isAbsolute(command)) return existsSync(command) ? command : undefined;
  for (const dir of (env.PATH ?? '').split(path.delimiter)) {
    const file = path.join(dir, command);
    if (dir && existsSync(file)) return file;
  }
  return undefined;
}

function claudeAdapterBin(): string {
  const require = createRequire(import.meta.url);
  return path.join(path.dirname(require.resolve('@agentclientprotocol/claude-agent-acp/package.json')), 'dist/index.js');
}

/** agy 用的精简 agent 名；agy 按 agent.md 里的 name 找（不看目录名），两处要一致，对不上时只在日志里记一句就改用默认 agent（apps/studio/server/src/prompts/agy-agent.md，install.sh 装进工作目录）。 */
export const AGY_AGENT = 'bibleskill';
export const agyAgentFile = (workdir: string, name: string) => path.join(workdir, '.agents', 'agents', name, 'agent.md');

/** agent：agy 用哪个自定义 agent（--agent）；claude 不用。 */
export function agentLaunch(cli: AgentCli, env: NodeJS.ProcessEnv, agent?: string): AgentLaunch {
  const override = cli === 'claude' ? env.BS_ACP_CLAUDE : env.BS_ACP_AGY;
  if (override) {
    const [command, ...args] = override.split(/\s+/).filter(Boolean);
    return { command, args: cli === 'agy' && agent ? [...args, '--agent', agent] : args, env };
  }
  if (cli === 'agy') return { command: 'agy', args: ['acp', '--dangerously-skip-permissions', ...(agent ? ['--agent', agent] : [])], env };
  const claude = env.CLAUDE_CODE_EXECUTABLE ?? which('claude', env);
  return {
    command: process.execPath,
    args: [claudeAdapterBin()],
    env: { ...env, ...(claude ? { CLAUDE_CODE_EXECUTABLE: realpathSync(claude) } : {}) },
  };
}

type McpServer =
  | { name: string; command: string; args: string[]; env: Array<{ name: string; value: string }> }
  | { type: 'http' | 'sse'; name: string; url: string; headers: Array<{ name: string; value: string }> };

/** 本项目的 MCP 服务器名（install.sh 写进工作目录各配置）。 */
export const BIBLESKILL_SERVER = 'bibleskill';

/** 工作目录 .mcp.json → ACP 的 mcpServers（stdio 的命令要绝对路径）。 */
export function acpMcpServers(workdir: string, env: NodeJS.ProcessEnv): McpServer[] {
  return Object.entries(workdirMcpServers(workdir)).map(([name, server]) => {
    const entry = server as { type?: string; url?: string; headers?: Record<string, string>; command?: string; args?: string[]; env?: Record<string, string> };
    if (entry.url) {
      return { type: entry.type === 'sse' ? 'sse' : 'http', name, url: entry.url, headers: Object.entries(entry.headers ?? {}).map(([key, value]) => ({ name: key, value })) };
    }
    const command = entry.command ?? '';
    return {
      name,
      command: which(command, env) ?? command,
      args: entry.args ?? [],
      env: Object.entries(entry.env ?? {}).map(([key, value]) => ({ name: key, value })),
    };
  });
}

/** Claude Code 主对话的提示词缓存期（CLAUDE_CODE_PROMPT_CACHE_TTL）。 */
export type CacheTtl = '5m' | '1h';
export const cacheTtlMinutes = (ttl: CacheTtl) => (ttl === '1h' ? 60 : 5);
export const isCacheTtl = (value: unknown): value is CacheTtl => value === '5m' || value === '1h';

/** cacheTtl：显式告诉 Claude Code 用哪种缓存期，与 studio 判断会话是否过期用的期限一致。 */
export type SessionOptions = { purpose?: SessionPurpose; systemPrompt?: string; cacheTtl?: CacheTtl };

/** session/new（与 session/resume）的参数。 */
export function sessionRequest(cli: AgentCli, workdir: string, spec: ModelSpec, options: SessionOptions, env: NodeJS.ProcessEnv) {
  const text = options.purpose === 'text';
  const systemPrompt = options.systemPrompt
    ? { mode: cli === 'claude' && text ? 'override' as const : 'append' as const, content: [{ type: 'text' as const, text: options.systemPrompt }] }
    : undefined;
  if (cli === 'agy') {
    // bibleskill 在开会话时直接交给 agy：工作目录 .agents/mcp_config.json 里的 MCP 是懒加载的，刚启动的进程第一次提问时常常还没挂上，
    // 模型就说「没有 bibleskill 工具」；经 ACP 传的在开会话时就连上。扩展服务器照旧走工作目录配置（那里的 disabledTools 经 ACP 带不过去）
    // BS_EAGER_TOOLS：常用工具声明为预先载入（见 mcp-server 的 EAGER），省掉模型第一次用时先读工具定义的那一轮
    const mcpServers = text ? [] : acpMcpServers(workdir, env).filter((server) => server.name === BIBLESKILL_SERVER)
      .map((server) => ('command' in server ? { ...server, env: [...server.env, { name: 'BS_EAGER_TOOLS', value: '1' }] } : server));
    return { cwd: workdir, mcpServers, ...(options.systemPrompt ? { _meta: { antigravity: { systemPrompt: { append: options.systemPrompt } } } } : {}) };
  }
  const { allowed, hidden } = claudeToolRules(workdir);
  const claudeOptions = text
    ? { tools: [], strictMcpConfig: true, settingSources: [] }
    : { tools: ['Read'], strictMcpConfig: true, settingSources: [], allowedTools: allowed, ...(hidden.length > 0 ? { disallowedTools: hidden } : {}) };
  return {
    cwd: workdir,
    mcpServers: text ? [] : acpMcpServers(workdir, env),
    ...(systemPrompt ? { systemPrompt } : {}),
    _meta: { claudeCode: { options: { ...claudeOptions, model: spec.model, ...(spec.effort ? { effort: spec.effort } : {}), env: { ...claudeEnv(env), ...(options.cacheTtl ? { CLAUDE_CODE_PROMPT_CACHE_TTL: options.cacheTtl } : {}) } } } },
  };
}
