/**
 * ACP 客户端：每个工作目录、每家（claude / agy）一个常驻 agent 进程，用到时再启动，一个进程里开多个 session。
 * agy 用工作目录里装的精简 agent（acp-agents.ts 的 AGY_AGENT；没装时用 agy 默认的）。
 *
 * - open：给了 sessionId 时接着那个 session（本进程里没有就 session/resume），接不上就新开；返回实际用的 sessionId 与是否接上。
 * - prompt：发一轮，更新（文字、思考、工具调用、标题）经 acp-updates.ts 转成 AgentOutput 逐条给出，结束时给用量；signal 取消时发 session/cancel。
 * - 权限请求一律允许：能用的工具在 session 配置里已经限定（acp-agents.ts）。
 * - agent 进程退出时，跑着的一轮报错，下次用到时重启（session 再 resume）。空闲一段时间后关掉进程。
 * - claude 的提示词缓存期：给了 claudeCacheTtl 就用它；否则按登录方式（auth/status）：Claude 订阅 1 小时，API key 等 5 分钟
 *   （与 Claude Code 自动选的一致），并显式传给 Claude Code（CLAUDE_CODE_PROMPT_CACHE_TTL），studio 判断会话过期用同一个期限。
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { Readable, Writable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { client, ndJsonStream, type ClientConnection } from '@agentclientprotocol/sdk/unstable';
import type { AgentOutput } from './agent.js';
import { existsSync } from 'node:fs';
import { AGY_AGENT, agentLaunch, agyAgentFile, isCacheTtl, sessionRequest, type AgentCli, type CacheTtl, type SessionOptions } from './acp-agents.js';
import { promptUsage, updateOutputs, UpdateState, type AcpUpdate } from './acp-updates.js';
import type { ModelSpec } from './config.js';

const IDLE_MS = 30 * 60 * 1000;
const STDERR_TAIL = 2000;
const AUTH_TIMEOUT_MS = 15_000;

type ConfigOption = { id: string; category?: string | null; currentValue?: unknown; options?: Array<{ value?: string } | { options?: Array<{ value?: string }> }> };
type SessionSetup = { configOptions?: ConfigOption[] | null; models?: { currentModelId?: string; availableModels?: Array<{ modelId: string }> } | null };

type LiveSession = { spec: ModelSpec; setup: SessionSetup; listener?: (update: AcpUpdate) => void };

type Agent = {
  cli: AgentCli;
  child: ChildProcess;
  connection: ClientConnection;
  sessions: Map<string, LiveSession>;
  canResume: boolean;
  canLoad: boolean;
  canClose: boolean;
  active: number;
  idle?: NodeJS.Timeout;
  /** 进程退出时 reject（已经接了 catch，跑着的一轮与它 race）。 */
  exited: Promise<never>;
};

export type OpenRequest = { spec: ModelSpec; sessionId?: string } & Omit<SessionOptions, 'cacheTtl'>;
export type AcpHostOptions = { claudeCacheTtl?: CacheTtl };

type AuthAccount = { active?: boolean; _meta?: { claudeCode?: { kind?: string } } };
export type OpenResult = { sessionId: string; continued: boolean };
export type PromptRun = { sessionId: string; text: string; onOutput?: (output: AgentOutput) => void; signal?: AbortSignal };
export type PromptResult = { stopReason: string };

const values = (option: ConfigOption): string[] => (option.options ?? []).flatMap((item) => ('options' in item ? (item.options ?? []).map((sub) => sub.value ?? '') : [('value' in item ? item.value : undefined) ?? '']));

export class AcpHost {
  private readonly agents = new Map<AgentCli, Promise<Agent>>();
  private readonly owner = new Map<string, AgentCli>();
  private claudeTtl: Promise<CacheTtl | undefined> | undefined;

  constructor(private readonly workdir: string, private readonly env: NodeJS.ProcessEnv = process.env, private readonly options: AcpHostOptions = {}) {}

  /**
   * 这家的提示词缓存期；agy（Gemini 的隐式缓存没有承诺的期限）与问不出登录方式时为 undefined。
   * claude 第一次问时会启动它的 agent 进程。
   */
  cacheTtl(cli: AgentCli): Promise<CacheTtl | undefined> {
    if (cli !== 'claude') return Promise.resolve(undefined);
    if (this.options.claudeCacheTtl) return Promise.resolve(this.options.claudeCacheTtl);
    if (isCacheTtl(this.env.CLAUDE_CODE_PROMPT_CACHE_TTL)) return Promise.resolve(this.env.CLAUDE_CODE_PROMPT_CACHE_TTL);
    this.claudeTtl ??= this.probeClaudeTtl().then((ttl) => {
      if (!ttl) this.claudeTtl = undefined;
      return ttl;
    });
    return this.claudeTtl;
  }

  /** 问适配器 claude 用的是哪种登录：订阅（account）1 小时，其余（API key、云平台、网关）5 分钟。 */
  private async probeClaudeTtl(): Promise<CacheTtl | undefined> {
    const agent = await this.agent('claude');
    const timeout = delay(AUTH_TIMEOUT_MS, undefined, { ref: false });
    const status = await Promise.race([
      agent.connection.agent.request<{ accounts?: AuthAccount[] }>('auth/status', {}).catch(() => undefined),
      timeout,
    ]);
    const accounts = status?.accounts ?? [];
    const kind = (accounts.find((item) => item.active) ?? accounts[0])?._meta?.claudeCode?.kind;
    if (!kind) return undefined;
    return kind === 'account' ? '1h' : '5m';
  }

  private agent(cli: AgentCli): Promise<Agent> {
    let agent = this.agents.get(cli);
    if (!agent) {
      agent = this.start(cli);
      this.agents.set(cli, agent);
      agent.catch(() => this.agents.delete(cli));
    }
    return agent;
  }

  private async start(cli: AgentCli): Promise<Agent> {
    const launch = agentLaunch(cli, this.env, cli === 'agy' && existsSync(agyAgentFile(this.workdir, AGY_AGENT)) ? AGY_AGENT : undefined);
    const child = spawn(launch.command, launch.args, { cwd: this.workdir, env: launch.env, stdio: ['pipe', 'pipe', 'pipe'] });
    const sessions = new Map<string, LiveSession>();
    const app = client({ name: 'bibleskill-studio' })
      .onNotification('session/update', ({ params }) => {
        sessions.get(params.sessionId)?.listener?.(params.update as AcpUpdate);
      })
      .onNotification('*', () => {})
      .onRequest('session/request_permission', ({ params }) => {
        const option = params.options.find((item) => item.kind === 'allow_once') ?? params.options.find((item) => item.kind.startsWith('allow')) ?? params.options[0];
        return option ? { outcome: { outcome: 'selected', optionId: option.optionId } } : { outcome: { outcome: 'cancelled' } };
      });
    const stream = ndJsonStream(Writable.toWeb(child.stdin!) as WritableStream<Uint8Array>, Readable.toWeb(child.stdout!) as ReadableStream<Uint8Array>);
    const connection = app.connect(stream);
    let stderr = '';
    child.stderr!.setEncoding('utf8');
    child.stderr!.on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-STDERR_TAIL); });
    const exited = new Promise<never>((_, reject) => {
      child.on('error', (error) => reject(new Error(`启动 ${cli} 的 ACP agent 失败：${error.message}`)));
      child.on('exit', (code, signal) => reject(new Error(`${cli} 的 ACP agent 退出了（${code ?? signal}）${stderr ? `：${stderr.trim().slice(-500)}` : ''}`)));
    });
    const agent: Agent = { cli, child, connection, sessions, canResume: false, canLoad: false, canClose: false, active: 0, exited };
    exited.catch(() => {
      connection.close();
      for (const id of sessions.keys()) this.owner.delete(id);
      if (this.agents.get(cli) && agent.child === child) this.agents.delete(cli);
      clearTimeout(agent.idle);
    });
    const init = await Promise.race([
      connection.agent.request('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false } }),
      exited,
    ]);
    const caps = init.agentCapabilities?.sessionCapabilities;
    agent.canResume = Boolean(caps?.resume);
    agent.canLoad = Boolean(init.agentCapabilities?.loadSession);
    agent.canClose = Boolean(caps?.close);
    this.touch(agent);
    return agent;
  }

  /** 空闲计时：没有在跑的一轮时开始计，到时关掉进程。 */
  private touch(agent: Agent): void {
    clearTimeout(agent.idle);
    if (agent.active === 0) {
      agent.idle = setTimeout(() => this.stop(agent), IDLE_MS);
      agent.idle.unref();
    }
  }

  private stop(agent: Agent): void {
    if (this.agents.has(agent.cli)) this.agents.delete(agent.cli);
    for (const id of agent.sessions.keys()) this.owner.delete(id);
    agent.connection.close();
    agent.child.kill('SIGTERM');
  }

  /** 接着给定的 session（必要时 resume），接不上或没给就新开。 */
  async open(request: OpenRequest): Promise<OpenResult> {
    const agent = await this.agent(request.spec.cli);
    if (request.sessionId) {
      const live = agent.sessions.get(request.sessionId) ?? await this.resume(agent, request).catch(() => undefined);
      if (live && await this.useModel(agent, request.sessionId, live, request.spec).then(() => true, () => false)) {
        return { sessionId: request.sessionId, continued: true };
      }
    }
    const params = sessionRequest(agent.cli, this.workdir, request.spec, { ...request, cacheTtl: await this.cacheTtl(agent.cli) }, this.env);
    const created = await agent.connection.agent.request('session/new', params as never) as { sessionId: string } & SessionSetup;
    const live: LiveSession = { spec: request.spec, setup: created };
    agent.sessions.set(created.sessionId, live);
    this.owner.set(created.sessionId, agent.cli);
    await this.useModel(agent, created.sessionId, live, request.spec);
    return { sessionId: created.sessionId, continued: false };
  }

  private async resume(agent: Agent, request: OpenRequest): Promise<LiveSession | undefined> {
    const sessionId = request.sessionId!;
    const params = { sessionId, ...sessionRequest(agent.cli, this.workdir, request.spec, { ...request, cacheTtl: await this.cacheTtl(agent.cli) }, this.env) };
    let setup: SessionSetup;
    if (agent.canResume) {
      setup = await agent.connection.agent.request('session/resume', params as never) as SessionSetup;
    } else if (agent.canLoad) {
      // load 会把历史重放成 session/update：此时还没有 listener，重放的更新直接丢掉
      agent.sessions.set(sessionId, { spec: request.spec, setup: {} });
      setup = await agent.connection.agent.request('session/load', params as never) as SessionSetup ?? {};
    } else {
      return undefined;
    }
    const live: LiveSession = { spec: { ...request.spec, model: '', effort: undefined }, setup: setup ?? {} };
    agent.sessions.set(sessionId, live);
    this.owner.set(sessionId, agent.cli);
    return live;
  }

  /** 切到 spec 的模型与思考级别：claude 用 config option（model / effort），agy 用 session/set_model。 */
  private async useModel(agent: Agent, sessionId: string, live: LiveSession, spec: ModelSpec): Promise<void> {
    const request = agent.connection.agent;
    if (agent.cli === 'agy') {
      if (live.setup.models?.currentModelId !== spec.model) {
        await request.request('session/set_model', { sessionId, modelId: spec.model });
        live.setup.models = { ...live.setup.models, currentModelId: spec.model };
      }
    } else if (live.spec.model !== spec.model || live.spec.effort !== spec.effort) {
      // 新开的 session 已经按 _meta 的 model / effort 起了（live.spec 相同，不进这里）；接着用旧 session 时才切。
      // resume 时 _meta 也带了 model / effort（live.spec.model 为空）：选项里没有这个值（如写的是完整模型 id）就信 _meta，不报错
      const resumed = !live.spec.model;
      const set = async (category: string, value: string) => {
        const option = (live.setup.configOptions ?? []).find((item) => item.category === category || item.id === category);
        if (!option || option.currentValue === value) return;
        if (!values(option).includes(value)) {
          if (resumed) return;
          throw new Error(`${agent.cli} 没有 ${value} 这个选项`);
        }
        const result = await request.request('session/set_config_option', { sessionId, configId: option.id, value }) as SessionSetup;
        if (result?.configOptions) live.setup.configOptions = result.configOptions;
      };
      await set('model', spec.model);
      if (spec.effort) await set('thought_level', spec.effort);
    }
    live.spec = spec;
  }

  async prompt(run: PromptRun): Promise<PromptResult> {
    const cli = this.owner.get(run.sessionId);
    const agent = cli && await this.agents.get(cli);
    const live = agent?.sessions.get(run.sessionId);
    if (!agent || !live) throw new Error(`session ${run.sessionId} 不在运行中，先 open`);
    const emit = run.onOutput ?? (() => {});
    const state = new UpdateState();
    live.listener = (update) => updateOutputs(update, state).forEach(emit);
    emit({ kind: 'init', model: `${live.spec.cli}:${live.spec.model}${live.spec.effort ? `@${live.spec.effort}` : ''}` });
    const cancel = () => void agent.connection.agent.notify('session/cancel', { sessionId: run.sessionId }).catch(() => {});
    if (run.signal?.aborted) throw new Error('已取消');
    run.signal?.addEventListener('abort', cancel, { once: true });
    agent.active += 1;
    clearTimeout(agent.idle);
    const started = Date.now();
    try {
      const response = await Promise.race([
        agent.connection.agent.request('session/prompt', { sessionId: run.sessionId, prompt: [{ type: 'text', text: run.text }] }),
        agent.exited,
      ]);
      emit({ kind: 'usage', usage: promptUsage(response.usage, (Date.now() - started) / 1000) });
      if (response.stopReason === 'cancelled' || run.signal?.aborted) throw new Error('已取消');
      if (response.stopReason === 'refusal') throw new Error('模型拒绝回答');
      return { stopReason: response.stopReason };
    } finally {
      live.listener = undefined;
      run.signal?.removeEventListener('abort', cancel);
      agent.active -= 1;
      this.touch(agent);
    }
  }

  /** 结束一个 session（翻译这类一次性的用完就关）。 */
  async close(sessionId: string): Promise<void> {
    const cli = this.owner.get(sessionId);
    const agent = cli && await this.agents.get(cli)?.catch(() => undefined);
    if (!agent) return;
    agent.sessions.delete(sessionId);
    this.owner.delete(sessionId);
    if (agent.canClose) await agent.connection.agent.request('session/close', { sessionId }).catch(() => {});
  }

  /** 关掉所有 agent 进程。 */
  async dispose(): Promise<void> {
    const agents = await Promise.all([...this.agents.values()].map((agent) => agent.catch(() => undefined)));
    this.agents.clear();
    this.owner.clear();
    for (const agent of agents) {
      if (agent) this.stop(agent);
    }
  }
}
