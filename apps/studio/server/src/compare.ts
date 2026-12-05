/**
 * 译本对照：按 config.json 的 comparison 调扩展 MCP 工具（ext.json 里登记，如私有扩展的按节取各译本），本仓库不含任何译本或来源。
 * 扩展服务器由 ExtServers 启动、常驻复用；结果按 (bcv, 第几次调用) 缓存。
 */
import type { ExtServers } from './ext-servers.js';
import type { Workspace } from './workspace.js';

export type ComparisonEntry = {
  version: string;
  label: string;
  text: string;
  footnotes?: Array<{ marker: string; note: string }>;
  mappingNote?: string;
  error?: string;
  sourceUrl?: string;
};

export type ComparisonPart = { call: number; entries: ComparisonEntry[]; reference?: string; error?: string };

export class Comparison {
  private readonly cache = new Map<string, ComparisonPart>();

  constructor(private readonly ws: Workspace, private readonly servers: ExtServers) {}

  get configured(): boolean {
    return Boolean(this.ws.config.comparison);
  }

  get calls(): number {
    return this.ws.config.comparison?.calls.length ?? 0;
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
      part = parseResult(call, text);
    } catch (error) {
      return { call, entries: [], error: (error as Error).message };
    }
    // 外站一时取不到的条目不缓存，下次再取
    if (!part.error && part.entries.every((entry) => !entry.error)) {
      this.cache.set(key, part);
    }
    return part;
  }
}

function parseResult(call: number, text: string): ComparisonPart {
  try {
    const parsed = JSON.parse(text) as { reference?: string; entries?: ComparisonEntry[]; note?: string };
    if (Array.isArray(parsed.entries)) {
      return { call, reference: parsed.reference, entries: parsed.entries };
    }
  } catch {
    // 不是 JSON：整段当一条显示
  }
  return { call, entries: [{ version: `#${call + 1}`, label: '扩展返回', text }] };
}
