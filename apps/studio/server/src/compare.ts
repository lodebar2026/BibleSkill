/**
 * 译本对照：按 config.json 的 comparison 调扩展 MCP 工具（ext.json 里登记，如私有扩展的按节取各译本），本仓库不含任何译本或来源。
 * 扩展服务器由 ExtServers 启动、常驻复用；结果按 (bcv, 第几次调用) 缓存。
 *
 * 另外：参照项目（config.json 的 reference.projects，对照纠错用）的译文与子句切分直接读目录；对照纠错的差异条目（comparison.json）读、标状态。
 */
import {
  chapterFromBcv,
  bookById,
  bookFromBcv,
  parseComparisonResult,
  readReferenceRange,
  referenceIdMapper,
  type ComparisonPart,
  type ComparisonStatus,
  type ComparisonVerse,
} from '@bs/core';
import { setComparisonStatus } from '@bs/mcp-server/compare';
import type { ExtServers } from './ext-servers.js';
import type { Workspace } from './workspace.js';

export type { ComparisonEntry, ComparisonPart } from '@bs/core';

/** 参照项目一节的译文与子句（原文词连写，嵌入的从句不单独拆出）。 */
export type ReferenceVerse = { name: string; label: string; text: string; clauses: Array<{ id: string; type: string; words: string; text?: string }>; error?: string };

export class Comparison {
  private readonly cache = new Map<string, ComparisonPart>();

  constructor(private readonly ws: Workspace, private readonly servers: ExtServers) {}

  get configured(): boolean {
    return Boolean(this.ws.config.comparison);
  }

  get calls(): number {
    return this.ws.config.comparison?.calls.length ?? 0;
  }

  /** 参照项目名（对照纠错可选的）与要比较的译本代码。 */
  get reference(): { projects: Array<{ name: string; label?: string }>; versions: string[] } {
    const reference = this.ws.config.reference;
    return { projects: (reference?.projects ?? []).map(({ name, label }) => ({ name, label })), versions: reference?.versions ?? [] };
  }

  /** 第 call 次调用的结果；工具出错时 error 里写原因，不抛出。 */
  async lookup(bcv: number, call: number, refresh = false): Promise<ComparisonPart> {
    const comparison = this.ws.config.comparison;
    if (!comparison || !comparison.calls[call]) {
      return { call, entries: [], error: '没有配置译本对照（ext.json 的 comparison）' };
    }
    const key = `${bcv}|${call}`;
    if (!refresh && this.cache.has(key)) {
      return this.cache.get(key)!;
    }
    const { tool, args, testament } = comparison.calls[call];
    if (testament && (testament === 'ot') !== (Math.floor(bcv / 1_000_000) <= 39)) {
      return { call, entries: [] };
    }
    let part: ComparisonPart;
    try {
      const text = await (await this.servers.get(comparison.server)).callText(tool, { ...args, bcv });
      part = parseComparisonResult(call, text);
    } catch (error) {
      return { call, entries: [], error: (error as Error).message };
    }
    // 外站一时取不到的条目不缓存，下次再取
    if (!part.error && part.entries.every((entry) => !entry.error)) {
      this.cache.set(key, part);
    }
    return part;
  }

  /** 各参照项目这一节的译文与子句切分（每次都读盘：参照项目可能正在改）。 */
  async referenceVerse(bcv: number): Promise<ReferenceVerse[]> {
    const { db } = this.ws.deps;
    const mapId = referenceIdMapper(db);
    const bookName = bookById(bookFromBcv(bcv)).name;
    const tokens = db.tokensInRange(bcv, bcv);
    const result: ReferenceVerse[] = [];
    for (const project of this.ws.config.reference?.projects ?? []) {
      const label = project.label ?? project.name;
      try {
        const data = await readReferenceRange(project.root, bookName, bcv, bcv, mapId);
        const textOf = new Map(data.texts.map((text) => [text.clauseId, text]));
        result.push({
          name: project.name,
          label,
          text: data.texts.filter((text) => text.span > 0).map((text) => text.text).join(' '),
          clauses: data.clauses.map((clause) => ({
            id: clause.id.replace(/^\d+?(\d{3})([a-z]+)$/, (_, verse: string, sub: string) => `${Number(verse)}${sub}`),
            type: clause.type,
            words: tokens.filter((token) => token.id >= clause.firstWordId && token.id <= clause.lastWordId).map((token) => token.surface).join(' '),
            text: textOf.get(clause.id)?.text,
          })),
        });
      } catch (error) {
        result.push({ name: project.name, label, text: '', clauses: [], error: (error as Error).message });
      }
    }
    return result;
  }

  /** 这一节的对照纠错结果；没对照过为 null。 */
  async items(bcv: number): Promise<ComparisonVerse | null> {
    const bookName = bookById(bookFromBcv(bcv)).name;
    const verses = await this.ws.deps.store.readComparison(bookName, chapterFromBcv(bcv));
    return verses.find((verse) => verse.bcv === bcv) ?? null;
  }

  setStatus(ids: string[], status: ComparisonStatus, note?: string) {
    return setComparisonStatus(this.ws.deps, ids, status, note);
  }
}
