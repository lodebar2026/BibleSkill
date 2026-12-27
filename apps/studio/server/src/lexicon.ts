/**
 * 「词典」页：按词查词典。
 * - 本库：词的词法、义项与公开词典（UBS 中文词典逐义项、STEPBible 简明词典）。
 * - 扩展：config.json 的 lexicon 指向的扩展 MCP 工具（ext.json 里登记）。本仓库不含任何学术词典，
 *   只把词换成 Macula 词 id 传过去，并把返回的 `{ lexicons: [{ resource, title, glosses, definition? }] }` 原样转给页面。
 */
import { hereSense, maculaVersePrefix, morphZh, parseSenses, type BibleDb, type LexiconSense } from '@bs/core';
import { parseExtResult, type ExtLexiconEntry, type ExtResult } from '@bs/mcp-server/ext-lexicon';
import type { ExtServers } from './ext-servers.js';
import type { Workspace } from './workspace.js';

export { hereSense, maculaVersePrefix, parseExtResult };
export type { ExtLexiconEntry, ExtResult };

/** places：前几节（英文节号）；verses：出处共几节。 */
export type LocalSense = LexiconSense & { here: boolean; places: Array<{ bcv: number }>; verses: number };

export type LocalLexicon = {
  id: string;
  bcv: number;
  surface: string;
  lemma: string;
  translit: string;
  strong: string;
  morph: string;
  morphExpansion: string | null;
  /** 词法说明的中文（词卡显示）。 */
  morphZh: string | null;
  glossZh: string | null;
  glossEn: string;
  sense: string | null;
  ubs: { lemma: string; pos: string | null; senses: LocalSense[] } | null;
  step: Array<{ strong: string; lemma: string; gloss: string; definition: string }>;
};

export type ExtArticle = { resource: string; title: string; html: string; error?: string };

/** 出处列几节（每节要查一次库换成英文节号；同一节出现几次只列一次）。 */
const PLACE_LIMIT = 10;

export function localLexicon(db: BibleDb, tokenId: string): LocalLexicon {
  const token = db.tokensByIds([tokenId]).get(tokenId);
  if (!token) {
    throw new Error(`找不到词 ${tokenId}`);
  }
  const entries = db.lookupLexicon(token.strong);
  const ubsEntry = entries.find((entry) => entry.source === 'UBS-zh');
  let ubs: LocalLexicon['ubs'] = null;
  if (ubsEntry) {
    const senses = parseSenses(ubsEntry.senses);
    const here = hereSense(senses, token, db.maculaIds(tokenId));
    const bcvOf = new Map<string, number | null>();
    ubs = {
      lemma: ubsEntry.lemma,
      pos: ubsEntry.pos,
      senses: senses.map((sense, index) => ({
        ...sense,
        here: index === here,
        places: [...new Set(sense.refs.map(maculaVersePrefix).filter((prefix): prefix is string => Boolean(prefix)))].slice(0, PLACE_LIMIT).flatMap((prefix) => {
          if (!bcvOf.has(prefix)) bcvOf.set(prefix, db.bcvOfMaculaVerse(prefix));
          const bcv = bcvOf.get(prefix);
          return bcv ? [{ bcv }] : [];
        }),
        verses: new Set(sense.refs.map(maculaVersePrefix)).size,
      })),
    };
  }
  return {
    id: token.id,
    bcv: token.bcv,
    surface: token.surface,
    lemma: token.lemma,
    translit: token.translit,
    strong: token.strong,
    morph: token.morph,
    morphExpansion: db.morphExpansion(token.morph),
    morphZh: morphZh(db.morphExpansion(token.morph), db.nextMorph(token)),
    glossZh: token.glossZh,
    glossEn: token.glossEn,
    sense: token.sense,
    ubs,
    step: entries.filter((entry) => entry.source !== 'UBS-zh').map(({ strong, lemma, gloss, definition }) => ({ strong, lemma, gloss, definition })),
  };
}

type RawEntry = { resource?: string; resourceTitle?: string; title?: string; html?: string; notFound?: boolean; reason?: string | null };
type RawResult = { found?: boolean; reason?: string; lexicons?: unknown };

export function parseExtArticle(resource: string, text: string): ExtArticle {
  let parsed: RawResult & RawEntry;
  try {
    parsed = JSON.parse(text) as RawResult & RawEntry;
  } catch {
    return { resource, title: resource, html: '', error: text.slice(0, 300) || '扩展返回的不是 JSON' };
  }
  const article = (parsed.lexicons ?? Object.entries(parsed).find(([key, value]) => /lexicons$/i.test(key) && value)?.[1] ?? parsed) as RawEntry & { available?: boolean };
  const title = article.title ?? article.resourceTitle ?? resource;
  if (article.available === false || article.notFound || !article.html) {
    return { resource, title, html: '', error: article.reason ?? (parsed.found === false ? parsed.reason : undefined) ?? '这部词典里没有这个词' };
  }
  return { resource, title, html: article.html };
}

export class Lexicon {
  private readonly cache = new Map<string, string>();

  constructor(private readonly ws: Workspace, private readonly servers: ExtServers) {}

  get configured(): boolean {
    return Boolean(this.ws.config.lexicon);
  }

  local(tokenId: string): LocalLexicon {
    return localLexicon(this.ws.deps.db, tokenId);
  }

  /** 调扩展；只缓存成功的结果。 */
  private async call(tokenId: string, extra: Record<string, unknown>, ok: (text: string) => boolean): Promise<string> {
    const lexicon = this.ws.config.lexicon;
    if (!lexicon) {
      throw new Error('没有配置扩展词典（ext.json 的 lexicon）');
    }
    const wordId = this.ws.deps.db.maculaIds(tokenId)[0];
    if (!wordId) {
      throw new Error('这个词没有对上 Macula，查不了扩展词典');
    }
    const key = JSON.stringify([wordId, extra]);
    const cached = this.cache.get(key);
    if (cached !== undefined) return cached;
    const text = await (await this.servers.get(lexicon.server)).callText(lexicon.tool, { ...lexicon.args, wordId, ...extra });
    if (ok(text)) this.cache.set(key, text);
    return text;
  }

  async ext(tokenId: string, detail: 'gloss' | 'definition'): Promise<ExtResult> {
    try {
      return parseExtResult(await this.call(tokenId, { detail, sources: [] }, (text) => !parseExtResult(text).error));
    } catch (error) {
      return { lexicons: [], error: (error as Error).message };
    }
  }

  async article(tokenId: string, resource: string): Promise<ExtArticle> {
    try {
      return parseExtArticle(resource, await this.call(tokenId, { detail: 'full', resource, sources: [] }, (text) => !parseExtArticle(resource, text).error));
    } catch (error) {
      return { resource, title: resource, html: '', error: (error as Error).message };
    }
  }
}
