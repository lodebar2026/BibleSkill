/**
 * 参照项目：另一个按同样目录布局存放的翻译工作目录（`<书名>/chNN/clauses.json`、`clause_entities.json`，可有 `alignments.json`），
 * 拿来与本项目的译文、子句分析逐子句对照（对照纠错，见 mcp-server/compare.ts）。
 *
 * 参照项目的词 id 不一定和本库同一编号空间：
 * - 旧约是 Macula 语素 id（按希伯来文节号），用 token_macula 反查本库的词；
 * - 新约是 NA28 节内序号（末三位是该节第几个词），对应本库同一节按 ord 排的第 k 个词（本库新约主干就是 NA28 的词）。
 * 映射用 ReferenceIdMapper 注入，便于测试；映射后各子句、各词都按本库的英文节号归节。
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseFormatted, segmentsMarkup } from './segments.js';

/** 参照项目的一个词 id → 本库词 id；映射不上为 undefined。 */
export type ReferenceIdMapper = (id: string) => string | undefined;

/** 参照项目的一个子句（词 id 已换成本库的）。id、parentId 保留参照项目自己的写法，只在参照项目内部互相引用。 */
export type ReferenceClause = {
  id: string;
  /** 映射后的英文节号（按首词）。 */
  bcv: number;
  type: string;
  parentId: string | null;
  firstWordId: string;
  lastWordId: string;
  /** 被修饰的词（首、末，本库 id）。 */
  modifies: [string, string] | null;
  /** 「同30b」之类的续接片段：词归到这个子句（参照项目的 id）。 */
  continues?: string;
};

export type ReferenceText = { clauseId: string; bcv: number; span: number; text: string };

/** 参照项目词级对齐里的一个中文词。semantic 为 lemma / mixed 的是实词义，grammar_* / punct / addition 不是。 */
export type ReferenceWord = { bcv: number; text: string; tokenIds: string[]; pos?: string; semantic?: string };

export type ReferenceChapterData = {
  clauses: ReferenceClause[];
  texts: ReferenceText[];
  words: ReferenceWord[];
  /** 映射不上的词 id（参照项目的写法）。 */
  unmapped: string[];
};

type RawEntity = { id: string; type?: string; parentId?: string | null; firstWordId: string; lastWordId: string; modifies?: string | null };
type RawText = { bcv: number; sub: string; translationSpan?: number; formatted: string };
type RawAlignment = { bcv: number; translationWords?: Array<{ text: string; wordIds?: string[]; pos?: string; semantic?: string }> };

async function readJson<T>(filePath: string): Promise<T[]> {
  try {
    const value = JSON.parse(await readFile(filePath, 'utf8')) as unknown;
    return Array.isArray(value) ? value as T[] : [];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }
    throw new Error(`参照项目文件读不了：${filePath}：${(error as Error).message}`);
  }
}

function bcvOfToken(id: string): number {
  return Number(id.slice(1, 9));
}

/** 参照项目的子句 id（bcv+sub）里的节，用于「同30b」这类同章引用。 */
function continuationTarget(type: string, ownId: string): string | undefined {
  const match = /^同(\d+)([a-z]+)$/.exec(type.trim());
  if (!match) {
    return undefined;
  }
  const chapterPrefix = ownId.match(/^(\d+?)(\d{3})[a-z]+$/)?.[1];
  return chapterPrefix ? `${chapterPrefix}${match[1].padStart(3, '0')}${match[2]}` : undefined;
}

/** 解析一章的三个文件（已读出的 JSON），词 id 用 mapId 换成本库的。 */
export function parseReferenceChapter(
  raw: { entities: RawEntity[]; texts: RawText[]; alignments: RawAlignment[] },
  mapId: ReferenceIdMapper,
): ReferenceChapterData {
  const unmapped = new Set<string>();
  const map = (id: string) => {
    const mapped = mapId(id);
    if (!mapped) {
      unmapped.add(id);
    }
    return mapped;
  };
  const clauses: ReferenceClause[] = [];
  for (const entity of raw.entities) {
    const first = map(entity.firstWordId);
    const last = map(entity.lastWordId);
    if (!first || !last) {
      continue;
    }
    let modifies: [string, string] | null = null;
    if (entity.modifies) {
      const [from, to = from] = entity.modifies.split('-');
      const a = map(from);
      const b = map(to);
      modifies = a && b ? [a, b] : null;
    }
    const type = entity.type ?? '';
    clauses.push({
      id: entity.id,
      bcv: bcvOfToken(first),
      type,
      parentId: entity.parentId ?? null,
      firstWordId: first,
      lastWordId: last,
      modifies,
      continues: continuationTarget(type, entity.id),
    });
  }
  // 译文按参照项目的子句归节（旧约参照项目用希伯来文节号，子句的词已映射到英文节号）
  const clauseBcv = new Map(clauses.map((clause) => [clause.id, clause.bcv]));
  const texts = raw.texts.map((row) => {
    const clauseId = `${row.bcv}${row.sub}`;
    let text: string;
    try {
      text = segmentsMarkup(parseFormatted(row.formatted));
    } catch {
      text = String(row.formatted ?? '');
    }
    return { clauseId, bcv: clauseBcv.get(clauseId) ?? row.bcv, span: row.translationSpan ?? 1, text };
  });
  const words: ReferenceWord[] = [];
  for (const verse of raw.alignments) {
    for (const word of verse.translationWords ?? []) {
      const tokenIds = (word.wordIds ?? []).map(map).filter((id): id is string => !!id);
      words.push({ bcv: tokenIds[0] ? bcvOfToken(tokenIds[0]) : verse.bcv, text: word.text, tokenIds, pos: word.pos, semantic: word.semantic });
    }
  }
  return { clauses, texts, words, unmapped: [...unmapped] };
}

/** 读参照项目一章；没有这一章时三项都为空。 */
export async function readReferenceChapter(root: string, bookName: string, chapter: number, mapId: ReferenceIdMapper): Promise<ReferenceChapterData> {
  const dir = path.join(root, bookName, `ch${String(chapter).padStart(2, '0')}`);
  const [entities, texts, alignments] = await Promise.all([
    readJson<RawEntity>(path.join(dir, 'clause_entities.json')),
    readJson<RawText>(path.join(dir, 'clauses.json')),
    readJson<RawAlignment>(path.join(dir, 'alignments.json')),
  ]);
  return parseReferenceChapter({ entities, texts, alignments }, mapId);
}

/**
 * 读参照项目里落在 [startBcv, endBcv]（本库英文节号）的子句、译文、词。旧约两套节号在章界处会错开（尼 3:33-38 = 英 4:1-6），
 * 所以前后各多读一章，再按映射后的节号筛。
 */
export async function readReferenceRange(
  root: string,
  bookName: string,
  startBcv: number,
  endBcv: number,
  mapId: ReferenceIdMapper,
): Promise<ReferenceChapterData> {
  const firstChapter = Math.floor(startBcv / 1000) % 1000;
  const lastChapter = Math.floor(endBcv / 1000) % 1000;
  const result: ReferenceChapterData = { clauses: [], texts: [], words: [], unmapped: [] };
  for (let chapter = Math.max(1, firstChapter - 1); chapter <= lastChapter + 1; chapter += 1) {
    const data = await readReferenceChapter(root, bookName, chapter, mapId);
    const within = (bcv: number) => bcv >= startBcv && bcv <= endBcv;
    result.clauses.push(...data.clauses.filter((clause) => within(clause.bcv)));
    result.texts.push(...data.texts.filter((text) => within(text.bcv)));
    result.words.push(...data.words.filter((word) => within(word.bcv)));
    if (chapter >= firstChapter && chapter <= lastChapter) {
      result.unmapped.push(...data.unmapped);
    }
  }
  return result;
}

export type ReferenceIdLookup = {
  tokenOfMacula(id: string): string | undefined;
  tokenAtOrd(bcv: number, ord: number): string | undefined;
  bcvOfMaculaVerse(prefix: string): number | null;
  hasToken(id: string): boolean;
};

/**
 * 参照项目的 id 映射规则（见文件头），查询由 BibleDb 提供。旧约有少数专名 Macula 切分不同、映射表里没有
 * （尼 7:11 פַּחַת מוֹאָב），这一节两套节号相同时退而用同一 id 的本库词。
 */
export function referenceIdMapper(lookup: ReferenceIdLookup): ReferenceIdMapper {
  const cache = new Map<string, string | undefined>();
  return (id) => {
    if (cache.has(id)) {
      return cache.get(id);
    }
    let mapped: string | undefined;
    if (/^o\d{12}$/.test(id)) {
      mapped = lookup.tokenOfMacula(id);
      if (!mapped && lookup.bcvOfMaculaVerse(id.slice(0, 9)) === Number(id.slice(1, 9)) && lookup.hasToken(id)) {
        mapped = id;
      }
    } else if (/^n\d{11}$/.test(id)) {
      mapped = lookup.tokenAtOrd(Number(id.slice(1, 9)), Number(id.slice(9)) - 1);
    }
    cache.set(id, mapped);
    return mapped;
  };
}
