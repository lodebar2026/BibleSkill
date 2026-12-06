/**
 * 扩展学术词典（ext.json 的 lexicon）返回结果的解析，与翻译 briefing 用的按词查询。
 * 本仓库不含任何学术词典：只把词的 Macula 词 id 传给扩展，取回 `{ lexicons: [{ resource, title, glosses, definition? }] }`。
 */
import type { LexiconTool } from '@bs/core';
import type { ExtClient } from './ext-client.js';

export type ExtLexiconEntry = { resource: string; title: string; glosses: string[]; definition?: string };
export type ExtResult = { lexicons: ExtLexiconEntry[]; error?: string };

type RawEntry = { resource?: string; resourceTitle?: string; title?: string; glosses?: string[]; definition?: string };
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
    return { lexicons: [], error: parsed.reason ?? '扩展里找不到这个词' };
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
    })),
  };
}

/** briefing 里每部词典最多给几条简义、每条最多几个字。 */
const GLOSS_LIMIT = 3;
const GLOSS_CHARS = 40;

/**
 * 翻译 briefing 用：查一个词，只留 lexicon.briefing 列出的几部（按列出的顺序），每部压成一行简义 `{ 代号: "a; b; c" }`。
 * 查不到、出错时为 undefined（briefing 照常生成）。
 */
export async function briefingGlosses(client: ExtClient, lexicon: LexiconTool, wordId: string): Promise<Record<string, string> | undefined> {
  const wanted = lexicon.briefing ?? [];
  if (wanted.length === 0) return undefined;
  let result: ExtResult;
  try {
    result = parseExtResult(await client.callText(lexicon.tool, { ...lexicon.args, wordId, detail: 'gloss', sources: [] }));
  } catch {
    return undefined;
  }
  const out: Record<string, string> = {};
  for (const resource of wanted) {
    const entry = result.lexicons.find((item) => item.resource === resource);
    const glosses = [...new Set(entry?.glosses.map((gloss) => gloss.trim()).filter(Boolean) ?? [])].slice(0, GLOSS_LIMIT);
    if (glosses.length > 0) out[resource] = glosses.map((gloss) => (gloss.length > GLOSS_CHARS ? `${gloss.slice(0, GLOSS_CHARS)}…` : gloss)).join('; ');
  }
  return Object.keys(out).length > 0 ? out : undefined;
}
