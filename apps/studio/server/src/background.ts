/**
 * 「背景」页与地图：一段经文的地点、人物、事件与年代。
 * config.json 配了 background 时调扩展（ext.json 里登记，本仓库不含这些数据），扩展不可用时退回数据库里的公开专名数据（TIPNR）；
 * 专名词（tokens）总由数据库算，有扩展时再对到扩展的实体上。结果按范围缓存，实体与注释另外缓存，都只缓存成功的。
 */
import { backgroundFromDb, emptyBackground, entityFromDb, mapTokensToExt, parseExtBackground, parseExtEntity, type BackgroundResult, type BgEntity } from '@bs/core';
import type { ExtServers } from './ext-servers.js';
import type { Workspace } from './workspace.js';

export type BgCommentary = { reference?: string; sections: Array<{ ref: string; text: string }>; error?: string };

const asText = (value: unknown) => (typeof value === 'string' ? value : undefined);

export function parseCommentary(text: string): BgCommentary {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return { sections: [], error: `扩展返回的不是 JSON：${text.slice(0, 200)}` };
  }
  if (parsed.available === false) return { sections: [], error: asText(parsed.reason) ?? '扩展暂时不可用' };
  // 扩展每段都带着所属大段的标题（「42:1-38 / The Brothers’ …」），前面已出现的开头几段去掉
  const seen = new Set<string>();
  const sections = (Array.isArray(parsed.sections) ? parsed.sections : []).flatMap((item) => {
    const paragraphs = (asText(item?.text) ?? '').split(/\n{2,}/);
    while (paragraphs.length && seen.has(paragraphs[0].trim())) paragraphs.shift();
    for (const paragraph of paragraphs) seen.add(paragraph.trim());
    const body = paragraphs.join('\n\n').trim();
    return body ? [{ ref: asText(item?.ref) ?? '', text: body }] : [];
  });
  return { reference: asText(parsed.reference), sections, ...(sections.length === 0 && asText(parsed.reason) ? { error: asText(parsed.reason) } : {}) };
}

export class Background {
  private readonly passages = new Map<string, BackgroundResult>();
  private readonly entities = new Map<string, BgEntity>();
  private readonly commentaries = new Map<string, BgCommentary>();

  constructor(private readonly ws: Workspace, private readonly servers: ExtServers) {}

  get configured(): boolean {
    return Boolean(this.ws.config.background);
  }

  get hasCommentary(): boolean {
    return Boolean(this.ws.config.background?.commentary);
  }

  private get db() {
    return this.ws.deps.db;
  }

  async passage(fromBcv: number, toBcv: number, refresh = false): Promise<BackgroundResult> {
    const bounds = this.db.verseBounds(fromBcv, toBcv);
    if (!bounds) return emptyBackground('none', true);
    const { start: startBcv, end: endBcv } = bounds;
    const key = `${startBcv}-${endBcv}`;
    if (!refresh && this.passages.has(key)) return this.passages.get(key)!;
    const pub = backgroundFromDb(this.db, startBcv, endBcv);
    const config = this.ws.config.background;
    if (!config) return pub;
    let ext: BackgroundResult;
    try {
      ext = parseExtBackground(await (await this.servers.get(config.server)).callText(config.tool, { ...config.args, startBcv, endBcv }));
    } catch (error) {
      ext = emptyBackground('ext', false, (error as Error).message);
    }
    if (!ext.available) {
      return { ...pub, available: false, reason: ext.reason };
    }
    const rows = this.db.tipnrTokens(startBcv, endBcv);
    const kinds = new Map<string, 'person' | 'place'>([...pub.places.map((item) => [item.id, 'place'] as const), ...pub.people.map((item) => [item.id, 'person'] as const)]);
    const names = new Map([...pub.places, ...pub.people].map((item) => [item.id, item.nameEn]));
    const result = { ...ext, tokens: mapTokensToExt(rows, kinds, names, ext) };
    this.passages.set(key, result);
    return result;
  }

  /** 扩展的实体 id 以 # / @ 开头；TIPNR 的形如 Joseph@Gen.30.24。给了范围时标出本段也出现的亲属。 */
  async entity(id: string, startBcv?: number, endBcv?: number): Promise<BgEntity | { error: string }> {
    const config = this.ws.config.background;
    const isExt = /^[#@]/.test(id);
    if (!isExt) {
      return entityFromDb(this.db, id, startBcv, endBcv) ?? { error: `没有 ${id}` };
    }
    if (!config?.entity) return { error: '没有配置取人物、地点详情的工具（ext.json 的 background.entity）' };
    let entity = this.entities.get(id);
    if (!entity) {
      try {
        const parsed = parseExtEntity(await (await this.servers.get(config.server)).callText(config.entity.tool, { ...config.entity.args, id }));
        if ('error' in parsed && !('id' in parsed)) return parsed;
        entity = parsed as BgEntity;
        this.entities.set(id, entity);
      } catch (error) {
        return { error: (error as Error).message };
      }
    }
    const bounds = startBcv && endBcv ? this.db.verseBounds(startBcv, endBcv) : undefined;
    const passage = bounds ? this.passages.get(`${bounds.start}-${bounds.end}`) : undefined;
    const present = new Set(passage?.people.map((person) => person.id) ?? []);
    return { ...entity, family: entity.family.map((item) => ({ ...item, inRange: present.has(item.id) })) };
  }

  async commentary(fromBcv: number, toBcv: number): Promise<BgCommentary> {
    const config = this.ws.config.background;
    if (!config?.commentary) return { sections: [], error: '没有配置背景注释（ext.json 的 background.commentary）' };
    const bounds = this.db.verseBounds(fromBcv, toBcv);
    if (!bounds) return { sections: [] };
    const { start: startBcv, end: endBcv } = bounds;
    const key = `${startBcv}-${endBcv}`;
    const cached = this.commentaries.get(key);
    if (cached) return cached;
    try {
      const result = parseCommentary(await (await this.servers.get(config.server)).callText(config.commentary.tool, { ...config.commentary.args, startBcv, endBcv }));
      if (!result.error) this.commentaries.set(key, result);
      return result;
    } catch (error) {
      return { sections: [], error: (error as Error).message };
    }
  }
}
