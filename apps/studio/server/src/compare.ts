/**
 * 译本对照：按 config.json 的 comparison 调扩展 MCP 工具（ext.json 里登记，如私有扩展的按节取各译本），本仓库不含任何译本或来源。
 * 扩展服务器按工作目录 .mcp.json 里的配置启动一次、常驻复用；结果按 (bcv, 第几次调用) 缓存。
 */
import { connectExt, workdirServer, type ExtClient } from '@bs/mcp-server/ext-client';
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
  private client: Promise<ExtClient> | null = null;
  private readonly cache = new Map<string, ComparisonPart>();

  constructor(private readonly ws: Workspace, private readonly env: NodeJS.ProcessEnv) {}

  get configured(): boolean {
    return Boolean(this.ws.config.comparison);
  }

  get calls(): number {
    return this.ws.config.comparison?.calls.length ?? 0;
  }

  private connect(): Promise<ExtClient> {
    const comparison = this.ws.config.comparison!;
    if (!this.client) {
      const server = workdirServer(this.ws.workdir, comparison.server);
      if (!server) {
        return Promise.reject(new Error(`工作目录 .mcp.json 里没有 ${comparison.server} 服务器：重跑 install.sh --ext`));
      }
      this.client = connectExt(server, { cwd: this.ws.workdir, env: this.env, name: 'bibleskill-studio' });
      this.client.catch(() => {
        this.client = null;
      });
    }
    return this.client;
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
      const text = await (await this.connect()).callText(tool, { ...args, bcv });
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

  async close(): Promise<void> {
    const client = this.client;
    this.client = null;
    await client?.then((item) => item.close()).catch(() => {});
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
