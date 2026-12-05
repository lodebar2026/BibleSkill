/**
 * 「语法」页：按节反查语法书。config.json 的 grammar 指向扩展 MCP 的工具（ext.json 里登记），本仓库不含任何语法书，
 * 只把节号传过去，把返回的条目与正文整理后转给页面（返回格式见 README「扩展 MCP」）。
 * 列表按 bcv、正文按 (resource, ref) 缓存，只缓存成功的结果。
 */
import type { ExtServers } from './ext-servers.js';
import type { Workspace } from './workspace.js';

export type GrammarItem = {
  type: string;
  group?: string;
  resourceId: string;
  resourceTitle?: string;
  articleName: string;
  articleTitle?: string;
  count: number;
  /** 本机有这部书、能取正文；扩展没给时按有没有书名推断。 */
  owned: boolean;
};

export type GrammarResult = { reference?: string; items: GrammarItem[]; glossary: Record<string, string>; error?: string };
/** html：扩展给了带格式的正文时有（请求时带 format: 'html'，扩展不认就只给 text）。 */
export type GrammarArticle = { title: string; text: string; html?: string; error?: string };

const asText = (value: unknown) => (typeof value === 'string' ? value : undefined);

/** typeGlossary 可以是 { 主题: 说明 }，也可以是 [{ type, description }]。 */
function glossaryOf(value: unknown): Record<string, string> {
  if (Array.isArray(value)) {
    return Object.fromEntries(value.flatMap((item) => {
      const type = asText(item?.type) ?? asText(item?.name);
      const text = asText(item?.description) ?? asText(item?.gloss);
      return type && text ? [[type, text]] : [];
    }));
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
  }
  return {};
}

export function parseGrammarResult(text: string): GrammarResult {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return { items: [], glossary: {}, error: `扩展返回的不是 JSON：${text.slice(0, 200)}` };
  }
  if (parsed.available === false) {
    return { items: [], glossary: {}, error: asText(parsed.reason) ?? '扩展暂时不可用' };
  }
  const items = (Array.isArray(parsed.items) ? parsed.items : []).flatMap((raw): GrammarItem[] => {
    const item = raw as Record<string, unknown>;
    const resourceId = asText(item.resourceId);
    const articleName = asText(item.articleName);
    if (!resourceId || !articleName) return [];
    const resourceTitle = asText(item.resourceTitle) || undefined;
    return [{
      type: asText(item.type) || '其他',
      group: asText(item.group) || undefined,
      resourceId,
      resourceTitle,
      articleName,
      articleTitle: asText(item.articleTitle) || undefined,
      count: typeof item.count === 'number' ? item.count : 0,
      owned: typeof item.owned === 'boolean' ? item.owned : Boolean(resourceTitle),
    }];
  });
  const notFound = parsed.notFound === true && items.length === 0;
  return {
    reference: asText(parsed.reference),
    items,
    glossary: glossaryOf(parsed.typeGlossary),
    error: notFound ? asText(parsed.reason) : undefined,
  };
}

export function parseGrammarArticle(text: string): GrammarArticle {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return { title: '', text };
  }
  if (parsed.available === false || parsed.notFound === true) {
    return { title: asText(parsed.title) ?? '', text: '', error: asText(parsed.reason) ?? '取不到这篇' };
  }
  const html = asText(parsed.html);
  return { title: asText(parsed.title) ?? '', text: asText(parsed.text) ?? '', ...(html ? { html } : {}) };
}

export class Grammar {
  private readonly lists = new Map<number, GrammarResult>();
  private readonly articles = new Map<string, GrammarArticle>();

  constructor(private readonly ws: Workspace, private readonly servers: ExtServers) {}

  get configured(): boolean {
    return Boolean(this.ws.config.grammar);
  }

  get canFetchArticle(): boolean {
    return Boolean(this.ws.config.grammar?.article);
  }

  async lookup(bcv: number, refresh = false): Promise<GrammarResult> {
    const grammar = this.ws.config.grammar;
    if (!grammar) {
      return { items: [], glossary: {}, error: '没有配置语法书反查（ext.json 的 grammar）' };
    }
    if (!refresh && this.lists.has(bcv)) {
      return this.lists.get(bcv)!;
    }
    try {
      const result = parseGrammarResult(await (await this.servers.get(grammar.server)).callText(grammar.tool, { ...grammar.args, bcv }));
      if (!result.error) this.lists.set(bcv, result);
      return result;
    } catch (error) {
      return { items: [], glossary: {}, error: (error as Error).message };
    }
  }

  async article(resource: string, ref: string): Promise<GrammarArticle> {
    const grammar = this.ws.config.grammar;
    if (!grammar?.article) {
      return { title: '', text: '', error: '没有配置取语法书正文的工具（ext.json 的 grammar.article）' };
    }
    const key = `${resource}|${ref}`;
    const cached = this.articles.get(key);
    if (cached) return cached;
    try {
      const article = parseGrammarArticle(await (await this.servers.get(grammar.server)).callText(grammar.article.tool, { ...grammar.article.args, resource, ref, format: 'html' }));
      if (!article.error) this.articles.set(key, article);
      return article;
    } catch (error) {
      return { title: '', text: '', error: (error as Error).message };
    }
  }
}
