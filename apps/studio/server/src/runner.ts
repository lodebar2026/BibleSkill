/**
 * 译读与对话的执行：同一工作目录同时只跑一轮（排队），避免模型之间、模型与人工保存互相覆盖（人工保存另有乐观锁兜底）。
 *
 * - 译读：分析 → 翻译 → 结构图，各步模型取 config.json 的 models，可临时改；调用方式与 scripts/run-passage.mjs 同源（core/agent.ts）。
 * - 对话：每轮把 chat-prompt.md 填上范围、选中的子句、会话前情与用户这句话交给 models.chat；claude 接着上一轮会话（--resume）。
 * 每轮写入前给涉及的各章拍快照，结束后得出本轮改动，可撤销。每轮的提示词、模型输出、工具调用与结果都记下来（transcript.ts）。
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  TASK_SKILLS,
  bcvToLabel,
  formattedMarkup,
  loadDiagram,
  parseClauseId,
  parseModelSpec,
  parseScriptureRange,
  runAgent,
  skillPrompt,
  taskAsk,
  type AgentOutput,
  type AgentUsage,
  type ModelSpec,
  type SkillTask,
} from '@bs/core';
import { DIAGRAM_ASSETS, renderDiagramPage } from '@bs/diagram';
import {
  SessionStore,
  changedVersions,
  diffSnapshots,
  newId,
  sessionChapters,
  snapshot,
  undoTurn,
  type JobStep,
  type Session,
  type StepTask,
  type Turn,
} from './sessions.js';
import { Transcript, readTranscript, transcriptFile, type LogEntry } from './transcript.js';
import type { Workspace } from './workspace.js';

const CHAT_TEMPLATE = readFileSync(fileURLToPath(new URL('./chat-prompt.md', import.meta.url)), 'utf8');
const OUTPUT_LIMIT = 200_000;
const TAIL = 1500;

export type SessionEvent =
  | { type: 'turn'; turn: Omit<Turn, 'before' | 'afterVersions'> }
  | { type: 'output'; turnId: string; text: string }
  | { type: 'log'; turnId: string; entry: LogEntry }
  | { type: 'session'; session: SessionView };

export type SessionView = Omit<Session, 'turns'> & { turns: Array<Omit<Turn, 'before' | 'afterVersions'>> };

const view = (turn: Turn) => {
  const { before: _before, afterVersions: _after, ...rest } = turn;
  return rest;
};

export const sessionView = (session: Session): SessionView => ({ ...session, turns: session.turns.map(view) });

const tail = (text: string, size = TAIL) => (text.length > size ? `…${text.slice(-size)}` : text);
// agy 在伪终端里输出，带颜色与光标控制码
const plain = (text: string) => text.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\x1b\][^\x07]*\x07/g, '').replace(/\r(?!\n)/g, '');
const clauseLabel = (id: string) => {
  const { bcv, sub } = parseClauseId(id);
  return `${bcvToLabel(bcv)}${sub}`;
};

/** 工具参数的一行摘要：key=value，路径去掉工作目录前缀，长值截断。 */
export function argsSummary(input: unknown, workdir: string): string {
  if (input === undefined || input === null) return '';
  const short = (value: unknown): string => {
    let text = typeof value === 'string' ? value : JSON.stringify(value);
    if (text.startsWith(`${workdir}/`)) text = text.slice(workdir.length + 1);
    return text.length > 80 ? `${text.slice(0, 80)}…` : text;
  };
  if (typeof input !== 'object' || Array.isArray(input)) return short(input);
  const text = Object.entries(input as Record<string, unknown>).map(([key, value]) => `${key}=${short(value)}`).join(' ');
  return text.length > 200 ? `${text.slice(0, 200)}…` : text;
}

type WithoutAt<T> = T extends unknown ? Omit<T, 'at'> : never;
type Log = (entry: WithoutAt<LogEntry>) => void;

const addUsage = (total: AgentUsage | undefined, usage: AgentUsage): AgentUsage => {
  const sum: AgentUsage = { ...total };
  for (const key of ['input', 'output', 'cacheRead', 'thinking', 'seconds', 'costUsd'] as const) {
    if (usage[key] !== undefined) sum[key] = (sum[key] ?? 0) + usage[key]!;
  }
  return sum;
};

/** 盘上还是「进行中 / 排队」的轮次是上次应用关闭时被打断的（进程已经不在了）：标为中断。已写入的数据保留。 */
function interrupt(session: Session): boolean {
  let changed = false;
  for (const turn of session.turns) {
    if (turn.status !== 'running' && turn.status !== 'queued') continue;
    changed = true;
    turn.status = 'failed';
    turn.error = '应用关闭时中断（已写入的部分保留，可以重新译读或在对话里接着做）';
    for (const step of turn.steps ?? []) {
      if (step.status === 'running') {
        step.status = 'failed';
        step.error = '中断';
      } else if (step.status === 'queued') {
        step.status = 'cancelled';
      }
    }
  }
  return changed;
}

export type JobRequest = { range: string; steps: StepTask[]; models?: Partial<Record<SkillTask, string>>; disputes?: boolean };
export type ChatRequest = { sessionId?: string; range: string; message: string; focus?: string; model?: string };

export class Runner {
  private readonly store: SessionStore;
  private readonly live = new Map<string, Session>();
  private readonly listeners = new Map<string, Set<(event: SessionEvent) => void>>();
  private readonly queue: Array<{ session: Session; turn: Turn }> = [];
  private current: { session: Session; turn: Turn; abort: AbortController } | null = null;
  /** 正在跑的那一轮的完整记录（跑完写盘，之后从盘上读）。 */
  private readonly transcripts = new Map<string, Transcript>();

  constructor(private readonly ws: Workspace, private readonly env: NodeJS.ProcessEnv) {
    this.store = new SessionStore(ws);
  }

  get busy(): boolean {
    return this.current !== null || this.queue.length > 0;
  }

  list(bookName?: string) {
    return this.store.list(bookName);
  }

  session(id: string): Session | undefined {
    let session = this.live.get(id);
    if (!session) {
      session = this.store.load(id);
      if (session && interrupt(session)) {
        this.store.save(session);
      }
    }
    if (session) {
      this.live.set(id, session);
    }
    return session;
  }

  /** 一轮的完整记录。 */
  transcript(sessionId: string, turnId: string): LogEntry[] {
    return this.transcripts.get(turnId)?.entries ?? readTranscript(transcriptFile(this.store.dir, sessionId, turnId));
  }

  subscribe(sessionId: string, listener: (event: SessionEvent) => void): () => void {
    const set = this.listeners.get(sessionId) ?? new Set();
    set.add(listener);
    this.listeners.set(sessionId, set);
    return () => set.delete(listener);
  }

  private emit(session: Session, event: SessionEvent): void {
    this.listeners.get(session.id)?.forEach((listener) => listener(event));
  }

  private newSession(range: string, title: string): Session {
    const parsed = parseScriptureRange(range);
    const session: Session = { id: newId(), bookName: parsed.bookName, range: range.trim(), title, createdAt: new Date().toISOString(), turns: [] };
    this.live.set(session.id, session);
    return session;
  }

  startJob(request: JobRequest): { session: Session; turn: Turn } {
    const steps = (['analyze', 'translate', 'diagram'] as const).filter((task) => request.steps.includes(task));
    if (steps.length === 0) {
      throw new Error('至少选一步');
    }
    const models = { ...this.ws.config.models, ...Object.fromEntries(Object.entries(request.models ?? {}).filter(([, value]) => value)) };
    const jobSteps: JobStep[] = steps.map((task) => {
      if (task === 'diagram') {
        return { task, status: 'queued' };
      }
      parseModelSpec(models[task]);
      return { task, model: models[task], status: 'queued' };
    });
    const names = { analyze: '分析', translate: '翻译', diagram: '结构图' };
    const describe = `${steps.map((task) => names[task]).join(' → ')}${request.disputes ? '（标出争议）' : ''}`;
    const session = this.newSession(request.range, `译读 ${request.range.trim()}`);
    const turn: Turn = { id: newId(), kind: 'job', request: describe, steps: jobSteps, disputes: request.disputes, status: 'queued', output: '', tools: [], changes: [] };
    session.turns.push(turn);
    this.enqueue(session, turn);
    return { session, turn };
  }

  sendChat(request: ChatRequest): { session: Session; turn: Turn } {
    const message = request.message.trim();
    if (!message) {
      throw new Error('说点什么');
    }
    const session = request.sessionId ? this.session(request.sessionId) : this.newSession(request.range, `对话 ${request.range.trim()}`);
    if (!session) {
      throw new Error(`找不到会话 ${request.sessionId}`);
    }
    const model = request.model || this.ws.config.models.chat;
    parseModelSpec(model);
    const turn: Turn = { id: newId(), kind: 'chat', request: message, focus: request.focus, model, status: 'queued', output: '', tools: [], changes: [] };
    session.turns.push(turn);
    this.enqueue(session, turn);
    return { session, turn };
  }

  private enqueue(session: Session, turn: Turn): void {
    this.store.save(session);
    this.emit(session, { type: 'session', session: sessionView(session) });
    this.queue.push({ session, turn });
    void this.pump();
  }

  cancel(sessionId: string, turnId: string): void {
    const queued = this.queue.findIndex((item) => item.session.id === sessionId && item.turn.id === turnId);
    if (queued >= 0) {
      const [{ session, turn }] = this.queue.splice(queued, 1);
      turn.status = 'cancelled';
      this.finishTurn(session, turn);
      return;
    }
    if (this.current?.session.id === sessionId && this.current.turn.id === turnId) {
      this.current.abort.abort();
    }
  }

  async undo(sessionId: string, turnId: string): Promise<Turn> {
    const session = this.session(sessionId);
    const turn = session?.turns.find((item) => item.id === turnId);
    if (!session || !turn) {
      throw new Error('找不到这一轮');
    }
    if (turn.undone) {
      throw new Error('这一轮已经撤销过');
    }
    if (this.current) {
      throw new Error('还有任务在跑，等它结束再撤销');
    }
    await undoTurn(this.ws, session.bookName, turn);
    turn.undone = true;
    this.finishTurn(session, turn);
    return turn;
  }

  private finishTurn(session: Session, turn: Turn): void {
    this.store.save(session);
    this.emit(session, { type: 'turn', turn: view(turn) });
  }

  private async pump(): Promise<void> {
    if (this.current || this.queue.length === 0) {
      return;
    }
    const { session, turn } = this.queue.shift()!;
    const abort = new AbortController();
    this.current = { session, turn, abort };
    turn.status = 'running';
    turn.startedAt = new Date().toISOString();
    this.finishTurn(session, turn);
    const chapters = sessionChapters(session);
    let saveTimer: NodeJS.Timeout | undefined;
    const append = (text: string) => {
      turn.output = tail(turn.output + text, OUTPUT_LIMIT);
      this.emit(session, { type: 'output', turnId: turn.id, text });
      saveTimer ??= setTimeout(() => {
        saveTimer = undefined;
        this.store.save(session);
      }, 2000);
    };
    const transcript = new Transcript(transcriptFile(this.store.dir, session.id, turn.id));
    this.transcripts.set(turn.id, transcript);
    const log: Log = (entry) => {
      const full = { at: new Date().toISOString(), ...entry } as LogEntry;
      this.emit(session, { type: 'log', turnId: turn.id, entry: { ...full } as LogEntry });
      transcript.push(full);
    };
    try {
      turn.before = await snapshot(this.ws, session.bookName, chapters);
      if (turn.kind === 'job') {
        await this.runJob(session, turn, abort.signal, append, log);
      } else {
        await this.runChat(session, turn, abort.signal, append, log);
      }
      if (turn.status === 'running') {
        turn.status = abort.signal.aborted ? 'cancelled' : 'done';
      }
    } catch (error) {
      turn.status = abort.signal.aborted ? 'cancelled' : 'failed';
      turn.error = (error as Error).message;
    } finally {
      clearTimeout(saveTimer);
      transcript.save();
      this.transcripts.delete(turn.id);
      try {
        const after = await snapshot(this.ws, session.bookName, chapters);
        turn.changes = turn.before ? diffSnapshots(turn.before, after) : [];
        turn.afterVersions = changedVersions(turn.changes, after);
      } catch (error) {
        turn.error = [turn.error, `读取本轮改动失败：${(error as Error).message}`].filter(Boolean).join('；');
      }
      turn.endedAt = new Date().toISOString();
      this.current = null;
      this.finishTurn(session, turn);
      void this.pump();
    }
  }

  /** 模型的每条输出：全部记进完整记录；文字与工具名另外接到 turn.output（会话里显示的摘要）。 */
  private onOutput(turn: Turn, append: (text: string) => void, log: Log, step?: JobStep) {
    const names = new Map<string, string>();
    return (output: AgentOutput) => {
      const entry = output.kind === 'text' || output.kind === 'log' || output.kind === 'thinking' ? { ...output, text: plain(output.text) } : output;
      log({ ...entry, step: step?.task });
      if (output.kind === 'tool') {
        const name = output.name.replace(/^mcp__[^_]+__/, '');
        names.set(output.id, name);
        turn.tools.push(output.name);
        const args = argsSummary(output.input, this.ws.workdir);
        append(`\n⚙ ${name}${args ? ` ${args}` : ''}\n`);
      } else if (output.kind === 'tool-result' && output.error) {
        append(`⚠ ${names.get(output.id) ?? '工具'} 出错：${output.output.slice(0, 300)}\n`);
      } else if (output.kind === 'text' || output.kind === 'log') {
        append(plain(output.text));
      } else if (output.kind === 'usage') {
        turn.usage = addUsage(turn.usage, output.usage);
        if (step) step.usage = addUsage(step.usage, output.usage);
      }
    };
  }

  private async runJob(session: Session, turn: Turn, signal: AbortSignal, append: (text: string) => void, log: Log): Promise<void> {
    const disputes = Boolean(turn.disputes);
    for (const step of turn.steps!) {
      if (signal.aborted) {
        step.status = 'cancelled';
        continue;
      }
      step.status = 'running';
      step.startedAt = new Date().toISOString();
      this.finishTurn(session, turn);
      append(`\n=== ${step.task}${step.model ? `：${step.model}` : ''} ===\n`);
      log({ kind: 'step', task: step.task, model: step.model, step: step.task });
      const start = turn.output.length;
      try {
        if (step.task === 'diagram') {
          append(`已写入 ${await this.writeDiagram(session.range)}\n`);
        } else {
          const task = step.task;
          const spec = parseModelSpec(step.model!);
          const ask = taskAsk(task, session.range, disputes);
          const prompt = skillPrompt(this.ws.workdir, TASK_SKILLS[task], ask);
          const agyPrompt = `用 ${TASK_SKILLS[task]} skill ${ask}`;
          log({ kind: 'prompt', text: spec.cli === 'agy' ? agyPrompt : prompt, model: step.model!, step: task });
          const result = await runAgent({
            workdir: this.ws.workdir,
            spec,
            prompt,
            agyPrompt,
            format: 'stream-json',
            onOutput: this.onOutput(turn, append, log, step),
            signal,
            env: this.env,
          });
          if (result.sessionId && spec.cli === 'claude') {
            session.claudeSessionId = result.sessionId;
          }
          if (result.error) {
            throw new Error(result.error);
          }
        }
        step.status = 'done';
      } catch (error) {
        step.status = signal.aborted ? 'cancelled' : 'failed';
        step.error = (error as Error).message;
        turn.status = step.status;
        turn.error = `${step.task}：${step.error}`;
      } finally {
        step.endedAt = new Date().toISOString();
        step.output = tail(turn.output.slice(start));
        this.finishTurn(session, turn);
      }
      if (step.status !== 'done') {
        turn.steps!.filter((item) => item.status === 'queued').forEach((item) => { item.status = 'cancelled'; });
        return;
      }
    }
  }

  /** 结构图一步不调模型：写出与 pnpm view 一样的静态 HTML（<工作目录>/图示/<书名>/），界面里的图本来就是实时的。 */
  private async writeDiagram(range: string): Promise<string> {
    const parsed = parseScriptureRange(range);
    const data = await loadDiagram(this.ws.deps.db, this.ws.deps.store, parsed);
    if (data.clauses.length === 0) {
      throw new Error(`${data.title} 还没有子句分析`);
    }
    const dir = path.join(this.ws.workdir, '图示', parsed.bookName);
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${range.replace(/\s+/g, '').replace(/:/g, '_')}.html`);
    writeFileSync(file, renderDiagramPage(data, `结构以子句分析为准 · ${this.ws.workdir}`));
    for (const [name, content] of Object.entries(DIAGRAM_ASSETS)) {
      writeFileSync(path.join(dir, name), content);
    }
    return file;
  }

  private async runChat(session: Session, turn: Turn, signal: AbortSignal, append: (text: string) => void, log: Log): Promise<void> {
    const spec: ModelSpec = parseModelSpec(turn.model!);
    const prompt = await this.chatPrompt(session, turn);
    log({ kind: 'prompt', text: prompt, model: turn.model! });
    const resume = spec.cli === 'claude' ? session.claudeSessionId : undefined;
    const result = await runAgent({
      workdir: this.ws.workdir,
      spec,
      prompt,
      format: 'stream-json',
      resume,
      onOutput: this.onOutput(turn, append, log),
      signal,
      env: this.env,
    });
    if (result.sessionId && spec.cli === 'claude') {
      session.claudeSessionId = result.sessionId;
    }
    if (result.error) {
      throw new Error(result.error);
    }
  }

  private async chatPrompt(session: Session, turn: Turn): Promise<string> {
    const skill = (name: string) => path.join(this.ws.workdir, '.claude/skills', name, 'SKILL.md');
    const context = await this.chatContext(session, turn);
    const values: Record<string, string> = {
      range: session.range,
      workdir: this.ws.workdir,
      analyzeSkill: skill('bible-analyze'),
      translateSkill: skill('bible-translate'),
      reviewSkill: skill('bible-review'),
      context,
      message: turn.request,
    };
    return CHAT_TEMPLATE.replace(/\{\{(\w+)\}\}/g, (_, key: string) => values[key] ?? '');
  }

  /** 会话前情（之前各轮的要点与改动）、本范围待复核的子句、选中的子句。 */
  private async chatContext(session: Session, turn: Turn): Promise<string> {
    const parts: string[] = [];
    const previous = session.turns.filter((item) => item !== turn && item.status !== 'queued');
    if (previous.length > 0) {
      parts.push('## 之前各轮', ...previous.slice(-6).map((item) => {
        const head = item.kind === 'job'
          ? `- 译读（${item.request}）：${item.status}${item.error ? `，${item.error}` : ''}`
          : `- 用户：${item.request}`;
        const changes = item.changes.length > 0 ? `\n  改动：${item.changes.slice(0, 20).map((change) => `${clauseLabel(change.key)}${change.kind === 'text' ? '译文' : '分析'}`).join('、')}${item.undone ? '（已撤销）' : ''}` : '';
        const said = item.kind === 'job'
          ? (item.steps ?? []).filter((step) => step.output).map((step) => `\n  ${step.task} 结束时的输出：${tail(step.output!, 800).replace(/\n+/g, ' ')}`).join('')
          : `\n  你答：${tail(item.output, 800).replace(/\n+/g, ' ')}`;
        return `${head}${changes}${said}`;
      }), '');
    }
    const parsed = parseScriptureRange(session.range);
    const review: string[] = [];
    for (const chapter of sessionChapters(session)) {
      for (const clause of await this.ws.deps.store.readClauseEntities(session.bookName, chapter)) {
        const bcv = parseClauseId(clause.id).bcv;
        if (clause.status === 'needs-review' && bcv >= parsed.startBcv && bcv <= parsed.endBcv) {
          review.push(`- ${clauseLabel(clause.id)}：${[clause.seedDiff, ...(clause.reviewReasons ?? [])].filter(Boolean).join('；')}`);
        }
      }
    }
    if (review.length > 0) {
      parts.push('## 本范围待复核的子句', ...review, '');
    }
    if (turn.focus) {
      parts.push('## 用户选中的子句', await this.focusLine(session.bookName, turn.focus), '');
    }
    return parts.length > 0 ? `${parts.join('\n')}\n` : '';
  }

  private async focusLine(bookName: string, clauseId: string): Promise<string> {
    const { bcv } = parseClauseId(clauseId);
    const chapter = Math.floor(bcv / 1000) % 1000;
    const clause = (await this.ws.deps.store.readClauseEntities(bookName, chapter)).find((item) => item.id === clauseId);
    if (!clause) {
      return `${clauseLabel(clauseId)}（已不在子句分析里）`;
    }
    const words = this.ws.deps.db.tokensInRange(bcv, bcv).filter((token) => token.id >= clause.firstWordId && token.id <= clause.lastWordId);
    const text = (await this.ws.deps.store.readClauseTexts(bookName, chapter)).find((item) => `${item.bcv}${item.sub}` === clauseId);
    return `${clauseLabel(clauseId)}（${clauseId}）原文：${words.map((token) => `${token.surface}${token.after}`).join('').trim()}${text && text.translationSpan > 0 ? `\n现译：${formattedMarkup(text.formatted)}` : ''}`;
  }

  async close(): Promise<void> {
    this.current?.abort.abort();
    this.queue.length = 0;
  }
}
