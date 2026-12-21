/**
 * 模型会话（ACP session）的索引：每个 session 做过哪段经文（精确到节）、用的模型、标题、最后用的时间。
 * 存在工作目录 .studio/agent-sessions.json。对话按「本轮的目标节」挑 session：
 *
 * - 在经文范围与目标节有交集、同一家（claude / agy）的 session 里取最近用过的一个；可以是对话留下的，也可以是译读某一块留下的。
 * - mode auto：过了这家的提示词缓存期（claude 按登录方式自动取或 config.json 的 sessionReuseMinutes，见 runner.ts）就新开；
 *   continue：不管过没过期都接着用；new：新开。
 * - 界面上也可以指定某一个 session（sessionId）。
 *
 * 标题：claude 在头几轮后生成（session_info_update）；agy 的标题只是首条提示词的开头，不用。没有标题时显示首次提问的开头。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { ModelSpec } from '@bs/core';

const FILE = '.studio/agent-sessions.json';
const KEEP_DAYS = 90;
const TITLE_CHARS = 30;

export type SessionMode = 'auto' | 'continue' | 'new';

export type AgentSessionEntry = {
  sessionId: string;
  cli: ModelSpec['cli'];
  /** 最近一轮用的模型（config 写法，如 claude:opus@high）。 */
  model: string;
  bookName: string;
  /** 做过的经文范围（含首尾节，bcv 编码），每轮跑完并进去。 */
  startBcv: number;
  endBcv: number;
  title?: string;
  /** 首次提问或译读的说明：没有标题时显示它的开头。 */
  firstAsk?: string;
  /** 已经收到过对话的开场说明（chat-opening.md）；译读留下的 session 没有。 */
  chatReady: boolean;
  createdAt: string;
  lastUsedAt: string;
};

export type Target = { bookName: string; startBcv: number; endBcv: number };

export type SessionChoice = {
  /** 这次接着用的 session；没有时新开。 */
  entry?: AgentSessionEntry;
  /** 新开的原因：没有做过这几节的会话、上次的已过期、用户选了新开、指定的会话不能接着用。 */
  reason: 'continue' | 'none' | 'expired' | 'new' | 'unavailable';
  /** 过期或不能接着用的那个（界面上提一句）。 */
  previous?: AgentSessionEntry;
};

export const entryTitle = (entry: AgentSessionEntry): string => entry.title || (entry.firstAsk ? `${entry.firstAsk.slice(0, TITLE_CHARS)}${entry.firstAsk.length > TITLE_CHARS ? '…' : ''}` : '（无标题）');

export class AgentSessionIndex {
  private readonly file: string;
  private entries: AgentSessionEntry[] | undefined;

  /** minutes：各家会话多久算过期（提示词缓存期，分钟）。 */
  constructor(workdir: string, private readonly minutes: (cli: ModelSpec['cli']) => number) {
    this.file = path.join(workdir, FILE);
  }

  private load(): AgentSessionEntry[] {
    if (!this.entries) {
      try {
        this.entries = existsSync(this.file) ? JSON.parse(readFileSync(this.file, 'utf8')) as AgentSessionEntry[] : [];
      } catch {
        this.entries = [];
      }
    }
    return this.entries;
  }

  private save(): void {
    const cutoff = Date.now() - KEEP_DAYS * 86_400_000;
    this.entries = this.load().filter((entry) => Date.parse(entry.lastUsedAt) >= cutoff);
    mkdirSync(path.dirname(this.file), { recursive: true });
    writeFileSync(this.file, `${JSON.stringify(this.entries, null, 1)}\n`);
  }

  get(sessionId: string): AgentSessionEntry | undefined {
    return this.load().find((entry) => entry.sessionId === sessionId);
  }

  /** 提示词缓存到期的时刻（毫秒）。 */
  expiresAt(entry: AgentSessionEntry): number {
    return Date.parse(entry.lastUsedAt) + this.minutes(entry.cli) * 60_000;
  }

  expired(entry: AgentSessionEntry, now = Date.now()): boolean {
    return now > this.expiresAt(entry);
  }

  /** 与目标节有交集的 session，最近用过的在前；给了 cli 只列这一家的。 */
  overlapping(target: Target, cli?: ModelSpec['cli']): AgentSessionEntry[] {
    // 同一毫秒用过的，后记进来的（数组里靠后的）算新
    return this.load()
      .map((entry, order) => ({ entry, order }))
      .filter(({ entry }) => entry.bookName === target.bookName && entry.startBcv <= target.endBcv && entry.endBcv >= target.startBcv && (!cli || entry.cli === cli))
      .sort((a, b) => b.entry.lastUsedAt.localeCompare(a.entry.lastUsedAt) || b.order - a.order)
      .map(({ entry }) => entry);
  }

  pick(target: Target, spec: ModelSpec, mode: SessionMode = 'auto', sessionId?: string, now = Date.now()): SessionChoice {
    if (sessionId) {
      const chosen = this.get(sessionId);
      return chosen && chosen.cli === spec.cli ? { entry: chosen, reason: 'continue' } : { reason: 'unavailable', previous: chosen };
    }
    const latest = this.overlapping(target, spec.cli)[0];
    if (mode === 'new') return { reason: 'new', previous: latest };
    if (!latest) return { reason: 'none' };
    if (mode === 'auto' && this.expired(latest, now)) return { reason: 'expired', previous: latest };
    return { entry: latest, reason: 'continue' };
  }

  /** 一轮跑完：并入经文范围，更新模型、时间；第一次见到的 session 新建一条。 */
  record(sessionId: string, spec: string, cli: ModelSpec['cli'], target: Target, patch: Partial<Pick<AgentSessionEntry, 'title' | 'firstAsk' | 'chatReady'>> = {}): AgentSessionEntry {
    const at = new Date().toISOString();
    let entry = this.get(sessionId);
    if (!entry) {
      entry = { sessionId, cli, model: spec, ...target, chatReady: false, createdAt: at, lastUsedAt: at };
      this.load().push(entry);
    }
    entry.model = spec;
    entry.lastUsedAt = at;
    if (entry.bookName === target.bookName) {
      entry.startBcv = Math.min(entry.startBcv, target.startBcv);
      entry.endBcv = Math.max(entry.endBcv, target.endBcv);
    }
    if (patch.title) entry.title = patch.title;
    if (patch.firstAsk && !entry.firstAsk) entry.firstAsk = patch.firstAsk;
    if (patch.chatReady) entry.chatReady = true;
    this.save();
    return entry;
  }

  /** 模型给了标题（跑着的时候就可能到）。 */
  setTitle(sessionId: string, title: string): void {
    const entry = this.get(sessionId);
    if (entry && entry.title !== title) {
      entry.title = title;
      this.save();
    }
  }
}
