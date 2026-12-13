/**
 * 扩展学术词典（ext.json 的 lexicon）返回结果的解析，与翻译 briefing 用的按词查询。
 * 本仓库不含任何学术词典：只把词的 Macula 词 id 传给扩展，取回 `{ lexicons: [{ resource, title, glosses, definition? }] }`。
 */
import type { LexiconTool } from '@bs/core';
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

/** 翻译 briefing 查一个词的结果：简义，或出错的原因（briefing 据此告诉模型这次没有学术词典）。 */
export type BriefingGlosses = { glosses: Record<string, string> } | { error: string };

/**
 * 翻译 briefing 用：查一个词，只留 lexicon.briefing 列出的几部（按列出的顺序），每部压成一行简义 `{ 代号: "a; b; c" }`。
 * 没列词典、扩展说没有这个词、这几部都没有这个词时为 undefined；扩展出错（调用失败、返回不了词典、列出的词典都报了原因）时给 error。
 * 出错不影响 briefing 生成，但要报出来：扩展环境坏了（如本机词典程序升级后连不上）时，不能让模型在没有学术词典的情况下照常选词而无人知道。
 */
export async function briefingGlosses(client: ExtClient, lexicon: LexiconTool, wordId: string): Promise<BriefingGlosses | undefined> {
  const wanted = lexicon.briefing ?? [];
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
    const glosses = [...new Set(entry?.glosses.map((gloss) => gloss.trim()).filter(Boolean) ?? [])].slice(0, GLOSS_LIMIT);
    if (glosses.length > 0) out[resource] = glosses.map((gloss) => (gloss.length > GLOSS_CHARS ? `${gloss.slice(0, GLOSS_CHARS)}…` : gloss)).join('; ');
  }
  if (Object.keys(out).length > 0) return { glosses: out };
  const reason = wanted.map((resource) => result.lexicons.find((item) => item.resource === resource)?.reason).find(Boolean);
  return reason ? { error: reason } : undefined;
}
