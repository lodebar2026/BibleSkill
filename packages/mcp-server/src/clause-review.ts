/**
 * 人工复核 needs-review 子句（pnpm clause-review）。
 *
 * 子句分析用 seedDiff 推翻 Macula 检查时，校验把该句降为 needs-review，被推翻的检查记在 reviewReasons。
 * 这里列出待复核的子句与原因；复核通过的标为 accepted 并在 sources 加 human（之后重提分析也不再降级）。
 * 早于 reviewReasons 的分析没有记原因：refreshReviewReasons 按当前校验重算一遍补上。
 */
import { type ClauseEntity, type ScriptureRange, basicClauseType, chapterFromBcv, parseClauseId } from '@bs/core';
import { chaptersBetween } from './args.js';
import type { Deps } from './service.js';
import { checkClauseAnalysis, reviewReasonText } from './validate.js';

export type ReviewEntry = { clause: ClauseEntity; reasons: string[] };

const inRange = (range: ScriptureRange) => (clause: ClauseEntity) => {
  const { bcv } = parseClauseId(clause.id);
  return bcv >= range.startBcv && bcv <= range.endBcv;
};

/** 按当前校验重算一章里各句推翻了哪些 Macula 检查（clauseId → 原因）。 */
function recomputeReasons(deps: Deps, range: ScriptureRange, clauses: ClauseEntity[]): Map<string, string[]> {
  const verses = new Map<number, ReturnType<Deps['db']['tokensInRange']>>();
  for (const token of deps.db.tokensInRange(Math.min(...clauses.map((c) => parseClauseId(c.id).bcv)), Math.max(...clauses.map((c) => parseClauseId(c.id).bcv)))) {
    verses.set(token.bcv, [...(verses.get(token.bcv) ?? []), token]);
  }
  const bcvs = [...verses.keys()];
  // 写盘时旧约句型换成了展示码（WayX…），校验收的是全称
  const raw = clauses.map((clause) => ({ ...clause, type: range.isOT ? (basicClauseType('OT', clause.type) ?? clause.type) : clause.type }));
  const { overrides } = checkClauseAnalysis(raw, verses, [], deps.db.seedsInRange(Math.min(...bcvs), Math.max(...bcvs)));
  const reasons = new Map<string, string[]>();
  for (const item of overrides) {
    reasons.set(item.clauseId, [...new Set([...(reasons.get(item.clauseId) ?? []), ...item.overridden.map(reviewReasonText)])]);
  }
  return reasons;
}

/** 范围内待复核的子句；没记原因的按当前校验重算（不写盘）。 */
export async function listForReview(deps: Deps, range: ScriptureRange): Promise<ReviewEntry[]> {
  const entries: ReviewEntry[] = [];
  for (const chapter of chaptersBetween(range.startBcv, range.endBcv)) {
    const clauses = await deps.store.readClauseEntities(range.bookName, chapter);
    const pending = clauses.filter(inRange(range)).filter((clause) => clause.status === 'needs-review');
    if (pending.length === 0) {
      continue;
    }
    const recomputed = pending.some((clause) => !clause.reviewReasons?.length) ? recomputeReasons(deps, range, clauses) : new Map<string, string[]>();
    entries.push(...pending.map((clause) => ({ clause, reasons: clause.reviewReasons?.length ? clause.reviewReasons : (recomputed.get(clause.id) ?? []) })));
  }
  return entries;
}

/** 给范围内没记原因的 needs-review 子句补上 reviewReasons，返回补上的子句 id。 */
export async function refreshReviewReasons(deps: Deps, range: ScriptureRange): Promise<string[]> {
  const updated: string[] = [];
  for (const chapter of chaptersBetween(range.startBcv, range.endBcv)) {
    const clauses = await deps.store.readClauseEntities(range.bookName, chapter);
    const missing = clauses.filter(inRange(range)).filter((clause) => clause.status === 'needs-review' && !clause.reviewReasons?.length);
    if (missing.length === 0) {
      continue;
    }
    const recomputed = recomputeReasons(deps, range, clauses);
    const changed = missing.filter((clause) => recomputed.has(clause.id));
    if (changed.length === 0) {
      continue;
    }
    const verses = new Set(changed.map((clause) => parseClauseId(clause.id).bcv));
    const incoming = clauses.filter((clause) => verses.has(parseClauseId(clause.id).bcv))
      .map((clause) => (recomputed.has(clause.id) && changed.includes(clause) ? { ...clause, reviewReasons: recomputed.get(clause.id)! } : clause));
    await deps.store.replaceClauseEntitiesForVerses(range.bookName, chapter, verses, incoming);
    updated.push(...changed.map((clause) => clause.id));
  }
  return updated;
}

/** 复核通过：status 改为 accepted，sources 加 human；reviewReasons、seedDiff 保留。note 给了就追加到子句说明。 */
export async function markReviewed(deps: Deps, range: ScriptureRange, clauseId: string, note?: string): Promise<ClauseEntity> {
  const { bcv } = parseClauseId(clauseId);
  const chapter = chapterFromBcv(bcv);
  const clauses = await deps.store.readClauseEntities(range.bookName, chapter);
  const clause = clauses.find((item) => item.id === clauseId);
  if (!clause) {
    throw new Error(`找不到子句 ${clauseId}`);
  }
  if (clause.status !== 'needs-review') {
    throw new Error(`子句 ${clauseId} 的状态是 ${clause.status}，不是 needs-review`);
  }
  const reviewed: ClauseEntity = {
    ...clause,
    status: 'accepted',
    sources: clause.sources.includes('human') ? clause.sources : [...clause.sources, 'human'],
    note: note ? [clause.note, `复核：${note}`].filter(Boolean).join('\n') : clause.note,
  };
  const incoming = clauses.filter((item) => parseClauseId(item.id).bcv === bcv).map((item) => (item.id === clauseId ? reviewed : item));
  await deps.store.replaceClauseEntitiesForVerses(range.bookName, chapter, new Set([bcv]), incoming);
  return reviewed;
}
