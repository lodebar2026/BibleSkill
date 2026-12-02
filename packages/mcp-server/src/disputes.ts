/**
 * 争议线索：子句分析标为 ambiguous 的其他读法。经文异文不列（新约只用校勘本正文，旧约只用列宁格勒抄本，按读型读）。
 * 断句、句法、词义争议由模型在 analyze（status=ambiguous）与 translate（alternatives）中标出。
 */
import type { ClauseEntity } from '@bs/core';

export type ClauseDisputes = {
  /** 子句分析标为 ambiguous 时的其他读法。 */
  analysis: Array<{ summary: string; basis?: string }>;
};

/** 每个子句的争议线索。 */
export function collectDisputes(clauses: ClauseEntity[]): Map<string, ClauseDisputes> {
  return new Map(clauses.map((clause) => [clause.id, {
    analysis: clause.status === 'ambiguous' ? clause.alternatives.map(({ summary, basis }) => ({ summary, basis })) : [],
  }]));
}

export function hasDisputes(disputes: ClauseDisputes | undefined): boolean {
  return Boolean(disputes && disputes.analysis.length > 0);
}
