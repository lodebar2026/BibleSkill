/**
 * 译读与对话的执行：同一工作目录同时只跑一轮（排队），避免模型之间、模型与人工保存互相覆盖（人工保存另有乐观锁兜底）。
 *
 * - 译读：分析 → 翻译 → 结构图，各步模型取 config.json 的 models，可临时改；调用方式与 scripts/run-passage.mjs 同源（core/agent.ts）。
 *   长的范围（可以是整卷）按段首切块（core/chunks.ts），每块单独调一次模型、先分析再翻译，免得一个会话里堆满 briefing；
 *   勾了「跳过已做完的段」时，已分析 / 已翻译的块跳过，中断后再跑一次就是接着做。结构图跨章时每章一张。
 * - 对话：每轮把 chat-prompt.md 填上范围、选中的子句、会话前情与用户这句话交给 models.chat；claude 接着上一轮会话（--resume）。
 * 每轮写入前给涉及的各章拍快照，结束后得出本轮改动，可撤销。每轮的提示词、模型输出、工具调用与结果都记下来（transcript.ts）。
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  grammarToolHint,
  TASK_SKILLS,
  bcvToLabel,
  chapterFromBcv,
  chunkProgress,
  formattedMarkup,
  loadDiagram,
  modelName,
  parseClauseId,
  parseModelSpec,
  parseScriptureRange,
  planChunks,
  resolveRangeText,
  runAgent,
  skillPrompt,
  taskAsk,
  toolCallLine,
  toolLabel,
  type AgentOutput,
  type AgentUsage,
  type Chunk,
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
  type JobChunk,
  type JobStep,
  type Session,
  type StepTask,
  type ChatQuote,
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

/** 引用最多列几节的原文与现译。 */
const QUOTE_VERSES = 5;
const QUOTE_MAX = 2000;

/** 引用的经文位置：「使徒行传 15:1」「使徒行传 15:1–3」。 */
function quoteRef(quote: ChatQuote): string {
  return quote.startBcv === quote.endBcv ? bcvToLabel(quote.startBcv) : `${bcvToLabel(quote.startBcv)}–${chapterFromBcv(quote.endBcv)}:${quote.endBcv % 1000}`;
}

/** 前端带来的引用：节要在会话范围里，文字不能太长。 */
function checkQuote(quote: ChatQuote, range: string): ChatQuote {
  const parsed = parseScriptureRange(range);
  const inRange = (bcv: number) => Number.isInteger(bcv) && bcv >= parsed.startBcv && bcv <= parsed.endBcv;
  if (!inRange(quote.startBcv) || !inRange(quote.endBcv) || quote.endBcv < quote.startBcv) {
    throw new Error('选中的经文不在这个会话的范围里');
  }
  const text = String(quote.text ?? '').trim().slice(0, QUOTE_MAX);
  if (!text) {
    throw new Error('没有选中文字');
  }
  return {
    side: quote.side === 'source' ? 'source' : 'translation', text, startBcv: quote.startBcv, endBcv: quote.endBcv,
    ...(quote.side === 'source' && Array.isArray(quote.wordIds) ? { wordIds: quote.wordIds.map(String).slice(0, 200) } : {}),
  };
}

const tail = (text: string, size = TAIL) => (text.length > size ? `…${text.slice(-size)}` : text);
// agy 在伪终端里输出，带颜色与光标控制码
const plain = (text: string) => text.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\x1b\][^\x07]*\x07/g, '').replace(/\r(?!\n)/g, '');
const clauseLabel = (id: string) => {
  const { bcv, sub } = parseClauseId(id);
  return `${bcvToLabel(bcv)}${sub}`;
};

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

export type JobRequest = { range: string; steps: StepTask[]; models?: Partial<Record<SkillTask, string>>; disputes?: boolean; skipDone?: boolean };
export type ChatRequest = { sessionId?: string; range: string; message: string; focus?: string; quote?: ChatQuote; model?: string };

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

  /** open：开始后界面打开的范围——分了块的（长篇、整卷）只开第一块所在的章。 */
  startJob(request: JobRequest): { session: Session; turn: Turn; open: string } {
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
    // 只写书名时是整卷
    const range = resolveRangeText(this.ws.deps.db, request.range);
    const modelTasks = steps.filter((task): task is SkillTask => task !== 'diagram');
    const chunks: JobChunk[] | undefined = modelTasks.length === 0 ? undefined : planChunks(this.ws.deps.db, range).map((chunk) => ({
      range: chunk.range,
      verses: chunk.verses.length,
      ...Object.fromEntries(modelTasks.map((task) => [task, 'queued'])),
    }));
    const extras = [
      chunks && chunks.length > 1 ? `分 ${chunks.length} 块` : '',
      request.skipDone ? '跳过已做完的段' : '',
      request.disputes ? '标出争议' : '',
    ].filter(Boolean);
    const describe = `${steps.map((task) => names[task]).join(' → ')}${extras.length ? `（${extras.join('，')}）` : ''}`;
    const session = this.newSession(range, `译读 ${range}`);
    const turn: Turn = {
      id: newId(), kind: 'job', request: describe, steps: jobSteps, disputes: request.disputes, skipDone: request.skipDone, chunks,
      status: 'queued', output: '', tools: [], changes: [],
    };
    session.turns.push(turn);
    this.enqueue(session, turn);
    const open = chunks && chunks.length > 1 ? `${session.bookName} ${chapterFromBcv(parseScriptureRange(chunks[0].range).startBcv)}` : range;
    return { session, turn, open };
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
    const quote = request.quote ? checkQuote(request.quote, session.range) : undefined;
    const turn: Turn = { id: newId(), kind: 'chat', request: message, focus: request.focus, ...(quote ? { quote } : {}), model, status: 'queued', output: '', tools: [], changes: [] };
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
    /** 各次工具调用的显示行：agy 把长输出存成 steps/<调用 id>/output.txt，读它时写出是哪次调用的结果。 */
    const lines = new Map<string, string>();
    return (output: AgentOutput) => {
      const entry = output.kind === 'text' || output.kind === 'log' || output.kind === 'thinking' ? { ...output, text: plain(output.text) } : output;
      log({ ...entry, step: step?.task });
      if (output.kind === 'tool') {
        names.set(output.id, toolLabel(output.name));
        turn.tools.push(output.name);
        const line = toolCallLine(output.name, output.input, this.ws.workdir, (id) => lines.get(id));
        lines.set(output.id, line);
        append(`\n⚙ ${line}\n`);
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
    const steps = turn.steps!;
    const modelSteps = steps.filter((step) => step.task !== 'diagram');
    if (modelSteps.length > 0 && !(await this.runChunks(session, turn, modelSteps, signal, append, log))) {
      steps.filter((item) => item.status === 'queued').forEach((item) => { item.status = 'cancelled'; });
      return;
    }
    const diagram = steps.find((step) => step.task === 'diagram');
    if (!diagram) {
      return;
    }
    if (signal.aborted) {
      diagram.status = 'cancelled';
      return;
    }
    diagram.status = 'running';
    diagram.startedAt = new Date().toISOString();
    this.finishTurn(session, turn);
    append('\n=== 结构图 ===\n');
    log({ kind: 'step', task: 'diagram', step: 'diagram' });
    try {
      const files = await this.writeDiagrams(session.range);
      append(files.map((file) => `已写入 ${file}\n`).join(''));
      diagram.status = 'done';
    } catch (error) {
      diagram.status = 'failed';
      diagram.error = (error as Error).message;
      turn.status = 'failed';
      turn.error = `diagram：${diagram.error}`;
    } finally {
      diagram.endedAt = new Date().toISOString();
      this.finishTurn(session, turn);
    }
  }

  /** 逐块分析、翻译。全部做完（或跳过）返回 true；有一块失败或被取消，记下状态、返回 false。 */
  private async runChunks(session: Session, turn: Turn, steps: JobStep[], signal: AbortSignal, append: (text: string) => void, log: Log): Promise<boolean> {
    const disputes = Boolean(turn.disputes);
    // 旧会话（分块之前）没有 chunks：整个范围一块
    const chunks = turn.chunks ??= [{ range: session.range, verses: 0, ...Object.fromEntries(steps.map((step) => [step.task, 'queued'])) }];
    const plans = chunks.length > 1 ? planChunks(this.ws.deps.db, session.range) : undefined;
    const now = () => new Date().toISOString();
    for (const step of steps) {
      step.status = 'running';
      step.startedAt = now();
    }
    this.finishTurn(session, turn);
    const fail = (step: JobStep, chunk: JobChunk, error: Error) => {
      const status = signal.aborted ? 'cancelled' : 'failed';
      chunk[step.task as SkillTask] = status;
      step.status = status;
      step.error = chunks.length > 1 ? `${chunk.range}：${error.message}` : error.message;
      turn.status = status;
      turn.error = `${step.task}：${step.error}`;
      for (const item of chunks) {
        for (const other of steps) {
          if (item[other.task as SkillTask] === 'queued') item[other.task as SkillTask] = 'cancelled';
        }
      }
      for (const other of steps) {
        if (other.status === 'running') {
          other.status = 'cancelled';
          other.endedAt = now();
        }
      }
      step.endedAt = now();
    };
    for (const [index, chunk] of chunks.entries()) {
      const tag = chunks.length > 1 ? `第 ${index + 1}/${chunks.length} 块 ${chunk.range}` : '';
      for (const step of steps) {
        const task = step.task as SkillTask;
        if (signal.aborted) {
          fail(step, chunk, new Error('已取消'));
          this.finishTurn(session, turn);
          return false;
        }
        if (turn.skipDone) {
          const progress = await this.chunkProgress(session.bookName, plans?.[index], session.range);
          if (task === 'analyze' ? progress.analyzed : progress.translated) {
            chunk[task] = 'skipped';
            append(`\n跳过${tag ? ` ${tag}` : ''} ${task === 'analyze' ? '分析' : '翻译'}：已做过\n`);
            this.finishTurn(session, turn);
            continue;
          }
        }
        chunk[task] = 'running';
        this.finishTurn(session, turn);
        append(`\n=== ${tag ? `${tag} · ` : ''}${task === 'analyze' ? '分析' : '翻译'} · ${modelName(step.model)} ===\n`);
        log({ kind: 'step', task, model: step.model, range: tag ? chunk.range : undefined, step: task });
        const start = turn.output.length;
        try {
          await this.runSkill(session, turn, step, chunk.range, disputes, signal, append, log);
          chunk[task] = 'done';
        } catch (error) {
          fail(step, chunk, error as Error);
          return false;
        } finally {
          step.output = tail(turn.output.slice(start));
          this.finishTurn(session, turn);
        }
      }
    }
    for (const step of steps) {
      step.status = 'done';
      step.endedAt = now();
    }
    this.finishTurn(session, turn);
    return true;
  }

  private async runSkill(session: Session, turn: Turn, step: JobStep, range: string, disputes: boolean, signal: AbortSignal, append: (text: string) => void, log: Log): Promise<void> {
    const task = step.task as SkillTask;
    const spec = parseModelSpec(step.model!);
    const ask = taskAsk(task, range, disputes);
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

  /** 一块做到哪一步（盘上的分析与译文）。plan 缺省时按整个范围算。 */
  private async chunkProgress(bookName: string, plan: Chunk | undefined, range: string) {
    const chunk = plan ?? planChunks(this.ws.deps.db, range, { max: Number.MAX_SAFE_INTEGER })[0];
    const clauses = [];
    const texts = [];
    for (let chapter = chapterFromBcv(chunk.startBcv); chapter <= chapterFromBcv(chunk.endBcv); chapter += 1) {
      clauses.push(...await this.ws.deps.store.readClauseEntities(bookName, chapter));
      texts.push(...await this.ws.deps.store.readClauseTexts(bookName, chapter));
    }
    return chunkProgress(chunk, clauses, texts);
  }

  /**
   * 结构图一步不调模型：写出与 pnpm view 一样的静态 HTML（<工作目录>/图示/<书名>/），界面里的图本来就是实时的。
   * 范围跨章时每章一张（<书名><章>.html），没有分析的章不画。
   */
  private async writeDiagrams(range: string): Promise<string[]> {
    const parsed = parseScriptureRange(range);
    const chapters = sessionChapters({ range });
    const pages = chapters.length === 1
      ? [{ range: parsed, name: range.replace(/\s+/g, '').replace(/:/g, '_') }]
      : chapters.map((chapter) => ({
        range: { ...parsed, startBcv: Math.max(parsed.startBcv, parsed.bookId * 1_000_000 + chapter * 1000), endBcv: Math.min(parsed.endBcv, parsed.bookId * 1_000_000 + chapter * 1000 + 999) },
        name: `${parsed.bookName}${chapter}`,
      }));
    const dir = path.join(this.ws.workdir, '图示', parsed.bookName);
    const files: string[] = [];
    for (const page of pages) {
      const data = await loadDiagram(this.ws.deps.db, this.ws.deps.store, page.range);
      if (data.clauses.length === 0) {
        if (pages.length === 1) throw new Error(`${data.title} 还没有子句分析`);
        continue;
      }
      mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `${page.name}.html`);
      writeFileSync(file, renderDiagramPage(data, `结构以子句分析为准 · ${this.ws.workdir}`));
      files.push(file);
    }
    if (files.length === 0) {
      throw new Error(`${range} 还没有子句分析`);
    }
    for (const [name, content] of Object.entries(DIAGRAM_ASSETS)) {
      writeFileSync(path.join(dir, name), content);
    }
    return files;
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
      grammar: this.ws.config.grammar ? `## 语法书\n\n${grammarToolHint(this.ws.config.grammar, 'chat')}\n\n` : '',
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
          : `- 用户：${item.request}${item.quote ? `（针对 ${quoteRef(item.quote)} ${item.quote.side === 'source' ? '原文' : '译文'}「${item.quote.text}」）` : ''}`;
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
    if (turn.quote) {
      parts.push('## 用户选中的文字', ...(await this.quoteLines(session.bookName, turn.quote)), '');
    } else if (turn.focus) {
      parts.push('## 用户选中的子句', await this.focusLine(session.bookName, turn.focus), '');
    }
    return parts.length > 0 ? `${parts.join('\n')}\n` : '';
  }

  /** 选中的原文词（逐词给 id、词法、简义）或译文文字，及所在各节的原文与现译。 */
  private async quoteLines(bookName: string, quote: ChatQuote): Promise<string[]> {
    const lines = [`${quoteRef(quote)} ${quote.side === 'source' ? '原文' : '译文'}：「${quote.text}」`];
    const tokens = this.ws.deps.db.tokensInRange(quote.startBcv, quote.endBcv);
    if (quote.side === 'source') {
      const picked = tokens.filter((token) => quote.wordIds?.includes(token.id));
      lines.push(...picked.map((token) => `- ${token.id} ${token.surface}（${token.lemma}，${token.morph}${token.glossZh ? `，${token.glossZh}` : ''}）`));
    }
    const verses = [...new Set(tokens.map((token) => token.bcv))];
    const shown = verses.length > QUOTE_VERSES ? [verses[0], verses.at(-1)!] : verses;
    lines.push('所在各节：');
    for (const bcv of shown) {
      const texts = (await this.ws.deps.store.readClauseTexts(bookName, chapterFromBcv(bcv)))
        .filter((text) => text.bcv === bcv && text.translationSpan > 0)
        .sort((a, b) => a.sub.localeCompare(b.sub));
      const source = tokens.filter((token) => token.bcv === bcv).map((token) => `${token.surface}${token.after}`).join('').trim();
      lines.push(`- ${bcvToLabel(bcv)} 原文：${source}`, `  现译：${texts.length ? texts.map((text) => `（${clauseLabel(`${text.bcv}${text.sub}`)}）${formattedMarkup(text.formatted)}`).join(' ') : '（还没有译文）'}`);
    }
    if (shown.length < verses.length) {
      lines.push(`（共 ${verses.length} 节，只列首末两节）`);
    }
    lines.push('用户就这段提问：只回答，不要提交修改，除非用户明说要改。');
    return lines;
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
