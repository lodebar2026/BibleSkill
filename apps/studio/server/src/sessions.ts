/**
 * 会话：一次译读（分析 / 翻译 / 结构图）或一段对话，以及之后在同一范围里接着聊的各轮。
 * 存在工作目录 .studio/sessions/<id>.json，重开应用后可以继续；每轮的完整记录在 .studio/sessions/<id>/<轮 id>.json（transcript.ts）。
 *
 * 每轮写入前给涉及的各章拍快照，结束后与盘上对比得出本轮改动；「撤销本轮」按快照写回（带版本号，之后又被改过就 409）。
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  chaptersOfRange,
  formattedMarkup,
  parseClauseId,
  parseScriptureRange,
  type ClauseEntity,
  type AgentUsage,
  type ClauseText,
} from '@bs/core';
import type { AskQuestion } from '@bs/core/ask-user';
import type { Workspace } from './workspace.js';

export type StepTask = 'analyze' | 'translate' | 'compare' | 'diagram';
export type TurnStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled';

/** 一块在某一步的状态；skipped = 勾了「跳过已做完的段」且这块这一步已经做过。 */
export type ChunkStepStatus = TurnStatus | 'skipped';

/** 长篇译读的一块（core/chunks.ts）：每块单独调一次模型，先分析再翻译，再对照纠错。 */
export type JobChunk = { range: string; verses: number; analyze?: ChunkStepStatus; translate?: ChunkStepStatus; compare?: ChunkStepStatus };

export type CompareSources = { projects?: string[]; versions?: string[] };

export type JobStep = {
  task: StepTask; model?: string; status: TurnStatus; startedAt?: string; endedAt?: string; error?: string; output?: string; usage?: AgentUsage;
  /** 各块用的模型会话（ACP session）。 */
  agentSessionIds?: string[];
};

/** 对照阅读里选中的一段：原文给词 id，译文给文字；起止节。version：选的不是本项目的译文，而是换上的别的译本（译本名）。 */
export type ChatQuote = { side: 'source' | 'translation'; text: string; startBcv: number; endBcv: number; wordIds?: string[]; version?: string };

/** 本轮的一处改动：子句或译文行。summary 是给人看的一行。 */
export type Change = { kind: 'clause' | 'text'; key: string; chapter: number; change: 'added' | 'removed' | 'changed'; before?: string; after?: string };

export type ChapterSnapshot = { chapter: number; entities: ClauseEntity[]; texts: ClauseText[] };

export type Turn = {
  id: string;
  kind: 'job' | 'chat';
  /** 对话是用户这句话；译读是「分析 → 翻译 → 结构图」的说明。 */
  request: string;
  /** 对话发出时选中的子句。 */
  focus?: string;
  /** 对照阅读里「问 AI」带来的引用：选中的原文词或译文文字。 */
  quote?: ChatQuote;
  model?: string;
  /** 对话发出时打开的章（挑模型会话用）。 */
  chapter?: number;
  /** 对话怎么挑模型会话（缺省 auto）、界面上指定的模型会话。 */
  sessionMode?: 'continue' | 'new';
  pickSession?: string;
  /** 对话这一轮跑在哪个模型会话里。 */
  agentSessionId?: string;
  /** 接着哪个模型会话还是新开（悬停看）。 */
  agentNote?: string;
  /** 模型请用户确认的问题（ask_user）；本轮结束后界面弹窗，回答作为下一轮发回同一个模型会话。 */
  questions?: AskQuestion[];
  steps?: JobStep[];
  /** 译读时标出解经争议。 */
  disputes?: boolean;
  /** 译读的分块（范围不长时只有一块）。 */
  chunks?: JobChunk[];
  /** 对照纠错用的参照（不给用配置里的全部）。 */
  compare?: CompareSources;
  /** 跳过已经分析 / 翻译过的块。 */
  skipDone?: boolean;
  status: TurnStatus;
  output: string;
  tools: string[];
  /** 模型用量（各步合计）。 */
  usage?: AgentUsage;
  startedAt?: string;
  endedAt?: string;
  error?: string;
  changes: Change[];
  /** 撤销用：本轮写入前的各章。 */
  before?: ChapterSnapshot[];
  /** 本轮结束时改动处的版本号（子句 c:<id>、译文 t:<key>），撤销时作乐观锁。 */
  afterVersions?: Record<string, number>;
  undone?: boolean;
};

export type Session = {
  id: string;
  bookName: string;
  /** 经文范围，如「徒 13」「徒 13:38-41」。 */
  range: string;
  title: string;
  createdAt: string;
  turns: Turn[];
};

const SESSIONS_DIR = '.studio/sessions';

export function newId(): string {
  return `${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}-${Math.random().toString(36).slice(2, 6)}`;
}

export class SessionStore {
  readonly dir: string;

  constructor(ws: Workspace) {
    this.dir = path.join(ws.workdir, SESSIONS_DIR);
  }

  save(session: Session): void {
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(path.join(this.dir, `${session.id}.json`), `${JSON.stringify(session)}\n`);
  }

  load(id: string): Session | undefined {
    const file = path.join(this.dir, `${path.basename(id)}.json`);
    return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as Session : undefined;
  }

  /** 会话列表（不带各轮内容），新的在前；给了书名只列这卷的。 */
  list(bookName?: string): Array<Pick<Session, 'id' | 'bookName' | 'range' | 'title' | 'createdAt'> & { turns: number }> {
    if (!existsSync(this.dir)) {
      return [];
    }
    return readdirSync(this.dir).filter((name) => name.endsWith('.json')).map((name) => {
      const session = JSON.parse(readFileSync(path.join(this.dir, name), 'utf8')) as Session;
      return { id: session.id, bookName: session.bookName, range: session.range, title: session.title, createdAt: session.createdAt, turns: session.turns.length };
    }).filter((session) => !bookName || session.bookName === bookName).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
}

export function sessionChapters(session: Pick<Session, 'range'>): number[] {
  return chaptersOfRange(parseScriptureRange(session.range));
}

export async function snapshot(ws: Workspace, bookName: string, chapters: number[]): Promise<ChapterSnapshot[]> {
  return Promise.all(chapters.map(async (chapter) => ({
    chapter,
    entities: await ws.deps.store.readClauseEntities(bookName, chapter),
    texts: await ws.deps.store.readClauseTexts(bookName, chapter),
  })));
}

const strip = <T extends { version: number }>({ version: _version, ...rest }: T) => JSON.stringify(rest);

function clauseSummary(clause: ClauseEntity): string {
  const logic = clause.logic ? ` · 逻辑 ${clause.logic.relation}→${clause.logic.target}` : '';
  const parent = clause.parentId ? ` · 挂 ${clause.parentId}${clause.modifies ? `（修饰 ${clause.modifies}）` : ''}` : '';
  return `${clause.firstWordId}–${clause.lastWordId} · ${clause.type}${parent}${logic}${clause.status !== 'accepted' ? ` · ${clause.status}` : ''}`;
}

function textSummary(text: ClauseText): string {
  return text.translationSpan === 0 ? '（并入上一句）' : formattedMarkup(text.formatted);
}

function diffList<T extends { version: number }>(before: T[], after: T[], key: (item: T) => string, summary: (item: T) => string, kind: Change['kind'], chapter: number): Change[] {
  const previous = new Map(before.map((item) => [key(item), item]));
  const next = new Map(after.map((item) => [key(item), item]));
  const changes: Change[] = [];
  for (const [id, item] of next) {
    const old = previous.get(id);
    if (!old) {
      changes.push({ kind, key: id, chapter, change: 'added', after: summary(item) });
    } else if (strip(old) !== strip(item)) {
      changes.push({ kind, key: id, chapter, change: 'changed', before: summary(old), after: summary(item) });
    }
  }
  for (const [id, item] of previous) {
    if (!next.has(id)) {
      changes.push({ kind, key: id, chapter, change: 'removed', before: summary(item) });
    }
  }
  return changes.sort((a, b) => a.key.localeCompare(b.key));
}

export function diffSnapshots(before: ChapterSnapshot[], after: ChapterSnapshot[]): Change[] {
  return before.flatMap((old) => {
    const now = after.find((item) => item.chapter === old.chapter)!;
    return [
      ...diffList(old.entities, now.entities, (item) => item.id, clauseSummary, 'clause', old.chapter),
      ...diffList(old.texts, now.texts, (item) => `${item.bcv}${item.sub}`, textSummary, 'text', old.chapter),
    ];
  });
}

const bcvOfKey = (key: string) => parseClauseId(key).bcv;

/** 本轮改动处在结束时的版本号。 */
export function changedVersions(changes: Change[], after: ChapterSnapshot[]): Record<string, number> {
  const versions: Record<string, number> = {};
  for (const snap of after) {
    const clauseVerses = new Set(changes.filter((item) => item.kind === 'clause' && item.chapter === snap.chapter).map((item) => bcvOfKey(item.key)));
    const textVerses = new Set(changes.filter((item) => item.kind === 'text' && item.chapter === snap.chapter).map((item) => bcvOfKey(item.key)));
    snap.entities.filter((item) => clauseVerses.has(bcvOfKey(item.id))).forEach((item) => { versions[`c:${item.id}`] = item.version; });
    snap.texts.filter((item) => textVerses.has(item.bcv)).forEach((item) => { versions[`t:${item.bcv}${item.sub}`] = item.version; });
  }
  return versions;
}

/**
 * 撤销一轮：本轮改过的节按快照写回。乐观锁用本轮结束时的版本号——之后又被改过（人工或下一轮）就 409，不硬覆盖。
 * 译文的修改历史记一条 human。
 */
export async function undoTurn(ws: Workspace, bookName: string, turn: Turn): Promise<void> {
  if (!turn.before || !turn.afterVersions) {
    throw new Error('这一轮没有快照，不能撤销');
  }
  const versions = Object.entries(turn.afterVersions);
  const expectedOf = (prefix: string, verses: Set<number>) => new Map(versions
    .filter(([key]) => key.startsWith(prefix) && verses.has(bcvOfKey(key.slice(2))))
    .map(([key, version]) => [key.slice(2), version]));
  for (const old of turn.before) {
    const clauseVerses = new Set(turn.changes.filter((item) => item.kind === 'clause' && item.chapter === old.chapter).map((item) => bcvOfKey(item.key)));
    const textVerses = new Set(turn.changes.filter((item) => item.kind === 'text' && item.chapter === old.chapter).map((item) => bcvOfKey(item.key)));
    if (clauseVerses.size > 0) {
      const expected = expectedOf('c:', clauseVerses);
      await ws.deps.store.replaceClauseEntitiesForVerses(bookName, old.chapter, clauseVerses, old.entities.filter((item) => clauseVerses.has(bcvOfKey(item.id))), expected);
    }
    if (textVerses.size > 0) {
      const expected = expectedOf('t:', textVerses);
      await ws.deps.store.replaceClauseTextsForVerses(bookName, old.chapter, textVerses, old.texts.filter((item) => textVerses.has(item.bcv)), expected, 'human');
    }
  }
}
