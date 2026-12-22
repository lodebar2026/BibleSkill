/**
 * 大纲与小标题：翻译之前按原文通读全卷，定出大单元和各段的小标题（<书名>/outline.json，core/outline.ts）。
 *
 * - build_outline_briefing：每段一行原文（core/outline-source.ts）。整卷太长时按固定分界分几部分，各部分单独列；都列过后给全部标题，供统一全卷。
 *   分段数据里别的版本、译本的小标题不给模型。
 * - submit_outline：整体替换范围内的大纲，或只改几条（patch）；人改过的标题保留。
 * - 翻译提交时 settleHeadings 把标题落到译文的 paraTitle；用词与译文对不上时模型给改过的，写回大纲。
 * - apply_outline：给已有的译文换标题，只改 paraTitle，不必整节重提；默认只预览。
 */
import {
  bcvOfTokenId, chapterFromBcv, headingClauses, lexiconClass, mergeOutline, outlineCovers, outlineParts, outlineText, paraTitleText, parseScriptureRange,
  readOutlineRows, segmentsText, unitAt,
  type ClauseEntity, type ClauseText, type Outline, type OutlineHeading, type GlossaryEntry, type ScriptureRange, type Token,
} from '@bs/core';
import { chaptersBetween } from './args.js';
import { glossaryFor } from './consistency.js';
import { verseLabel, type Deps } from './service.js';

/** 标题最长字数。 */
const MAX_TITLE = 16;
/** 简报里最多列多少个术语。 */
const MAX_TERMS = 60;

const isProper = (token: Token) => lexiconClass(token).pos === 'proper' || /^N-[A-Z]{3}-[PL]/.test(token.morph);

/** 整卷各段首的位置写法（「16:11」「8:1b」）↔ 词 id。节中段首的字母按整节数，所以按整卷算，各部分之间一致。 */
function bookPlaces(deps: Deps, range: ScriptureRange): { idOf: Map<string, string>; placeOf: (id: string) => string } {
  const rows = readOutlineRows(deps.db, wholeBook(range));
  const byId = new Map(rows.flatMap((row) => (row.start ? [[row.start, row.at] as const] : [])));
  return { idOf: new Map([...byId].map(([id, at]) => [at, id])), placeOf: (id) => byId.get(id) ?? verseLabel(bcvOfTokenId(id)) };
}

/** 已有的大纲写成一行一条：「16:11 吕底亚受洗」，人改过的后面标（用户定）。 */
function outlineLines(outline: Outline, placeOf: (id: string) => string, keep: (start: string) => boolean): { units?: string[]; headings?: string[] } {
  const units = outline.units.filter((item) => keep(item.start)).map((item) => `${placeOf(item.start)} ${item.title}${item.summary ? `：${item.summary}` : ''}`);
  const headings = outline.headings.filter((item) => keep(item.start)).map((item) => `${placeOf(item.start)} ${item.title}${item.source === 'human' ? '（用户定）' : ''}`);
  return { ...(units.length > 0 ? { units } : {}), ...(headings.length > 0 ? { headings } : {}) };
}

/** 术语表里已定的名词（专名另列在 names）：本范围出现两次以上的，按次数取前几十个。 */
function termLines(tokens: Token[], bookName: string, glossary: GlossaryEntry[]): string | undefined {
  const uses = new Map<string, { token: Token; count: number }>();
  for (const token of tokens.filter((item) => lexiconClass(item).pos === 'noun' && !isProper(item))) {
    const seen = uses.get(token.strong);
    if (seen) seen.count += 1;
    else uses.set(token.strong, { token, count: 1 });
  }
  const lines = [...uses.values()].filter((item) => item.count >= 2).sort((a, b) => b.count - a.count).flatMap(({ token }) => {
    const entry = glossaryFor(token, bookName, glossary);
    return entry ? [`${token.lemma}＝${entry.zh}`] : [];
  });
  return lines.length > 0 ? lines.slice(0, MAX_TERMS).join('，') : undefined;
}

export type OutlineBriefing = {
  task: string; range: string; note?: string; submit: string;
  /** 已定的本卷主线。 */
  theme?: string;
  /** 太长时分的几部分；此时不给原文。 */
  parts?: string[]; units?: string[]; headings?: string[];
  paragraphs?: string[]; names?: string; terms?: string;
  existing?: { units?: string[]; headings?: string[] }; otherParts?: { units?: string[]; headings?: string[] };
};

export async function buildOutlineBriefing(deps: Deps, range: ScriptureRange): Promise<OutlineBriefing> {
  const rows = readOutlineRows(deps.db, range);
  const tokens = rows.flatMap((row) => row.tokens);
  const outline = await deps.store.readOutline(range.bookName);
  const { placeOf } = bookPlaces(deps, range);
  const parts = outlineParts(deps.db, range);
  const head = { task: 'outline', range: `${range.bookName} ${verseLabel(tokens[0].bcv)}-${verseLabel(tokens.at(-1)!.bcv)}`, ...(outline.theme ? { theme: outline.theme } : {}) };
  if (parts.length > 1) {
    // 太长：不给原文，只列怎么分；各部分都列过后，这里就是统一全卷用的清单
    const done = (part: string) => outlineCovers(outline, parseScriptureRange(part).startBcv);
    const existing = outlineLines(outline, placeOf, (start) => inRange(start, range));
    return {
      ...head,
      parts: parts.map((part) => `${part}${done(part) ? '（已列）' : ''}`),
      ...existing,
      submit: parts.every(done)
        ? '各部分都列过了。要统一全卷：看上面的 theme、units、headings，只把要改的几条用 submit_outline 的 patch: true 提交，不必重读原文。要重列：按 parts 逐部分重做。'
        : '太长，按 parts 一部分一部分做：range 给其中一项再调本工具取原文，读完就 submit_outline 提交这一部分，再做下一部分。全部做完后 range 给整卷再调一次，统一标题。',
    };
  }
  const glossary = await deps.store.readGlossary();
  // 标题里的专名照术语表：同一个词只列一次
  const names = new Map<string, string>();
  for (const token of tokens.filter(isProper)) {
    if (names.has(token.strong)) continue;
    const entry = glossaryFor(token, range.bookName, glossary);
    if (entry) names.set(token.strong, `${token.lemma}＝${entry.zh}`);
  }
  const existing = outlineLines(outline, placeOf, (start) => inRange(start, range));
  const rest = outlineLines(outline, placeOf, (start) => !inRange(start, range));
  return {
    ...head,
    note: rows.some((row) => row.section)
      ? '每行一段：行首是段首的位置 at（「8:1b」是节中的段首）。带 ★ 的是大段起点：标题就放在这些位置，每个 ★ 一条，不多不少；大单元也从某个 ★ 开始。标题要管到下一个 ★ 之前。at 为空的一行接着范围之前的段落。'
      : deps.db.hasParagraphs(range.bookId)
      ? '每行一段：行首是段首的位置 at（「8:1b」是节中的段首），标题与大单元只能放在这些位置，哪些段首给标题由你定；at 为空的一行接着范围之前的段落。'
      : '这卷书没有分段数据：每行一节，段落从哪一节开始由你定。',
    paragraphs: rows.map((row) => `${row.section ? '★' : ''}${row.at}\t${outlineText(row.tokens)}`),
    names: names.size > 0 ? [...names.values()].join('，') : undefined,
    terms: termLines(tokens, range.bookName, glossary),
    existing: Object.keys(existing).length > 0 ? existing : undefined,
    otherParts: Object.keys(rest).length > 0 ? rest : undefined,
    submit: 'submit_outline：range + theme（本卷主线；上面已有而不用改就不给）+ units（[{at, title, summary}]）+ headings（[{at, title}]），整体替换这个范围原有的大纲；标（用户定）的不会被替换。',
  };
}

const inRange = (start: string, range: ScriptureRange) => {
  const bcv = bcvOfTokenId(start);
  return bcv >= range.startBcv && bcv <= range.endBcv;
};

type RawItem = { at?: unknown; start?: unknown; title?: unknown; summary?: unknown };

export type OutlineResult = { written: boolean; errors?: string[]; units?: number; headings?: number; keptHuman?: string[]; translated?: string; remaining?: string[]; wordCheck?: string[]; next: string };

/**
 * 提交大纲。patch：只改给出的几条（同位置换标题，新位置加上，title 为空串则删去），用来统一全卷，其余照旧；
 * 不给时整体替换范围内的。theme 是本卷主线，第一次提交必须给，以后不给就沿用。位置写 at（「16:11」），也认段首词 id。
 */
export async function submitOutline(deps: Deps, range: ScriptureRange, rawUnits: unknown[], rawHeadings: unknown[], patch = false, theme = ''): Promise<OutlineResult> {
  const rows = readOutlineRows(deps.db, range);
  const starts = new Set(rows.flatMap((row) => (row.start ? [row.start] : [])));
  // 有大段起点时标题、大单元只放在那里；没有时（没有小标题数据）哪个段首都行
  const sections = new Set(rows.flatMap((row) => (row.start && row.section ? [row.start] : [])));
  const { idOf, placeOf } = bookPlaces(deps, range);
  const errors: string[] = [];
  const check = (kind: string, raw: unknown[]) => {
    const seen = new Set<string>();
    return raw.map((entry, index) => {
      const item = (entry ?? {}) as RawItem;
      const at = String(item.at ?? item.start ?? '').trim().replace(/^★/, '');
      const start = idOf.get(at) ?? at;
      const title = String(item.title ?? '').trim();
      const where = `${kind}第 ${index + 1} 条（${at || '没有 at'}）`;
      if (!starts.has(start)) errors.push(`${where}：不是本范围的段首，at 要用 briefing 里列出的位置`);
      else if (sections.size > 0 && !sections.has(start) && title) errors.push(`${where}：不是大段起点，只能放在带 ★ 的位置`);
      else if (seen.has(start)) errors.push(`${where}：同一个位置给了两次`);
      if (!title && !(patch && item.title === '')) errors.push(`${where}：缺少 title`);
      else if ([...title].length > MAX_TITLE) errors.push(`${where}：「${title}」超过 ${MAX_TITLE} 字`);
      else if (/[。；，]$/.test(title)) errors.push(`${where}：「${title}」末尾不要标点`);
      seen.add(start);
      return { start, title, summary: String(item.summary ?? '').trim() };
    });
  };
  const givenUnits = check('units ', rawUnits);
  const givenHeadings = check('headings ', rawHeadings);
  if (!patch && givenHeadings.length === 0) errors.push('headings 是空的');
  const given = new Set(givenHeadings.map((item) => item.start));
  const missing = patch ? [] : [...sections].filter((start) => !given.has(start));
  if (missing.length > 0) errors.push(`这些 ★ 还没有标题：${missing.map(placeOf).join('、')}`);
  if (patch && !theme && givenHeadings.length + givenUnits.length === 0) errors.push('patch 没有给要改的条目');
  const rejected = () => ({ written: false, errors, next: '没有写入。改好后重提。' });
  if (errors.length > 0) return rejected();
  const previous = await deps.store.readOutline(range.bookName);
  if (!patch && !theme && !previous.theme) errors.push('缺少 theme：先用一两句写出本卷主线（没有主线的写明没有），再对照它检查各条标题');
  const locked = previous.headings.filter((item) => item.source === 'human' && inRange(item.start, range));
  // 覆盖范围记实际有经文的首末节，整章范围的 000–999 收紧
  const span: [number, number] = [rows[0].tokens[0].bcv, rows.at(-1)!.tokens.at(-1)!.bcv];
  const ai = (item: { start: string; title: string }): OutlineHeading => ({ start: item.start, title: item.title, source: 'ai' });
  const merged: Outline = patch
    ? {
      ...previous,
      units: patched(previous.units, givenUnits.map((item) => ({ ...item, summary: item.summary || (previous.units.find((unit) => unit.start === item.start)?.summary ?? '') }))),
      headings: patched(previous.headings, givenHeadings.filter((item) => !locked.some((human) => human.start === item.start)).map(ai)),
    }
    : mergeOutline(previous, span, { units: givenUnits, headings: givenHeadings.map(ai) });
  if (theme) merged.theme = theme;
  const byTitle = new Map<string, string[]>();
  merged.headings.forEach((item) => byTitle.set(item.title, [...(byTitle.get(item.title) ?? []), placeOf(item.start)]));
  for (const [title, places] of byTitle) {
    if (places.length > 1) errors.push(`「${title}」用了 ${places.length} 次（${places.join('、')}）：同一卷里标题要分得开`);
  }
  if (errors.length > 0) return rejected();
  await deps.store.writeOutline(range.bookName, merged);
  const preview = await applyOutline(deps, range, false);
  const remaining = outlineParts(deps.db, wholeBook(range)).filter((part) => !outlineCovers(merged, parseScriptureRange(part).startBcv));
  return {
    written: true, units: givenUnits.length, headings: givenHeadings.length,
    keptHuman: locked.length > 0 ? locked.map((item) => `${placeOf(item.start)} ${item.title}`) : undefined,
    translated: preview.changes.length > 0 ? `已有译文里有 ${preview.changes.length} 处标题与大纲不同：全卷定稿后用 apply_outline 预览，用户同意后再写入` : undefined,
    remaining: remaining.length > 0 ? remaining : undefined,
    wordCheck: await wordCheck(deps, range, merged, givenHeadings.map((item) => item.start)),
    next: '大纲已写入，翻译时会自动带上。',
  };
}

function patched<T extends { start: string; title: string }>(items: T[], changes: T[]): T[] {
  const changed = new Set(changes.map((item) => item.start));
  return [...items.filter((item) => !changed.has(item.start)), ...changes.filter((item) => item.title)].sort((a, b) => a.start.localeCompare(b.start));
}

const wholeBook = (range: ScriptureRange): ScriptureRange => ({ ...range, startBcv: range.bookId * 1_000_000, endBcv: range.bookId * 1_000_000 + 999_999 });

const SEGMENTER = new Intl.Segmenter('zh', { granularity: 'word' });
/** 标题里常用的概括词，译文没有也不必提。 */
const SUMMARY_WORDS = new Set(['开始', '结束', '来到', '前往', '抵达', '返回', '讲述', '回顾', '宣布', '名单', '后代', '历史']);

/**
 * 标题管到的经文已有译文时，机械核对用词：标题里的词（两字以上）译文里一次都没出现的列出来，附这一段译文的开头。
 * 免得模型为核对用词通读译文；是概括还是用错了词由模型判断。
 */
async function wordCheck(deps: Deps, range: ScriptureRange, outline: Outline, starts: string[]): Promise<string[] | undefined> {
  const wanted = new Set(starts);
  const lines: string[] = [];
  const chapters = [...new Set(outline.headings.filter((item) => wanted.has(item.start)).map((item) => chapterFromBcv(bcvOfTokenId(item.start))))];
  const texts: ClauseText[] = [];
  const entities: ClauseEntity[] = [];
  for (const chapter of new Set(chapters.flatMap((item) => [item, item + 1]))) {
    texts.push(...await deps.store.readClauseTexts(range.bookName, chapter));
    entities.push(...await deps.store.readClauseEntities(range.bookName, chapter));
  }
  const titles = headingClauses(entities, outline.headings);
  let current: OutlineHeading | undefined;
  const passages = new Map<OutlineHeading, string>();
  for (const text of [...texts].sort((a, b) => a.bcv - b.bcv || a.sub.length - b.sub.length || a.sub.localeCompare(b.sub))) {
    current = titles.get(`${text.bcv}${text.sub}`) ?? current;
    if (current) passages.set(current, (passages.get(current) ?? '') + segmentsText(text.formatted));
  }
  for (const [heading, passage] of passages) {
    if (!wanted.has(heading.start) || !passage) continue;
    const absent = [...SEGMENTER.segment(heading.title)].map((item) => item.segment).filter((word) => word.length > 1 && !SUMMARY_WORDS.has(word) && !passage.includes(word));
    if (absent.length > 0) lines.push(`${verseLabel(bcvOfTokenId(heading.start))} ${heading.title}｜译文里没有：${absent.join('、')}｜译文：${passage.slice(0, 100)}…`);
  }
  return lines.length > 0 ? lines : undefined;
}

const titleJson = (title: string) => JSON.stringify([{ text: title }]);

/** 给已有译文换上大纲的标题（只改 paraTitle）。大纲没给标题的段首去掉旧标题，段落照留。 */
export async function applyOutline(deps: Deps, range: ScriptureRange, apply: boolean) {
  const outline = await deps.store.readOutline(range.bookName);
  const changes: Array<{ clauseId: string; from: string | null; to: string | null }> = [];
  const lastBcv = deps.db.tokensInRange(range.startBcv, range.endBcv).at(-1)?.bcv ?? range.startBcv;
  for (const chapter of chaptersBetween(range.startBcv, lastBcv)) {
    const texts = await deps.store.readClauseTexts(range.bookName, chapter);
    if (texts.length === 0) continue;
    const titles = headingClauses(await deps.store.readClauseEntities(range.bookName, chapter), outline.headings.filter((item) => chapterFromBcv(bcvOfTokenId(item.start)) === chapter));
    const touched = new Set<number>();
    const next = texts.map((text) => {
      if (text.bcv < range.startBcv || text.bcv > range.endBcv || !outlineCovers(outline, text.bcv) || text.translationSpan === 0) return text;
      const from = paraTitleText(text.paraTitle) ?? null;
      const to = titles.get(`${text.bcv}${text.sub}`)?.title ?? null;
      if (from === to) return text;
      changes.push({ clauseId: `${text.bcv}${text.sub}`, from, to });
      touched.add(text.bcv);
      return { ...text, paraTitle: to ? titleJson(to) : '[]' };
    });
    if (apply && touched.size > 0) {
      await deps.store.replaceClauseTextsForVerses(range.bookName, chapter, touched, next.filter((text) => touched.has(text.bcv)), undefined, 'ai');
    }
  }
  return {
    applied: apply, changes,
    next: apply ? '已写入，只改了标题。' : changes.length > 0 ? '这是预览，还没写入：把新旧标题列给用户，同意后传 apply: true。' : '已有译文的标题与大纲一致。',
  };
}

/** 翻译 briefing 的大纲：所在大单元、前后相邻的标题；本范围各段的标题在子句的 paragraph.heading。没列过大纲时为 undefined。 */
export function outlineContext(outline: Outline, tokens: Token[]): Record<string, string> | undefined {
  if (tokens.length === 0 || !outlineCovers(outline, tokens[0].bcv)) return undefined;
  const label = (item: OutlineHeading | undefined) => item && `${verseLabel(bcvOfTokenId(item.start))} ${item.title}`;
  const unit = unitAt(outline, tokens[0].id);
  const previous = label(outline.headings.filter((item) => item.start < tokens[0].id).at(-1));
  const next = label(outline.headings.find((item) => item.start > tokens.at(-1)!.id));
  return {
    note: '标题已按原文定好：不给 paraTitle 就自动用 paragraph.heading；只有用词与译文对不上时才给改过的',
    ...(unit ? { unit: unit.summary ? `${unit.title}：${unit.summary}` : unit.title } : {}),
    ...(previous ? { previous } : {}),
    ...(next ? { next } : {}),
  };
}

/**
 * 译文写入前定标题（AI 提交）：大纲列过的范围，标题的位置照大纲。没给 paraTitle 用大纲的；给了不同的算调整用词，写回大纲；
 * 人改过的标题不动；大纲没有标题的地方给了标题，去掉。直接改 rows，返回大纲改后的内容（没改为 null）与给模型的说明。
 */
export function settleHeadings(outline: Outline, clauses: ClauseEntity[], rows: ClauseText[]): { outline: Outline | null; notes: string[] } {
  const titles = headingClauses(clauses, outline.headings);
  const notes: string[] = [];
  const adjusted = new Map<string, string>();
  for (const row of rows) {
    if (!outlineCovers(outline, row.bcv) || row.translationSpan === 0) continue;
    const id = `${row.bcv}${row.sub}`;
    const heading = titles.get(id);
    const given = paraTitleText(row.paraTitle);
    if (!heading) {
      if (given) {
        notes.push(`${id}：大纲里这里没有标题，「${given}」没有采用`);
        row.paraTitle = '[]';
      }
      continue;
    }
    if (given && given !== heading.title) {
      if (heading.source === 'human') notes.push(`${id}：标题「${heading.title}」是用户定的，没有改成「${given}」`);
      else {
        adjusted.set(heading.start, given);
        notes.push(`${id}：标题由「${heading.title}」改为「${given}」，大纲已同步`);
        continue;
      }
    }
    row.paraTitle = titleJson(heading.title);
  }
  if (adjusted.size === 0) return { outline: null, notes };
  const headings = outline.headings.map((item) => (adjusted.has(item.start) ? { ...item, title: adjusted.get(item.start)!, draft: item.draft ?? item.title } : item));
  return { outline: { ...outline, headings }, notes };
}

/** 人在编辑器里改了标题：同步到大纲并标 human，重列大纲、重译都不再改它。before 是改之前存的译文。 */
export function humanHeadings(outline: Outline, clauses: ClauseEntity[], before: ClauseText[], after: ClauseText[]): Outline | null {
  const old = new Map(before.map((text) => [`${text.bcv}${text.sub}`, paraTitleText(text.paraTitle) ?? null]));
  const titles = headingClauses(clauses, outline.headings);
  const firstWord = new Map(clauses.map((clause) => [clause.id, clause.firstWordId]));
  let headings = outline.headings;
  for (const text of after) {
    const id = `${text.bcv}${text.sub}`;
    const title = paraTitleText(text.paraTitle) ?? null;
    const start = titles.get(id)?.start ?? firstWord.get(id);
    if (!start || !outlineCovers(outline, text.bcv) || title === (old.get(id) ?? null)) continue;
    headings = headings.filter((item) => item.start !== start);
    if (title) headings = [...headings, { start, title, source: 'human' as const }];
  }
  return headings === outline.headings ? null : { ...outline, headings: [...headings].sort((a, b) => a.start.localeCompare(b.start)) };
}
