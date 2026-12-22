/**
 * 扩展学术词典（ext.json 的 lexicon）返回结果的解析，与翻译 briefing 用的按词查询。
 * 本仓库不含任何学术词典：只把词的 Macula 词 id 传给扩展，取回 `{ lexicons: [{ resource, title, glosses, definition? }] }`。
 */
import { lexiconClass, type LexiconTool } from '@bs/core';
import type { ExtClient } from './ext-client.js';

/** reason：这部词典没查到的原因（扩展给了才有）。 */
export type ExtLexiconEntry = { resource: string; title: string; glosses: string[]; definition?: string; reason?: string };
/** notFound：扩展明说没有这个词（不是出错）。 */
export type ExtResult = { lexicons: ExtLexiconEntry[]; error?: string; notFound?: boolean };

type RawEntry = { resource?: string; resourceTitle?: string; title?: string; glosses?: string[]; definition?: string; reason?: string | null };
type RawResult = { found?: boolean; reason?: string; lexicons?: unknown };

/** 扩展返回的 JSON 里取词典列表：字段名 lexicons，或扩展自己的同类字段（数组，或 {available:false, reason}）。 */
export function parseExtResult(text: string): ExtResult {
  let parsed: RawResult;
  try {
    parsed = JSON.parse(text) as RawResult;
  } catch {
    return { lexicons: [], error: text.slice(0, 300) || '扩展返回的不是 JSON' };
  }
  if (parsed.found === false) {
    return { lexicons: [], error: parsed.reason ?? '扩展里找不到这个词', notFound: true };
  }
  const list = parsed.lexicons ?? Object.entries(parsed).find(([key, value]) => key !== 'entries' && /lexicons$/i.test(key) && value)?.[1];
  if (!Array.isArray(list)) {
    const reason = (list as { reason?: string } | undefined)?.reason;
    return { lexicons: [], error: reason ?? '扩展没有返回词典' };
  }
  return {
    lexicons: (list as RawEntry[]).filter((item) => item.resource).map((item) => ({
      resource: item.resource!,
      title: item.title ?? item.resourceTitle ?? item.resource!,
      glosses: item.glosses ?? [],
      ...(item.definition ? { definition: item.definition } : {}),
      ...(item.reason ? { reason: item.reason } : {}),
    })),
  };
}

/** briefing 里每部词典最多给几条简义、每条最多几个字。 */
const GLOSS_LIMIT = 3;
const GLOSS_CHARS = 40;

/** 翻译 briefing 查一个词的结果：简义（resource 是有简义的第一部，按出处取义项时查它的全文），或出错的原因。 */
export type BriefingGlosses = { glosses: Record<string, string>; resource: string } | { error: string };

/**
 * 翻译 briefing 用：查一个词，只留 resources（不给时为 lexicon.briefing）列出的几部（按列出的顺序），每部压成一行简义 `{ 代号: "a; b; c" }`。
 * 没列词典、扩展说没有这个词、只是列出的几部里没有这个词（别的词典有）时为 undefined。
 * 扩展出错时给 error：调用失败、返回的不是词典结果、返回的词典全都没有简义而报了原因（扩展整个坏了，如本机词典程序升级后连不上，
 * 每部词典都报同一个错；某部词典里没有这个词时，别的词典照样有简义，不算）。briefing 遇到 error 就停下，不在没有学术词典的情况下选词。
 */
export async function briefingGlosses(client: ExtClient, lexicon: LexiconTool, wordId: string, resources?: string[]): Promise<BriefingGlosses | undefined> {
  const wanted = resources ?? lexicon.briefing ?? [];
  if (wanted.length === 0) return undefined;
  let result: ExtResult;
  try {
    result = parseExtResult(await client.callText(lexicon.tool, { ...lexicon.args, wordId, detail: 'gloss', sources: [] }));
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
  if (result.notFound) return undefined;
  if (result.error) return { error: result.error };
  const out: Record<string, string> = {};
  for (const resource of wanted) {
    const entry = result.lexicons.find((item) => item.resource === resource);
    // 有的词典的简义里混着义项小字母（「land; territory; a」）：一两个字母的不算
    const glosses = [...new Set(entry?.glosses.map((gloss) => gloss.trim()).filter((gloss) => gloss.length > 2 || /[^a-z]/i.test(gloss)) ?? [])].slice(0, GLOSS_LIMIT);
    if (glosses.length > 0) out[resource] = glosses.map((gloss) => (gloss.length > GLOSS_CHARS ? `${gloss.slice(0, GLOSS_CHARS)}…` : gloss)).join('; ');
  }
  const first = Object.keys(out)[0];
  if (first) return { glosses: out, resource: first };
  const broken = result.lexicons.length > 0 && result.lexicons.every((item) => item.glosses.length === 0);
  const reason = result.lexicons.map((item) => item.reason).find(Boolean);
  return broken && reason ? { error: reason } : undefined;
}

/** 一部词典的释义最多给几个字（一般约 2 KB）。 */
const DEFINITION_CHARS = 6000;

/**
 * lookup_lexicon 用：按 resources 的顺序取一个词的释义（detail: definition），给第一部有这个词的。一次只向扩展要一部，不取整篇词条。
 * 都没有这个词时为 undefined；扩展出错时给 error。
 */
export async function lexiconDefinition(client: ExtClient, lexicon: LexiconTool, wordId: string, resources: string[]): Promise<ExtLexiconEntry | { error: string } | undefined> {
  let reason: string | undefined;
  for (const resource of resources) {
    let result: ExtResult;
    try {
      result = parseExtResult(await client.callText(lexicon.tool, { ...lexicon.args, wordId, detail: 'definition', resource, sources: [] }));
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
    if (result.notFound) return undefined;
    if (result.error) return { error: result.error };
    const entry = result.lexicons.find((item) => item.resource === resource);
    if (entry && (entry.definition || entry.glosses.length > 0)) {
      const { definition } = entry;
      return definition && definition.length > DEFINITION_CHARS ? { ...entry, definition: `${definition.slice(0, DEFINITION_CHARS)}…（已截断）` } : entry;
    }
    reason ??= entry?.reason;
  }
  return reason ? { error: reason } : undefined;
}

/**
 * 取一部词典里这个词的整篇词条（HTML），按出处找本处义项用。扩展返回 `{ html }`（或同类字段里的 html）。
 * 出错时给 error（同样让 briefing 停下）；词典里没有这个词时为 undefined。
 */
export async function fullArticle(client: ExtClient, lexicon: LexiconTool, wordId: string, resource: string): Promise<{ html: string } | { error: string } | undefined> {
  let text: string;
  try {
    text = await client.callText(lexicon.tool, { ...lexicon.args, wordId, detail: 'full', resource, sources: [] });
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return { error: text.slice(0, 300) || '扩展返回的不是 JSON' };
  }
  const holders = [parsed, ...Object.entries(parsed).filter(([key]) => /lexicons?$/i.test(key)).map(([, value]) => value)]
    .flatMap((value) => (Array.isArray(value) ? value : [value])) as Array<{ resource?: string; html?: string; notFound?: boolean; reason?: string | null }>;
  const entry = holders.find((item) => item && typeof item.html === 'string' && item.html && (!item.resource || item.resource === resource));
  if (entry) return { html: entry.html! };
  const failed = holders.find((item) => item && item.notFound && item.reason);
  // 前面已经取到过这部词典的简义，全文却取不到，多半是扩展出了问题
  return failed ? { error: failed.reason! } : undefined;
}

/**
 * 这个词按 lexicon.briefingBy 用哪几部词典（第一部是主力）：取第一条对得上的规则；没有对上的为 undefined（照 lexicon.briefing）。
 * 旧约是书卷号 1–39（bcv 的百万位）；冠词、宾格标记、后缀等没有词类的词对不上带 pos 的规则。
 */
export function ruleResources(lexicon: LexiconTool, token: { id: string; bcv: number; morph: string }): string[] | undefined {
  const testament = Math.floor(token.bcv / 1_000_000) <= 39 ? 'ot' : 'nt';
  const { lang, pos } = lexiconClass(token);
  const rule = (lexicon.briefingBy ?? []).find((item) => (!item.testament || item.testament === testament)
    && (!item.lang || item.lang === lang)
    && (!item.pos || (pos !== undefined && [item.pos].flat().includes(pos))));
  return rule ? [...new Set(rule.resources)] : undefined;
}
