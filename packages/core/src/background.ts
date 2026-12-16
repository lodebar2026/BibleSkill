/**
 * 「背景」面板的统一数据格式：一段经文涉及的地点、人物、事件与时代分期。
 * 两种来源共用这一格式：扩展（config.json 的 background，中文、带年代与事件）与公开数据（数据库里的 TIPNR，英文、没有事件与年代）。
 * 专名词（tokens：原文词 id → 实体 id）一律由公开数据算：词的 Strong 号与节号都对得上 TIPNR 实体；有扩展时再按名字与出现的节对到扩展的实体上。
 * 本模块不碰数据库与文件，前端也引用（焦点联动的推导见 relatedIds、routeOf）。
 */

/** 经文区间（bcv，含两端）。 */
export type BgSpan = { start: number; end: number };

export type BgPlace = {
  id: string;
  name: string;
  nameEn: string;
  /** 名字后括注的类别，如「国家」「城市」。 */
  qualifier?: string;
  /** 简介 HTML，经文链接为 <a data-bcv="起-止">。 */
  description: string;
  lat?: number;
  lon?: number;
  /** 区域范围 [西, 南, 东, 北]；城镇等点状地点没有。 */
  bbox?: [number, number, number, number];
  /** 位置是推测的。 */
  probable: boolean;
  /** 本段里出现的节；空表示本段没提到（如事件关联的地点）。 */
  verses: number[];
};

export type BgPerson = { id: string; name: string; nameEn: string; qualifier?: string; summary: string; verses: number[] };

/** 年代：负数为公元前。 */
export type BgDate = { start: number; end: number; label: string };

export type BgEvent = {
  id: string;
  title: string;
  description: string;
  refs: BgSpan[];
  parentId?: string;
  date?: BgDate;
  placeIds: string[];
  personIds: string[];
  verses: number[];
};

export type BgEra = { title: string; group: string; start: number; end: number };

export type BackgroundResult = {
  places: BgPlace[];
  people: BgPerson[];
  events: BgEvent[];
  eras: BgEra[];
  /** 原文词 id → 实体 id。 */
  tokens: Record<string, string>;
  /** ext：扩展；public：公开数据（TIPNR）；none：都没有。 */
  source: 'ext' | 'public' | 'none';
  /** 配置了扩展却取不到时为 false，reason 说明原因（这时退回公开数据）。 */
  available: boolean;
  reason?: string;
  /** 范围太长，只取了前面一部分。 */
  truncated?: boolean;
};

/** 近亲分组，家谱按它排：父母在上，兄弟姐妹居中，配偶在旁，子女在下。 */
export type BgRelationGroup = 'parent' | 'sibling' | 'spouse' | 'child';

export type BgRelative = { id: string; name: string; relation: string; relationTitle: string; group: BgRelationGroup; inRange: boolean };

export type BgEntity = {
  id: string;
  kind: 'person' | 'place';
  name: string;
  nameEn: string;
  qualifier?: string;
  description: string;
  roles: Array<{ title: string; description?: string; refs: BgSpan[] }>;
  family: BgRelative[];
  error?: string;
};

const GROUPS: Record<string, BgRelationGroup> = {
  father: 'parent', mother: 'parent', parent: 'parent',
  brother: 'sibling', sister: 'sibling', halfbrother: 'sibling', halfsister: 'sibling', sibling: 'sibling',
  husband: 'spouse', wife: 'spouse', spouse: 'spouse', concubine: 'spouse',
  son: 'child', daughter: 'child', child: 'child',
};

export function relationGroup(relation: string): BgRelationGroup | undefined {
  return GROUPS[relation.toLowerCase()];
}

const RELATION_TITLES: Record<string, string> = { father: '父亲', mother: '母亲', sibling: '兄弟姐妹', spouse: '配偶', child: '子女' };

// ── 公开数据（TIPNR） ─────────────────────────────────────────────

export type TipnrRow = { id: string; kind: 'person' | 'place'; name: string; summary: string; article: string; lat: number | null; lon: number | null; family: string };

/** 读公开数据要用的几条查询，BibleDb 实现；库里没有 TIPNR 表时 hasTipnr() 为 false。 */
export interface TipnrSource {
  hasTipnr(): boolean;
  /** 范围内出现的实体与节。 */
  tipnrInRange(startBcv: number, endBcv: number): Array<TipnrRow & { bcv: number }>;
  tipnrEntities(ids: string[]): TipnrRow[];
  /** 范围内的专名词：Strong 号与节号都对得上的 (词 id, 节, 实体 id)。 */
  tipnrTokens(startBcv: number, endBcv: number): Array<{ tokenId: string; bcv: number; entityId: string }>;
}

export function emptyBackground(source: BackgroundResult['source'], available: boolean, reason?: string): BackgroundResult {
  return { places: [], people: [], events: [], eras: [], tokens: {}, source, available, ...(reason ? { reason } : {}) };
}

/** 公开数据：只算有专名词落在本段的实体（TIPNR 的出处表比词更宽，如代词「他」也记成出处），按首次出现排序。 */
export function backgroundFromDb(db: TipnrSource, startBcv: number, endBcv: number): BackgroundResult {
  if (!db.hasTipnr()) return emptyBackground('none', true);
  const tokenRows = db.tipnrTokens(startBcv, endBcv);
  const verses = new Map<string, Set<number>>();
  for (const row of tokenRows) {
    if (!verses.has(row.entityId)) verses.set(row.entityId, new Set());
    verses.get(row.entityId)!.add(row.bcv);
  }
  const rows = db.tipnrEntities([...verses.keys()]);
  const order = (id: string) => Math.min(...verses.get(id)!);
  rows.sort((a, b) => order(a.id) - order(b.id));
  const result = emptyBackground('public', true);
  for (const row of rows) {
    const list = [...verses.get(row.id)!].sort((a, b) => a - b);
    if (row.kind === 'place') {
      result.places.push({
        id: row.id, name: row.name, nameEn: row.name, description: row.article || row.summary,
        ...(row.lat !== null && row.lon !== null ? { lat: row.lat, lon: row.lon } : {}),
        probable: false, verses: list,
      });
    } else {
      result.people.push({ id: row.id, name: row.name, nameEn: row.name, summary: row.summary, verses: list });
    }
  }
  result.tokens = Object.fromEntries(tokenRows.map((row) => [row.tokenId, row.entityId]));
  return result;
}

/** 公开数据里一个实体的简介与近亲；inRange：这位亲属在本段也出现。 */
export function entityFromDb(db: TipnrSource, id: string, startBcv?: number, endBcv?: number): BgEntity | undefined {
  const [row] = db.tipnrEntities([id]);
  if (!row) return undefined;
  const family = JSON.parse(row.family) as Array<{ id: string; relation: string }>;
  const names = new Map(db.tipnrEntities(family.map((item) => item.id)).map((item) => [item.id, item.name]));
  const present = startBcv && endBcv ? new Set(db.tipnrTokens(startBcv, endBcv).map((item) => item.entityId)) : new Set<string>();
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    nameEn: row.name,
    description: row.article || row.summary,
    roles: [],
    family: family.map((item) => ({
      id: item.id,
      name: names.get(item.id) ?? item.id.split('@')[0],
      relation: item.relation,
      relationTitle: RELATION_TITLES[item.relation] ?? item.relation,
      group: relationGroup(item.relation) ?? 'sibling',
      inRange: present.has(item.id),
    })),
  };
}

// ── 扩展结果 ─────────────────────────────────────────────────────

const str = (value: unknown) => (typeof value === 'string' ? value : '');
const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);
const numbers = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is number => typeof item === 'number') : []);
const strings = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);
const spans = (value: unknown): BgSpan[] => (Array.isArray(value) ? value : []).flatMap((item) => {
  const start = num(item?.start);
  const end = num(item?.end) ?? start;
  return start !== undefined && end !== undefined ? [{ start, end }] : [];
});
const records = (value: unknown) => (Array.isArray(value) ? value : []).filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object');

/** 扩展 get_passage_background 的返回（格式见 README「扩展 MCP」）→ 统一格式；tokens 另算。 */
export function parseExtBackground(text: string): BackgroundResult {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return emptyBackground('ext', false, `扩展返回的不是 JSON：${text.slice(0, 200)}`);
  }
  if (parsed.available === false) return emptyBackground('ext', false, str(parsed.reason) || '扩展暂时不可用');
  const places: BgPlace[] = records(parsed.places).flatMap((item) => {
    const id = str(item.id);
    if (!id) return [];
    const lat = num(item.lat);
    const lon = num(item.lon);
    const bbox = numbers(item.bbox);
    return [{
      id, name: str(item.name) || id, nameEn: str(item.nameEn), ...(str(item.qualifier) ? { qualifier: str(item.qualifier) } : {}),
      description: str(item.description),
      ...(lat !== undefined && lon !== undefined ? { lat, lon } : {}),
      ...(bbox.length === 4 ? { bbox: bbox as [number, number, number, number] } : {}),
      probable: item.probable === true, verses: numbers(item.verses),
    }];
  });
  const people: BgPerson[] = records(parsed.people).flatMap((item) => {
    const id = str(item.id);
    return id ? [{ id, name: str(item.name) || id, nameEn: str(item.nameEn), ...(str(item.qualifier) ? { qualifier: str(item.qualifier) } : {}), summary: str(item.summary), verses: numbers(item.verses) }] : [];
  });
  const events: BgEvent[] = records(parsed.events).flatMap((item) => {
    const id = str(item.id);
    if (!id) return [];
    const date = item.date as Record<string, unknown> | null | undefined;
    const start = num(date?.start);
    const end = num(date?.end);
    return [{
      id, title: str(item.title) || id, description: str(item.description), refs: spans(item.refs),
      ...(str(item.parentId) ? { parentId: str(item.parentId) } : {}),
      ...(start !== undefined ? { date: { start, end: end ?? start, label: str(date?.label) } } : {}),
      placeIds: strings(item.placeIds), personIds: strings(item.personIds), verses: numbers(item.verses),
    }];
  });
  const eras: BgEra[] = records(parsed.eras).flatMap((item) => {
    const start = num(item.start);
    const end = num(item.end);
    return start !== undefined && end !== undefined ? [{ title: str(item.title), group: str(item.group), start, end }] : [];
  });
  return { places, people, events, eras, tokens: {}, source: 'ext', available: true, ...(parsed.truncated === true ? { truncated: true } : {}) };
}

export function parseExtEntity(text: string): BgEntity | { error: string } {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return { error: `扩展返回的不是 JSON：${text.slice(0, 200)}` };
  }
  if (parsed.available === false) return { error: str(parsed.reason) || '取不到' };
  return {
    id: str(parsed.id),
    kind: parsed.kind === 'place' ? 'place' : 'person',
    name: str(parsed.name),
    nameEn: str(parsed.nameEn),
    ...(str(parsed.qualifier) ? { qualifier: str(parsed.qualifier) } : {}),
    description: str(parsed.description),
    roles: records(parsed.roles).map((role) => ({ title: str(role.title), ...(str(role.description) ? { description: str(role.description) } : {}), refs: spans(role.refs) })),
    family: records(parsed.family).flatMap((item) => {
      const group = relationGroup(str(item.relation));
      return group ? [{ id: str(item.id), name: str(item.name), relation: str(item.relation), relationTitle: str(item.relationTitle) || str(item.relation), group, inRange: false }] : [];
    }),
  };
}

/** "Joseph (patriarch)" → "joseph"。 */
const baseName = (name: string) => name.replace(/\s*\([^)]*\)\s*$/, '').trim().toLowerCase();

/**
 * 公开数据的专名词对到扩展的实体：同类（人 / 地）里，出现的节与这个 TIPNR 实体的词所在节有交集的候选，
 * 名字相同的优先，其次交集最多的；并列就不对（宁缺勿错）。
 */
export function mapTokensToExt(publicTokens: Array<{ tokenId: string; bcv: number; entityId: string }>, kinds: Map<string, 'person' | 'place'>, names: Map<string, string>, ext: BackgroundResult): Record<string, string> {
  const byEntity = new Map<string, Array<{ tokenId: string; bcv: number }>>();
  for (const row of publicTokens) {
    if (!byEntity.has(row.entityId)) byEntity.set(row.entityId, []);
    byEntity.get(row.entityId)!.push(row);
  }
  const out: Record<string, string> = {};
  for (const [entityId, tokens] of byEntity) {
    const kind = kinds.get(entityId);
    const candidates: Array<{ id: string; nameEn: string; verses: number[] }> = kind === 'place' ? ext.places : kind === 'person' ? ext.people : [];
    const tokenVerses = new Set(tokens.map((token) => token.bcv));
    const name = baseName(names.get(entityId) ?? entityId.split('@')[0]);
    let best: string | undefined;
    let bestScore = 0;
    let tie = false;
    for (const candidate of candidates) {
      const overlap = candidate.verses.filter((bcv) => tokenVerses.has(bcv)).length;
      if (overlap === 0) continue;
      const score = overlap + (baseName(candidate.nameEn) === name ? 1000 : 0);
      if (score > bestScore) {
        best = candidate.id; bestScore = score; tie = false;
      } else if (score === bestScore) {
        tie = true;
      }
    }
    if (best && !tie) {
      for (const token of tokens) out[token.tokenId] = best;
    }
  }
  return out;
}

// ── 焦点联动 ─────────────────────────────────────────────────────

/** 事件的祖先链（不含自己），从近到远。 */
export function ancestorsOf(result: BackgroundResult, eventId: string): string[] {
  const byId = new Map(result.events.map((event) => [event.id, event]));
  const out: string[] = [];
  for (let parent = byId.get(eventId)?.parentId; parent && !out.includes(parent); parent = byId.get(parent)?.parentId) out.push(parent);
  return out;
}

/**
 * 与焦点相关的实体（含焦点自己）：
 * 地点 → 提到它的事件及其中的人物；人物 → 有他的事件及其中的地点；事件 → 它的地点、人物、上下级事件。
 * 只看最具体的事件（没有下级的），免得「族长时期」这类大事件把所有人都连上。
 */
export function relatedIds(result: BackgroundResult, focusId: string): Set<string> {
  const out = new Set([focusId]);
  const parents = new Set(result.events.map((event) => event.parentId).filter(Boolean));
  const leaves = result.events.filter((event) => !parents.has(event.id));
  const event = result.events.find((item) => item.id === focusId);
  if (event) {
    for (const id of [...event.placeIds, ...event.personIds, ...ancestorsOf(result, focusId)]) out.add(id);
    for (const child of result.events) if (ancestorsOf(result, child.id).includes(focusId)) out.add(child.id);
    return out;
  }
  for (const item of leaves) {
    if (!item.placeIds.includes(focusId) && !item.personIds.includes(focusId)) continue;
    out.add(item.id);
    for (const id of [...item.placeIds, ...item.personIds]) out.add(id);
  }
  // 没有事件数据（公开数据）时，与焦点同节出现的地点、人物算相关
  if (!result.events.length) {
    const focus = [...result.places, ...result.people].find((item) => item.id === focusId);
    const verses = new Set(focus?.verses ?? []);
    for (const item of [...result.places, ...result.people]) if (item.verses.some((v) => verses.has(v))) out.add(item.id);
  }
  return out;
}

/**
 * 人物的路线：有他的最具体事件按起始经文排（多数事件没有年代，经文先后大致就是时间先后），依次取地点，相邻重复的合并。
 * 每个事件里优先用点状地点（城镇、港口），按在本段首次出现的节排（航程类经文按途经先后叙述）；本段没提到的点只在事件里没有别的点时才用。
 * 事件里没有点状地点时用区域（埃及、迦南）的中心，按扩展给的次序。
 */
export function routeOf(result: BackgroundResult, personId: string): string[] {
  const parents = new Set(result.events.map((event) => event.parentId).filter(Boolean));
  const places = new Map(result.places.map((place) => [place.id, place]));
  const isPoint = (id: string) => places.get(id)?.lat !== undefined && !places.get(id)?.bbox;
  const isRegion = (id: string) => Boolean(places.get(id)?.bbox);
  const firstVerse = (id: string) => Math.min(Infinity, ...(places.get(id)?.verses ?? []));
  const events = result.events
    .filter((event) => !parents.has(event.id) && event.personIds.includes(personId))
    .sort((a, b) => (a.refs[0]?.start ?? 0) - (b.refs[0]?.start ?? 0) || (a.date?.start ?? 0) - (b.date?.start ?? 0));
  const route: string[] = [];
  for (const event of events) {
    const points = event.placeIds.filter(isPoint);
    const mentioned = points.filter((id) => firstVerse(id) < Infinity).sort((a, b) => firstVerse(a) - firstVerse(b));
    const stops = mentioned.length ? mentioned : points.length ? points : event.placeIds.filter(isRegion);
    for (const placeId of stops) {
      if (route[route.length - 1] !== placeId) route.push(placeId);
    }
  }
  return route;
}
