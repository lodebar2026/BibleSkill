#!/usr/bin/env node
/**
 * 人工复核 needs-review 子句（结构图上标「待复核」的）。
 *
 *   pnpm clause-review 徒 13                          列出待复核的子句：模型的理由（seedDiff）与推翻的 Macula 检查
 *   pnpm clause-review 徒 13:46a [--note 复核意见]    复核通过：标为 accepted，sources 加 human
 *   pnpm clause-review 徒 13 --refresh                给没记原因的旧分析补上 reviewReasons（按当前校验重算）
 *
 * 工作目录的解析同 pnpm view。改完重新生成结构图即生效。
 */
import { parseArgs } from 'node:util';
import { BibleDb, WorkFileStore, chapterFromBcv, parseClauseId, parseScriptureRange, resolveConfig } from '@bs/core';
import { createDeps, listForReview, markReviewed, refreshReviewReasons } from '@bs/mcp-server/service';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    workdir: { type: 'string' },
    note: { type: 'string' },
    refresh: { type: 'boolean', default: false },
  },
});

const fail = (message: string): never => {
  process.stderr.write(`${message}\n`);
  process.exit(1);
};
if (positionals.length === 0) {
  fail('用法: pnpm clause-review <范围>                 列出待复核的子句\n'
    + '      pnpm clause-review <经节+子句字母> [--note 复核意见]   标为已复核（如 徒 13:46a）\n'
    + '      pnpm clause-review <范围> --refresh       给旧分析补记原因\n'
    + '      [--workdir 目录]');
}

const config = resolveConfig({ ...process.env, ...(values.workdir ? { BS_WORKDIR: values.workdir } : {}) });
const deps = createDeps(new BibleDb(config.dataDb), new WorkFileStore(config.workdir));

// 末尾带子句字母（13:46a）就是标记一个子句
const text = positionals.join(' ');
const sub = /:\d+([a-z]+)$/.exec(text)?.[1];
const range = parseScriptureRange(sub ? text.slice(0, -sub.length) : text);

if (sub) {
  const clauseId = `${range.startBcv}${sub}`;
  const clause = await markReviewed(deps, range, clauseId, values.note).catch((error: Error) => fail(error.message));
  process.stdout.write(`${text} 已标为复核通过（status accepted，sources ${clause.sources.join(', ')}）\n`);
  process.exit(0);
}

if (values.refresh) {
  const updated = await refreshReviewReasons(deps, range);
  process.stdout.write(updated.length > 0 ? `补记了 ${updated.length} 个子句的原因：${updated.map(label).join('、')}\n` : '没有需要补记原因的子句\n');
  process.exit(0);
}

const entries = await listForReview(deps, range);
if (entries.length === 0) {
  process.stdout.write('范围内没有待复核的子句\n');
}
for (const { clause, reasons } of entries) {
  process.stdout.write(`\n${range.bookName} ${label(clause.id)}\n`);
  process.stdout.write(`  模型的理由：${clause.seedDiff ?? (clause.note || '（未写）')}\n`);
  for (const reason of reasons) {
    process.stdout.write(`  推翻的检查：${reason}\n`);
  }
  if (reasons.length === 0) {
    process.stdout.write('  推翻的检查：（按当前校验已不触发，或是模型自己标的 needs-review）\n');
  }
}
if (entries.length > 0) {
  process.stdout.write(`\n共 ${entries.length} 句。复核通过的用 pnpm clause-review <经节+子句字母> 标记，如 ${range.bookName} ${label(entries[0].clause.id)}\n`);
}

/** 子句 id → 「章:节字母」 */
function label(clauseId: string): string {
  const { bcv, sub } = parseClauseId(clauseId);
  return `${chapterFromBcv(bcv)}:${bcv % 1000}${sub}`;
}
