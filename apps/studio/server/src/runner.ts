/**
 * 译读与对话的执行：同一工作目录同时只跑一轮（排队），避免模型之间、模型与人工保存互相覆盖（人工保存另有乐观锁兜底）。
 *
 * - 译读：分析 → 翻译 → 结构图，各步模型取 config.json 的 models，可临时改；调用方式与 scripts/run-passage.mjs 同源（core/agent.ts）。
 *   长的范围（可以是整卷）按段首切块（core/chunks.ts），每块单独调一次模型、先分析再翻译，免得一个会话里堆满 briefing；
 *   勾了「跳过已做完的段」时，已分析 / 已翻译的块跳过，中断后再跑一次就是接着做。结构图跨章时每章一张。
 * - 模型都经 ACP 调用（core/acp-host.ts），agent 进程常驻，一个模型会话（ACP session）里可以连续多轮。
 *   译读每块每步开一个新会话；跑完记进 agent-sessions.ts 的索引（做过哪几节），之后的对话可以接着用。
 * - 对话：按本轮的目标节（选中的文字 / 子句、当前打开的章）挑最近做过这几节、还在缓存期内的会话接着聊（agent-sessions.ts），
 *   过期或没有时新开。会话第一次收到对话时发开场说明（prompts/chat-opening.md），之后每轮只发 prompts/chat-turn.md：
 *   选中的内容、这个会话没经历过的几轮（译读、换了模型时）的要点、用户这句话。
 * 每轮写入前给涉及的各章拍快照，结束后得出本轮改动，可撤销。每轮的提示词、模型输出、工具调用与结果都记下来（transcript.ts）。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AGY_AGENT,
  BRIEFING_TOOLS,
  agyAgentFile,
  askWithBriefing,
  grammarToolHint,
  TASK_SKILLS,
  bcvToLabel,
  chapterFromBcv,
  chunkLabel,
  chunkMissing,
  chunkProgress,
  listBooks,
  formattedMarkup,
  loadDiagram,
  modelName,
  parseClauseId,
  parseModelSpec,
  parseScriptureRange,
  planChunks,
  resolveRangeText,
  skillMessages,
  taskAsk,
  toolCallLine,
  toolLabel,
  DEFAULT_SESSION_REUSE_MINUTES,
  cacheTtlMinutes,
  type AcpHost,
  type AgentOutput,
  type AgentUsage,
  type Chunk,
  type ModelSpec,
  type SkillTask,
  type Token,
} from '@bs/core';
import { normalizeQuestions } from '@bs/core/ask-user';
import { stripThinking, thinkingChunk } from '@bs/core/chat-output';
import { toolRawName } from '@bs/core/tool-call';
import { fetchBriefing } from '@bs/mcp-server/ext-client';
import { DIAGRAM_ASSETS, renderDiagramPage } from '@bs/diagram';
import {
  SessionStore,
  changedVersions,
  diffSnapshots,
  newId,
  sessionChapters,
  snapshot,
  undoTurn,
  type CompareSources,
  type JobChunk,
  type JobStep,
  type Session,
  type StepTask,
  type ChatQuote,
  type Turn,
} from './sessions.js';
import { AgentSessionIndex, entryTitle, type AgentSessionEntry, type SessionMode, type Target } from './agent-sessions.js';
import { Transcript, readTranscript, transcriptFile, type LogEntry } from './transcript.js';
import type { Workspace } from './workspace.js';

const prompt = (name: string) => readFileSync(fileURLToPath(new URL(`./prompts/${name}`, import.meta.url)), 'utf8');
const CHAT_OPENING = prompt('chat-opening.md');
const CHAT_TURN = prompt('chat-turn.md');
const fill = (template: string, values: Record<string, string>) => template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => values[key] ?? '');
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

/** 引用的是哪一边：原文、本项目的译文，或对照阅读里换上的别的译本。 */
const quoteSide = (quote: ChatQuote) => (quote.side === 'source' ? '原文' : quote.version ? `别的译本（${quote.version}，不是本项目的译文）` : '译文');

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
    ...(quote.side !== 'source' && typeof quote.version === 'string' && quote.version ? { version: quote.version.slice(0, 40) } : {}),
  };
}

/** 经文范围 → 模型会话索引的目标节。 */
function rangeTarget(range: string): Target {
  const parsed = parseScriptureRange(range);
  return { bookName: parsed.bookName, startBcv: parsed.startBcv, endBcv: parsed.endBcv };
}

/** 会话做过的经文：「创世记 1:1–2:3」。 */
function rangeLabel(startBcv: number, endBcv: number): string {
  if (startBcv === endBcv) return bcvToLabel(startBcv);
  return chapterFromBcv(startBcv) === chapterFromBcv(endBcv)
    ? `${bcvToLabel(startBcv)}–${endBcv % 1000}`
    : `${bcvToLabel(startBcv)}–${chapterFromBcv(endBcv)}:${endBcv % 1000}`;
}

const tail = (text: string, size = TAIL) => (text.length > size ? `…${text.slice(-size)}` : text);
// agy 在伪终端里输出，带颜色与光标控制码
/**
 * 模型说它没有 bibleskill 工具（agy 刚启动的进程里，第一次提问时 MCP 常常还没挂上）：一轮里一个工具都没调用，回答里又说没有 MCP / bibleskill 工具。
 * 对话遇到这种情况新开模型会话重发一次；补给模型的前几轮要点里也不带这种回答（免得新会话照着说）。
 */
/** 提前开的 agy 会话放多久还算数（agy 进程空闲 30 分钟会关掉）。 */
const WARM_MS = 20 * 60_000;

export const missingTools = (output: string, toolCount: number) =>
  toolCount === 0 && /bibleskill|MCP/i.test(output) && /没有|未|无法|不能|缺少|不可用|没接入|没连上/.test(output);

const plain = (text: string) => text.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\x1b\][^\x07]*\x07/g, '').replace(/\r(?!\n)/g, '');
const clauseLabel = (id: string) => {
  const { bcv, sub } = parseClauseId(id);
  return `${bcvToLabel(bcv)}${sub}`;
};

/** 一轮没做成时的结局。turn.status 由 pump 在收尾之后才写，做的过程中只把结局返回给它。 */
type TurnEnd = { status: 'failed' | 'cancelled'; error: string };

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

/** 译读里指定的对照参照，写进提示让模型照传给 build_comparison_briefing。 */
function compareSourcesAsk(sources: CompareSources | undefined): string {
  const parts = [
    sources?.projects?.length ? `projects: ${JSON.stringify(sources.projects)}` : '',
    sources?.versions?.length ? `versions: ${JSON.stringify(sources.versions)}` : '',
  ].filter(Boolean);
  return parts.length > 0 ? `取 briefing 时传 ${parts.join('、')}。` : '';
}

const TASK_NAMES: Record<SkillTask, string> = { analyze: '分析', translate: '翻译', compare: '对照纠错' };

/** compare：对照纠错用哪些参照（参照项目名、译本代码），不给用 config.json 的 reference 全部。 */
export type JobRequest = { range: string; steps: StepTask[]; models?: Partial<Record<SkillTask, string>>; disputes?: boolean; skipDone?: boolean; compare?: CompareSources };
/**
 * chapter：当前打开的章（没选中子句 / 文字时按它挑模型会话）；sessionMode：auto（缓存期内接着上次）、continue、new；
 * agentSessionId：界面上指定接着哪个模型会话。
 */
export type ChatRequest = {
  sessionId?: string; range: string; message: string; focus?: string; quote?: ChatQuote; model?: string;
  chapter?: number; sessionMode?: SessionMode; agentSessionId?: string;
};

/** /api/agent-sessions 的查询：会话范围、当前打开的章、选中的子句或文字、模型；last 是打开的对话上次用的模型会话（返回它的缓存状态）。 */
export type AgentSessionQuery = { range: string; chapter?: number; focus?: string; startBcv?: number; endBcv?: number; model?: string; mode?: SessionMode; last?: string };

/** 对话页打开时的预检：agy 能不能开会话（没登录时开会话就报 Authentication required）。 */
export type AgentStatus = { ok: boolean; login?: boolean; message?: string };

export type AgentSessionView = { sessionId: string; title: string; model: string; range: string; lastUsedAt: string; expired: boolean; /** 提示词缓存到期的时刻（ISO），界面上倒计时。 */ expiresAt: string };

export class Runner {
  private readonly store: SessionStore;
  private readonly live = new Map<string, Session>();
  private readonly listeners = new Map<string, Set<(event: SessionEvent) => void>>();
  private readonly queue: Array<{ session: Session; turn: Turn }> = [];
  private current: { session: Session; turn: Turn; abort: AbortController } | null = null;
  /** 正在跑的那一轮的完整记录（跑完写盘，之后从盘上读）。 */
  private readonly transcripts = new Map<string, Transcript>();

  private readonly index: AgentSessionIndex;
  /** 提前开好的 agy 模型会话（agentStatus）：下一个要新开模型会话的对话轮直接用它，MCP 已在开会话时连上。 */
  private warm: { sessionId: string; model: string; at: number } | undefined;
  private warming: Promise<AgentStatus> | undefined;
  /** 各家会话多久算过期：config.json 写了的照写；没写的 claude 按登录方式取（订阅 60、API key 5），取到前与 agy 都按 5。 */
  private readonly reuse: Partial<Record<ModelSpec['cli'], number>>;

  constructor(private readonly ws: Workspace, private readonly agents: AcpHost, private readonly env: NodeJS.ProcessEnv = process.env) {
    this.store = new SessionStore(ws);
    this.reuse = { ...ws.config.sessionReuseMinutes };
    this.index = new AgentSessionIndex(ws.workdir, (cli) => this.reuse[cli] ?? DEFAULT_SESSION_REUSE_MINUTES);
  }

  /** 挑会话前定下这家的期限（claude 第一次会启动它的 agent 问登录方式）。 */
  private async reuseMinutes(cli: ModelSpec['cli']): Promise<void> {
    if (this.reuse[cli] !== undefined) return;
    const ttl = await this.agents.cacheTtl(cli).catch(() => undefined);
    if (ttl) this.reuse[cli] = cacheTtlMinutes(ttl);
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
    const steps = (['analyze', 'translate', 'compare', 'diagram'] as const).filter((task) => request.steps.includes(task));
    if (steps.length === 0) {
      throw new Error('至少选一步');
    }
    if (steps.includes('compare') && !this.ws.config.reference && !request.compare?.versions?.length) {
      throw new Error('没有配置对照纠错的参照：在 ext.json 里加 reference（参照项目、译本），重跑 install.sh');
    }
    const models = { ...this.ws.config.models, ...Object.fromEntries(Object.entries(request.models ?? {}).filter(([, value]) => value)) };
    const jobSteps: JobStep[] = steps.map((task) => {
      if (task === 'diagram') {
        return { task, status: 'queued' };
      }
      parseModelSpec(models[task]);
      return { task, model: models[task], status: 'queued' };
    });
    const names = { ...TASK_NAMES, diagram: '结构图' };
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
      ...(steps.includes('compare') && request.compare ? { compare: request.compare } : {}),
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
    const choice = {
      ...(Number.isInteger(request.chapter) ? { chapter: request.chapter } : {}),
      ...(request.sessionMode && request.sessionMode !== 'auto' ? { sessionMode: request.sessionMode } : {}),
      ...(request.agentSessionId ? { pickSession: String(request.agentSessionId) } : {}),
    };
    const turn: Turn = { id: newId(), kind: 'chat', request: message, focus: request.focus, ...(quote ? { quote } : {}), ...choice, model, status: 'queued', output: '', tools: [], changes: [] };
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

  /** 一轮前后比对哪些章：整卷——模型可能改到会话范围以外（如「整卷统一用词」），这些改动也要列出、能撤销。查不到卷时用会话范围。 */
  private turnChapters(session: Session): number[] {
    const book = listBooks().find((item) => item.name === session.bookName);
    const last = book ? this.ws.deps.db.lastVerseOfBook(book.id) : undefined;
    if (!last) return sessionChapters(session);
    return Array.from({ length: chapterFromBcv(last) }, (_, index) => index + 1);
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
    const chapters = this.turnChapters(session);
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
    // 结局先记在这里：收尾（比对整卷、记下版本号）要读盘，这期间 turn.status 仍是 running。
    // 状态一变成结束，改动就要齐全、能撤销
    let end: { status: Turn['status']; error?: string } = { status: 'failed' };
    try {
      turn.before = await snapshot(this.ws, session.bookName, chapters);
      let stopped: TurnEnd | undefined;
      if (turn.kind === 'job') {
        stopped = await this.runJob(session, turn, abort.signal, append, log);
      } else {
        await this.runChat(session, turn, abort.signal, append, log);
      }
      end = stopped ?? { status: abort.signal.aborted ? 'cancelled' : 'done' };
    } catch (error) {
      end = { status: abort.signal.aborted ? 'cancelled' : 'failed', error: (error as Error).message };
    } finally {
      clearTimeout(saveTimer);
      transcript.save();
      this.transcripts.delete(turn.id);
      try {
        const after = await snapshot(this.ws, session.bookName, chapters);
        turn.changes = turn.before ? diffSnapshots(turn.before, after) : [];
        turn.afterVersions = changedVersions(turn.changes, after);
      } catch (error) {
        end.error = [end.error, `读取本轮改动失败：${(error as Error).message}`].filter(Boolean).join('；');
      }
      // 快照是整卷的，只留有改动的章（撤销用），免得会话文件越存越大
      turn.before = turn.before?.filter((old) => turn.changes.some((change) => change.chapter === old.chapter));
      turn.endedAt = new Date().toISOString();
      turn.status = end.status;
      if (end.error) turn.error = end.error;
      this.current = null;
      this.finishTurn(session, turn);
      void this.pump();
    }
  }

  /** 模型的每条输出：全部记进运行记录；文字、思考（加标记，界面上可收起）与工具名另外接到 turn.output（会话里显示的内容）。 */
  private onOutput(turn: Turn, append: (text: string) => void, log: Log, step?: JobStep) {
    const names = new Map<string, string>();
    /** 各次工具调用的显示行：agy、claude 把长输出按调用 id 落盘（steps/<id>/output.txt、tool-results/<id>.json），读它时写出是哪次调用的结果。 */
    const lines = new Map<string, string>();
    return (output: AgentOutput) => {
      const entry = output.kind === 'text' || output.kind === 'log' || output.kind === 'thinking' ? { ...output, text: plain(output.text) } : output;
      log({ ...entry, step: step?.task });
      if (output.kind === 'tool') {
        // 模型请用户确认（bibleskill 的 ask_user）：参数合格就记在这一轮，结束后界面弹窗；不合格时工具会报错、模型重发
        if (toolRawName(output.name) === 'ask_user') {
          try {
            turn.questions = normalizeQuestions(output.input);
          } catch {
            // 等模型改好重发
          }
        }
        names.set(output.id, toolLabel(output.name));
        turn.tools.push(output.name);
        const line = toolCallLine(output.name, output.input, this.ws.workdir, (id) => lines.get(id));
        lines.set(output.id, line);
        append(`\n⚙ ${line}\n`);
      } else if (output.kind === 'tool-result' && output.error) {
        append(`⚠ ${names.get(output.id) ?? '工具'} 出错：${output.output.slice(0, 300)}\n`);
      } else if (output.kind === 'text' || output.kind === 'log') {
        append(plain(output.text));
      } else if (output.kind === 'thinking') {
        append(thinkingChunk(plain(output.text)));
      } else if (output.kind === 'usage') {
        turn.usage = addUsage(turn.usage, output.usage);
        if (step) step.usage = addUsage(step.usage, output.usage);
      }
    };
  }

  /** 失败或中途取消时返回结局，做完返回 undefined。 */
  private async runJob(session: Session, turn: Turn, signal: AbortSignal, append: (text: string) => void, log: Log): Promise<TurnEnd | undefined> {
    const steps = turn.steps!;
    const modelSteps = steps.filter((step) => step.task !== 'diagram');
    const stopped = modelSteps.length > 0 ? await this.runChunks(session, turn, modelSteps, signal, append, log) : undefined;
    if (stopped) {
      steps.filter((item) => item.status === 'queued').forEach((item) => { item.status = 'cancelled'; });
      return stopped;
    }
    const diagram = steps.find((step) => step.task === 'diagram');
    if (!diagram) {
      return undefined;
    }
    if (signal.aborted) {
      diagram.status = 'cancelled';
      return undefined;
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
      return undefined;
    } catch (error) {
      diagram.status = 'failed';
      diagram.error = (error as Error).message;
      return { status: 'failed', error: `diagram：${diagram.error}` };
    } finally {
      diagram.endedAt = new Date().toISOString();
      this.finishTurn(session, turn);
    }
  }

  /** 逐块分析、翻译。全部做完（或跳过）返回 undefined；有一块失败或被取消，记下各步状态、返回这一轮的结局。 */
  private async runChunks(session: Session, turn: Turn, steps: JobStep[], signal: AbortSignal, append: (text: string) => void, log: Log): Promise<TurnEnd | undefined> {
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
    const fail = (step: JobStep, chunk: JobChunk, error: Error): TurnEnd => {
      const status = signal.aborted ? 'cancelled' : 'failed';
      chunk[step.task as SkillTask] = status;
      step.status = status;
      step.error = chunks.length > 1 ? `${chunk.range}：${error.message}` : error.message;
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
      return { status, error: `${step.task}：${step.error}` };
    };
    for (const [index, chunk] of chunks.entries()) {
      const tag = chunks.length > 1 ? `第 ${index + 1}/${chunks.length} 块 ${chunk.range}` : '';
      for (const step of steps) {
        const task = step.task as SkillTask;
        if (signal.aborted) {
          const stopped = fail(step, chunk, new Error('已取消'));
          this.finishTurn(session, turn);
          return stopped;
        }
        if (turn.skipDone) {
          const progress = await this.chunkProgress(session.bookName, plans?.[index], session.range);
          if (task === 'analyze' ? progress.analyzed : task === 'translate' ? progress.translated : progress.compared) {
            chunk[task] = 'skipped';
            append(`\n跳过${tag ? ` ${tag}` : ''} ${TASK_NAMES[task]}：已做过\n`);
            this.finishTurn(session, turn);
            continue;
          }
        }
        chunk[task] = 'running';
        this.finishTurn(session, turn);
        append(`\n=== ${tag ? `${tag} · ` : ''}${TASK_NAMES[task]} · ${modelName(step.model)} ===\n`);
        log({ kind: 'step', task, model: step.model, range: tag ? chunk.range : undefined, step: task });
        const start = turn.output.length;
        try {
          await this.runSkill(session, turn, step, chunk.range, disputes, signal, append, log);
          // 模型说做完了不算数，看工作文件：这一步没写全的节新开会话重做一次（agy 刚启动时第一个会话可能还没连上 MCP 工具）
          const name = TASK_NAMES[task];
          let missing = await this.missingVerses(task, session.bookName, plans?.[index], chunk.range);
          if (missing.length > 0 && !signal.aborted) {
            const retry = chunkLabel(session.bookName, missing[0], missing.at(-1)!);
            append(`\n${name}没有写全（${verseList(missing)} 没有写入），新开会话重做 ${retry}\n`);
            log({ kind: 'log', text: `${name}没有写全，重做 ${retry}`, step: task });
            await this.runSkill(session, turn, step, retry, disputes, signal, append, log);
            missing = await this.missingVerses(task, session.bookName, plans?.[index], chunk.range);
          }
          if (missing.length > 0) {
            throw new Error(`${name}没有写全：${verseList(missing)} 没有写入`);
          }
          chunk[task] = 'done';
        } catch (error) {
          return fail(step, chunk, error as Error);
        } finally {
          step.output = tail(stripThinking(turn.output.slice(start)));
          this.finishTurn(session, turn);
        }
      }
    }
    for (const step of steps) {
      step.status = 'done';
      step.endedAt = now();
    }
    this.finishTurn(session, turn);
    return undefined;
  }

  private async runSkill(session: Session, turn: Turn, step: JobStep, range: string, disputes: boolean, signal: AbortSignal, append: (text: string) => void, log: Log): Promise<void> {
    const task = step.task as SkillTask;
    const spec = parseModelSpec(step.model!);
    const ask = taskAsk(task, range, disputes) + (task === 'compare' ? compareSourcesAsk(turn.compare) : '');
    // 资料由程序先取好、随请求一起发（core/agent.ts 的 askWithBriefing）
    const tool = BRIEFING_TOOLS[task];
    const briefing = tool ? await fetchBriefing(this.ws.workdir, tool, { range, ...(disputes ? { disputes } : {}) }, { env: this.env, signal }) : undefined;
    // SKILL.md 与必读的 references 放进系统提示（跨块可缓存）：claude 与 agy 的精简 agent 都不列 skill；
    // 工作目录没装 agy 精简 agent 时 agy 用默认 agent，按名字自己加载 skill
    const leanAgy = existsSync(agyAgentFile(this.ws.workdir, AGY_AGENT));
    const messages = spec.cli === 'agy' && !leanAgy ? undefined
      : skillMessages(this.ws.workdir, task, ask, parseScriptureRange(range).isOT, spec.cli === 'agy' ? '.agents/skills' : '.claude/skills', briefing);
    const text = messages ? messages.prompt : askWithBriefing(task, `用 ${TASK_SKILLS[task]} skill ${ask}`, briefing);
    log({ kind: 'prompt', text, model: step.model!, step: task });
    const { sessionId } = await this.agents.open({ spec, ...(messages ? { systemPrompt: messages.system } : {}) });
    (step.agentSessionIds ??= []).push(sessionId);
    const target = rangeTarget(range);
    this.index.record(sessionId, step.model!, spec.cli, target, { firstAsk: `${TASK_NAMES[task]} ${range}` });
    try {
      await this.agents.prompt({ sessionId, text, onOutput: this.titled(sessionId, spec, this.onOutput(turn, append, log, step)), signal });
    } finally {
      this.index.record(sessionId, step.model!, spec.cli, target);
    }
  }

  /** 模型给的会话标题记进索引（agy 的标题只是提示词开头，不用），其余照常处理。 */
  private titled(sessionId: string, spec: ModelSpec, emit: (output: AgentOutput) => void) {
    return (output: AgentOutput) => {
      if (output.kind === 'title') {
        if (spec.cli === 'claude') this.index.setTitle(sessionId, output.title);
        return;
      }
      emit(output);
    };
  }

  /** 一块做到哪一步（盘上的分析与译文）。plan 缺省时按整个范围算。 */
  /** 块里这一步还没写入的节。 */
  private async missingVerses(task: SkillTask, bookName: string, plan: Chunk | undefined, range: string): Promise<number[]> {
    const { chunk, clauses, texts } = await this.chunkFiles(bookName, plan, range);
    if (task === 'compare') {
      return this.uncompared(bookName, chunk, texts);
    }
    const missing = chunkMissing(chunk, clauses, texts);
    return task === 'analyze' ? missing.unanalyzed : missing.untranslated;
  }

  /** 块里有译文、还没对照过（comparison.json 没有记录）的节。 */
  private async uncompared(bookName: string, chunk: Chunk, texts: Array<{ bcv: number }>): Promise<number[]> {
    const compared = new Set<number>();
    for (let chapter = chapterFromBcv(chunk.startBcv); chapter <= chapterFromBcv(chunk.endBcv); chapter += 1) {
      (await this.ws.deps.store.readComparison(bookName, chapter)).forEach((verse) => compared.add(verse.bcv));
    }
    const translated = new Set(texts.map((text) => text.bcv));
    return chunk.verses.filter((bcv) => translated.has(bcv) && !compared.has(bcv));
  }

  private async chunkFiles(bookName: string, plan: Chunk | undefined, range: string) {
    const chunk = plan ?? planChunks(this.ws.deps.db, range, { max: Number.MAX_SAFE_INTEGER })[0];
    const clauses = [];
    const texts = [];
    for (let chapter = chapterFromBcv(chunk.startBcv); chapter <= chapterFromBcv(chunk.endBcv); chapter += 1) {
      clauses.push(...await this.ws.deps.store.readClauseEntities(bookName, chapter));
      texts.push(...await this.ws.deps.store.readClauseTexts(bookName, chapter));
    }
    return { chunk, clauses, texts };
  }

  private async chunkProgress(bookName: string, plan: Chunk | undefined, range: string) {
    const { chunk, clauses, texts } = await this.chunkFiles(bookName, plan, range);
    const progress = chunkProgress(chunk, clauses, texts);
    return { ...progress, compared: progress.translated && (await this.uncompared(bookName, chunk, texts)).length === 0 };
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
    const target = this.chatTarget(session, turn);
    await this.reuseMinutes(spec.cli);
    const choice = this.index.pick(target, spec, turn.sessionMode, turn.pickSession);
    // 要新开时先用提前开好的会话（同一家；模型不同时 open 里就地切换）
    const warm = !choice.entry ? this.takeWarm(`${spec.cli}:${spec.model}`) : undefined;
    const opened = await this.openAgent({ spec, sessionId: choice.entry?.sessionId ?? warm });
    const entry = opened.continued ? choice.entry : undefined;
    const note = entry
      ? `接着模型会话「${entryTitle(entry)}」`
      : choice.entry
        ? `模型会话「${entryTitle(choice.entry)}」接不上，新开一个`
        : choice.reason === 'expired' && choice.previous
          ? `新开模型会话（「${entryTitle(choice.previous)}」已过缓存期）`
          : '新开模型会话';
    const start = turn.output.length;
    const tools = turn.tools.length;
    await this.chatAttempt(session, turn, spec, target, opened.sessionId, entry, note, signal, append, log);
    // 模型说没有 bibleskill 工具：这个会话里它已经这么说了，接着用也会照说，新开一个重发一次
    if (!signal.aborted && missingTools(stripThinking(turn.output.slice(start)), turn.tools.length - tools)) {
      append('\n⚠ 这个模型会话没连上 bibleskill 工具，新开模型会话重发一次\n');
      const fresh = await this.openAgent({ spec });
      await this.chatAttempt(session, turn, spec, target, fresh.sessionId, undefined, '没连上工具，新开模型会话重发', signal, append, log);
    }
  }

  /**
   * 对话页的预检（不发提示词、不调模型）：agy 提前开一个模型会话，开得了就留给下一轮用，开不了把原因告诉界面（多半是没登录）。
   * claude 不预检（Claude Code 的登录在本机，不会半路失效）。
   */
  async agentStatus(model?: string): Promise<AgentStatus> {
    const spec = parseModelSpec(model || this.ws.config.models.chat);
    if (spec.cli !== 'agy') return { ok: true };
    // agy 进程空闲 30 分钟会关掉，提前开的会话放久了就不算数，重新开一次（顺便重新确认登录）
    if (this.warm && (this.warm.model !== `${spec.cli}:${spec.model}` || Date.now() - this.warm.at > WARM_MS)) this.warm = undefined;
    if (this.warm) return { ok: true };
    this.warming ??= this.openAgent({ spec }).then((opened) => {
      this.warm = { sessionId: opened.sessionId, model: `${spec.cli}:${spec.model}`, at: Date.now() };
      return { ok: true };
    }, (error: Error) => ({ ok: false, login: /auth/i.test(error.message), message: error.message })).finally(() => { this.warming = undefined; });
    return this.warming;
  }

  /** 取走提前开好的会话：模型要对得上、没放太久。 */
  private takeWarm(model: string): string | undefined {
    const warm = this.warm;
    this.warm = undefined;
    return warm && warm.model === model && Date.now() - warm.at <= WARM_MS ? warm.sessionId : undefined;
  }

  /** 开模型会话；agy 偶尔报「Authentication required」（登录凭据刚刷新），等一下再试一次。 */
  private async openAgent(request: Parameters<AcpHost['open']>[0]): Promise<Awaited<ReturnType<AcpHost['open']>>> {
    try {
      return await this.agents.open(request);
    } catch (error) {
      if (!/Authentication required/i.test((error as Error).message)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1500));
      return this.agents.open(request);
    }
  }

  /** 对话的一次提问：在 sessionId 这个模型会话里发这一轮。 */
  private async chatAttempt(session: Session, turn: Turn, spec: ModelSpec, target: Target, sessionId: string, entry: AgentSessionEntry | undefined, note: string, signal: AbortSignal, append: (text: string) => void, log: Log): Promise<void> {
    turn.agentSessionId = sessionId;
    turn.agentNote = note;
    // 先记下这个会话此刻在用（缓存倒计时从这里重新算），再告诉界面：界面收到后会重新问接哪个会话
    this.index.record(sessionId, turn.model!, spec.cli, target, { firstAsk: turn.request });
    this.finishTurn(session, turn);
    log({ kind: 'log', text: `${note}（${sessionId}）\n` });
    const text = await this.chatPrompt(session, turn, entry);
    log({ kind: 'prompt', text, model: turn.model! });
    try {
      await this.agents.prompt({ sessionId, text, onOutput: this.titled(sessionId, spec, this.onOutput(turn, append, log)), signal });
    } finally {
      this.index.record(sessionId, turn.model!, spec.cli, target, { chatReady: true });
    }
  }

  /** 本轮的目标节：选中的文字，其次选中的子句，再其次当前打开的章（限在会话范围里），都没有时是会话范围。 */
  private chatTarget(session: Session, turn: Pick<Turn, 'quote' | 'focus' | 'chapter'>): Target {
    const parsed = parseScriptureRange(session.range);
    if (turn.quote) return { bookName: session.bookName, startBcv: turn.quote.startBcv, endBcv: turn.quote.endBcv };
    if (turn.focus) {
      const { bcv } = parseClauseId(turn.focus);
      return { bookName: session.bookName, startBcv: bcv, endBcv: bcv };
    }
    if (turn.chapter) {
      const start = parsed.bookId * 1_000_000 + turn.chapter * 1000;
      const startBcv = Math.max(parsed.startBcv, start);
      const endBcv = Math.min(parsed.endBcv, start + 999);
      if (startBcv <= endBcv) return { bookName: session.bookName, startBcv, endBcv };
    }
    return { bookName: session.bookName, startBcv: parsed.startBcv, endBcv: parsed.endBcv };
  }

  /** 对话这一轮会接着用哪个模型会话，以及与目标节有交集的其他会话（界面上显示、可以改选）。 */
  async agentSessions(query: AgentSessionQuery): Promise<{ pick?: AgentSessionView; reason: string; previous?: AgentSessionView; last?: AgentSessionView; others: AgentSessionView[] }> {
    const range = resolveRangeText(this.ws.deps.db, query.range);
    const parsed = parseScriptureRange(range);
    const spec = parseModelSpec(query.model || this.ws.config.models.chat);
    const quote = Number.isInteger(query.startBcv) && Number.isInteger(query.endBcv) ? { side: 'translation' as const, text: '', startBcv: query.startBcv!, endBcv: query.endBcv! } : undefined;
    const target = this.chatTarget({ bookName: parsed.bookName, range } as Session, { quote, focus: query.focus || undefined, chapter: query.chapter });
    await this.reuseMinutes(spec.cli);
    const choice = this.index.pick(target, spec, query.mode);
    const view = (entry: AgentSessionEntry): AgentSessionView => ({
      sessionId: entry.sessionId, title: entryTitle(entry), model: entry.model, range: rangeLabel(entry.startBcv, entry.endBcv),
      lastUsedAt: entry.lastUsedAt, expired: this.index.expired(entry), expiresAt: new Date(this.index.expiresAt(entry)).toISOString(),
    });
    return {
      ...(choice.entry ? { pick: view(choice.entry) } : {}),
      reason: choice.reason,
      ...(choice.previous ? { previous: view(choice.previous) } : {}),
      ...(query.last && this.index.get(query.last) ? { last: view(this.index.get(query.last)!) } : {}),
      others: this.index.overlapping(target).filter((entry) => entry.sessionId !== choice.entry?.sessionId).slice(0, 20).map(view),
    };
  }

  /**
   * 发给模型的这一轮：会话第一次收到对话时加开场说明（怎么改、回复要求、语法书、待复核），之后只发选中的内容、
   * 这个会话没经历过的几轮、用户这句话。
   */
  private async chatPrompt(session: Session, turn: Turn, entry: AgentSessionEntry | undefined): Promise<string> {
    const message = fill(CHAT_TURN, { context: await this.chatContext(session, turn, entry?.sessionId), message: turn.request });
    if (entry?.chatReady) return message;
    const skill = (name: string) => path.join(this.ws.workdir, '.claude/skills', name, 'SKILL.md');
    const opening = fill(CHAT_OPENING, {
      range: session.range,
      workdir: this.ws.workdir,
      analyzeSkill: skill('bible-analyze'),
      translateSkill: skill('bible-translate'),
      outlineSkill: skill('bible-outline'),
      reviewSkill: skill('bible-review'),
      grammar: this.ws.config.grammar ? `## 语法书\n\n${grammarToolHint(this.ws.config.grammar, 'chat')}\n\n` : '',
      review: await this.reviewLines(session),
    });
    return `${opening}\n${message}`;
  }

  /** 本范围待复核的子句。 */
  private async reviewLines(session: Session): Promise<string> {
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
    return review.length > 0 ? `## 本范围待复核的子句\n\n${review.join('\n')}\n\n` : '';
  }

  /** 这个模型会话（seen）没经历过的之前各轮的要点与改动，以及本轮选中的子句或文字。 */
  private async chatContext(session: Session, turn: Turn, seen: string | undefined): Promise<string> {
    const parts: string[] = [];
    const ranIn = (item: Turn) => Boolean(seen) && (item.agentSessionId === seen || (item.steps ?? []).some((step) => step.agentSessionIds?.includes(seen!)));
    const previous = session.turns.filter((item) => item !== turn && item.status !== 'queued' && !ranIn(item) && !(item.kind === 'chat' && missingTools(stripThinking(item.output), item.tools.length)));
    if (previous.length > 0) {
      parts.push(seen ? '## 你没参与的几轮' : '## 之前各轮', ...previous.slice(-6).map((item) => {
        const head = item.kind === 'job'
          ? `- 译读（${item.request}）：${item.status}${item.error ? `，${item.error}` : ''}`
          : `- 用户：${item.request}${item.quote ? `（针对 ${quoteRef(item.quote)} ${quoteSide(item.quote)}「${item.quote.text}」）` : ''}`;
        const changes = item.changes.length > 0 ? `\n  改动：${item.changes.slice(0, 20).map((change) => `${clauseLabel(change.key)}${change.kind === 'text' ? '译文' : '分析'}`).join('、')}${item.undone ? '（已撤销）' : ''}` : '';
        const said = item.kind === 'job'
          ? (item.steps ?? []).filter((step) => step.output).map((step) => `\n  ${step.task} 结束时的输出：${tail(step.output!, 800).replace(/\n+/g, ' ')}`).join('')
          : `\n  答：${tail(stripThinking(item.output), 800).replace(/\n+/g, ' ')}`;
        return `${head}${changes}${said}`;
      }), '');
    }
    const undone = session.turns.filter((item) => item !== turn && item.undone && ranIn(item));
    if (undone.length > 0) {
      parts.push('## 已撤销', ...undone.map((item) => `- 「${item.request.slice(0, 40)}」那一轮的改动用户已撤销，按撤销后的为准`), '');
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
    const lines = [`${quoteRef(quote)} ${quoteSide(quote)}：「${quote.text}」`];
    const tokens = this.ws.deps.db.tokensInRange(quote.startBcv, quote.endBcv);
    if (quote.side === 'source') {
      const picked = tokens.filter((token) => quote.wordIds?.includes(token.id));
      // 配置了学术词典时不带 Macula 机器对齐的中文（与翻译 briefing 一致），模型查词义用扩展的学术词典
      const zh = (token: Token) => (!this.ws.config.lexicon?.briefing?.length && token.glossZh ? `，${token.glossZh}` : '');
      lines.push(...picked.map((token) => `- ${token.id} ${token.surface}（${token.lemma}，${token.morph}${zh(token)}）`));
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

/** 节号列表「16:1、16:2」，多于 8 节时截断。 */
function verseList(bcvs: number[]): string {
  const labels = bcvs.map((bcv) => `${chapterFromBcv(bcv)}:${bcv % 1000}`);
  return labels.length > 8 ? `${labels.slice(0, 8).join('、')} 等 ${labels.length} 节` : labels.join('、');
}
