/**
 * 界面上的编辑操作：读一章 → 用 core 的 edit-ops 做纯变换 → 只提交内容有变化的节，走 MCP 提交的同一套校验。
 * 乐观锁：客户端带上它看到的各子句 / 译文行版本号，与盘上不符时 409。
 */
import {
  chapterFromBcv,
  changedTextVerses,
  finalizeClauses,
  markupToSegments,
  mergeTranslationWithNext,
  mergeWithNext,
  parseClauseId,
  parseFormatted,
  setFields,
  setLogic,
  setParent,
  setRange,
  splitClause,
  splitTranslation,
  briefProblem,
  clauseBrief,
  clauseLog,
  suppliedNotes,
  toBcv,
  toggleBr,
  updateRendering,
  findBookByName,
  locateText,
  locateWords,
  reviseRow,
  textRowOfWord,
  type ClauseEntity,
  type ClauseFields,
  type ClauseLogic,
  type ClauseText,
  type Rendering,
  applyPoetryOp,
  toggleBreak,
  type PoetryOp,
} from '@bs/core';
import { editClauseAnalysis, editPoetry, editTranslation } from '@bs/mcp-server/edit';
import { markReviewed } from '@bs/mcp-server/service';
import { HttpError } from './http.js';
import type { Workspace } from './workspace.js';

export type ClauseOp =
  | { kind: 'split'; wordId: string }
  | { kind: 'mergeNext'; clauseId: string }
  | { kind: 'setParent'; clauseId: string; parentId: string | null; modifies: string | null }
  | { kind: 'toggleBr'; wordId: string }
  | { kind: 'setRange'; clauseId: string; field: 'subjectRange' | 'verbRange'; first: string | null; last?: string | null; append?: boolean }
  | { kind: 'setFields'; clauseId: string; fields: ClauseFields & { mainline?: boolean | null } }
  | { kind: 'setLogic'; clauseId: string; logic: ClauseLogic | null };

export type TextOp =
  /** 改一行译文：markup 里补词用 [ ]；note 是整句给读者的说明，log 是翻译记录、brief 是短注（不给就保留原来的）；supplied 给补词写这两样。 */
  | { kind: 'updateText'; key: string; markup: string; note: string; log?: string; brief?: string; supplied?: Array<{ text: string; note?: string; log?: string }> }
  | { kind: 'mergeText'; key: string }
  | { kind: 'splitText'; key: string; kept: string; detached: string }
  | { kind: 'updateRendering'; key: string; tokens: string; patch: Partial<Pick<Rendering, 'zh' | 'note' | 'log' | 'brief'>> | null }
  | { kind: 'paraTitle'; key: string; title: string | null }
  /**
   * 对照阅读里改译一处，同时改正文与用词对照。原文侧给 tokens（选中的词 id）；
   * 译文侧给 from（选中的文字）与 bcv，能定到行时再给 key、at（行内偏移）。
   */
  | { kind: 'reviseWord'; to: string; note?: string; tokens?: string[]; from?: string; bcv?: number; key?: string; at?: number };

export type EditRequest = { bookName: string; chapter: number; versions: Record<string, number> } & (
  | { target: 'clauses'; op: ClauseOp }
  | { target: 'texts'; op: TextOp }
  /** 诗行与联：versions 是 { poetry: 版本号 }。 */
  | { target: 'poetry'; op: PoetryOp }
);

function chapterWords(ws: Workspace, bookName: string, chapter: number): Array<{ id: string }> {
  const book = findBookByName(bookName);
  if (!book) {
    throw new HttpError(400, `不认识的书名：${bookName}`);
  }
  return ws.deps.db.tokensInRange(toBcv(book.id, chapter, 0), toBcv(book.id, chapter, 999)).map((token) => ({ id: token.id }));
}

function applyClauseOp(ws: Workspace, bookName: string, chapter: number, entities: ClauseEntity[], op: ClauseOp): ClauseEntity[] {
  switch (op.kind) {
    case 'split':
      return splitClause(entities, op.wordId, chapterWords(ws, bookName, chapter));
    case 'mergeNext':
      return mergeWithNext(entities, op.clauseId);
    case 'setParent':
      return setParent(entities, op.clauseId, op.parentId, op.modifies);
    case 'toggleBr':
      return toggleBr(entities, op.wordId);
    case 'setRange':
      return setRange(entities, op.clauseId, op.field, op.first, op.last ?? op.first, op.append ?? false);
    case 'setFields':
      return setFields(entities, op.clauseId, op.fields);
    case 'setLogic':
      return setLogic(entities, op.clauseId, op.logic);
  }
}

/** 编辑器里填的短注：去空白，写法不合的拒收。 */
function checkBrief(brief: string | undefined): string | undefined {
  const value = brief?.trim();
  const problem = value ? briefProblem(value) : null;
  if (problem) throw new HttpError(400, problem);
  return value;
}

/** 一行译文改写：补词说明按补词文字从旧分段带过来，新给的覆盖。 */
function updateText(texts: ClauseText[], op: Extract<TextOp, { kind: 'updateText' }>): ClauseText[] {
  const row = texts.find((item) => `${item.bcv}${item.sub}` === op.key);
  if (!row || row.translationSpan === 0) {
    throw new HttpError(400, `${op.key} 没有自己的译文行`);
  }
  const old = parseFormatted(row.formatted);
  const previous = new Map(suppliedNotes(old).map((item) => [item.text, item]));
  const bracketed = [...op.markup.matchAll(/\[([^[\]\n]*)\]/g)].map((match) => match[1]);
  const given = new Map((op.supplied ?? []).map((item) => [item.text, item]));
  const supplied = [...new Set(bracketed)].map((text) => ({
    text,
    note: given.get(text)?.note ?? previous.get(text)?.note ?? '',
    log: given.get(text)?.log ?? previous.get(text)?.log ?? '',
  }));
  const formatted = JSON.stringify(markupToSegments(op.markup.trim(), op.note.trim(), supplied, {
    log: (op.log ?? clauseLog(old)).trim(), brief: checkBrief(op.brief) ?? clauseBrief(old),
  }));
  return texts.map((item) => (item === row ? { ...item, formatted, sources: [...new Set([...item.sources, 'human'])] } : item));
}

function reviseWord(texts: ClauseText[], entities: ClauseEntity[], op: Extract<TextOp, { kind: 'reviseWord' }>): ClauseText[] {
  let revision;
  if (op.tokens?.length) {
    const ids = [...op.tokens].sort();
    const key = textRowOfWord(texts, entities, ids[0]);
    if (!key) {
      throw new HttpError(400, '这一句还没有译文');
    }
    if (textRowOfWord(texts, entities, ids.at(-1)!) !== key) {
      throw new HttpError(400, '选中的词跨了两行译文：请分开改');
    }
    revision = locateWords(texts.find((item) => `${item.bcv}${item.sub}` === key)!, ids);
  } else {
    const bcv = op.bcv ?? Number(op.key?.match(/^\d+/)?.[0]);
    revision = locateText(texts.filter((item) => item.bcv === bcv), op.from ?? '', op.key, op.at);
  }
  return texts.map((item) => (`${item.bcv}${item.sub}` === revision.key ? reviseRow(item, revision, op.to, op.note) : item));
}

function applyTextOp(texts: ClauseText[], entities: ClauseEntity[], op: TextOp): ClauseText[] {
  switch (op.kind) {
    case 'updateText':
      return updateText(texts, op);
    case 'mergeText':
      return mergeTranslationWithNext(texts, op.key);
    case 'splitText':
      return splitTranslation(texts, entities, op.key, op.kept, op.detached);
    case 'updateRendering':
      checkBrief(op.patch?.brief);
      return updateRendering(texts, op.key, op.tokens, op.patch);
    case 'reviseWord':
      return reviseWord(texts, entities, op);
    case 'paraTitle':
      return texts.map((item) => (`${item.bcv}${item.sub}` === op.key
        ? { ...item, paraTitle: op.title ? JSON.stringify([{ text: op.title }]) : null, sources: [...new Set([...item.sources, 'human'])] }
        : item));
  }
}

/** 客户端看到的版本号里，属于这些节的部分。 */
function expectedFor(versions: Record<string, number>, verses: Set<number>, keyBcv: (key: string) => number): Map<string, number> {
  return new Map(Object.entries(versions).filter(([key]) => verses.has(keyBcv(key))));
}

export async function applyEdit(ws: Workspace, request: EditRequest) {
  const { bookName, chapter } = request;
  const store = ws.deps.store;
  const entities = await store.readClauseEntities(bookName, chapter);
  try {
    if (request.target === 'poetry') {
      const { version, ...content } = await store.readPoetry(bookName, chapter);
      const op = request.op;
      const words = op.kind === 'toggleBreak'
        ? chapterWords(ws, bookName, chapter).map((word) => word.id).filter((id) => id.slice(1, 9) === op.wordId.slice(1, 9))
        : [];
      const after = op.kind === 'toggleBreak' ? toggleBreak(content, op.wordId, words) : applyPoetryOp(content, op);
      return await editPoetry(ws.deps, bookName, chapter, after, request.versions.poetry ?? version);
    }
    if (request.target === 'clauses') {
      const after = applyClauseOp(ws, bookName, chapter, entities, request.op);
      const { entities: finalized, verses } = finalizeClauses(entities, after);
      if (verses.length === 0) {
        return { writtenVerses: [], errors: [], needsReview: [], translatedVerses: [] };
      }
      const changed = finalized.filter((clause) => verses.includes(parseClauseId(clause.id).bcv));
      const expected = expectedFor(request.versions, new Set(verses), (key) => parseClauseId(key).bcv);
      return await editClauseAnalysis(ws.deps, bookName, chapter, changed, expected);
    }
    const texts = await store.readClauseTexts(bookName, chapter);
    const after = applyTextOp(texts, entities, request.op);
    const verses = changedTextVerses(texts, after);
    if (verses.length === 0) {
      return { writtenVerses: [], errors: [] };
    }
    const expected = expectedFor(request.versions, new Set(verses), (key) => Number(key.match(/^\d+/)![0]));
    return await editTranslation(ws.deps, bookName, chapter, after.filter((text) => verses.includes(text.bcv)), expected);
  } catch (error) {
    if (error instanceof HttpError || (error as Error).name === 'ConflictError') {
      throw error;
    }
    throw new HttpError(400, (error as Error).message);
  }
}

export async function acceptReview(ws: Workspace, bookName: string, clauseId: string, note?: string) {
  const { bcv } = parseClauseId(clauseId);
  const chapter = chapterFromBcv(bcv);
  const range = { bookId: Math.floor(bcv / 1000000), bookName, isOT: Math.floor(bcv / 1000000) <= 39, startBcv: toBcv(Math.floor(bcv / 1000000), chapter, 0), endBcv: toBcv(Math.floor(bcv / 1000000), chapter, 999) };
  return markReviewed(ws.deps, range, clauseId, note || undefined);
}
