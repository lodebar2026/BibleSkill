#!/usr/bin/env node
/**
 * 词级对照存盘（各章 alignment.json）与词义统计报告。
 *
 *   pnpm alignment 创世记                 核对并补齐这卷各章的对照：没有的行、译文改过的行重算，写回 alignment.json
 *   pnpm alignment 全部 --rebuild         不是人工改正的行一律按现在的规则重算（规则改进后用；已存的统计会变）
 *   pnpm alignment 创世记 --report        另写词义统计报告：<工作目录>/<书名>/词义统计-<书名>.md（全部：<工作目录>/词义统计.md）
 *
 * 书卷可写简称、全名，或「全部」。工作目录的解析同 pnpm view。
 */
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { BibleDb, WorkFileStore, ensureAlignment, findBookByName, listBooks, resolveConfig, toBcv } from '@bs/core';
import { buildLexicalReport, collectLexicalUses, lexicalMarkdown } from '@bs/mcp-server/lexical';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    workdir: { type: 'string' },
    rebuild: { type: 'boolean', default: false },
    report: { type: 'boolean', default: false },
  },
});

const fail = (message: string): never => {
  process.stderr.write(`${message}\n`);
  process.exit(1);
};
if (positionals.length === 0) {
  fail('用法: pnpm alignment <书卷|全部> [--rebuild] [--report] [--workdir 目录]');
}

const config = resolveConfig({ ...process.env, ...(values.workdir ? { BS_WORKDIR: values.workdir } : {}) });
const db = new BibleDb(config.dataDb);
const store = new WorkFileStore(config.workdir);
db.setMorphOverrides(() => store.morphOverrides.current());

const name = positionals.join(' ');
const all = name === '全部' || name === 'all';
const book = all ? null : (findBookByName(name) ?? fail(`找不到书卷：${name}`));
const books = all ? listBooks() : [book!];

let rows = 0;
let computed = 0;
const stale: string[] = [];
for (const item of books) {
  for (let chapter = 1; chapter <= 150; chapter += 1) {
    const texts = await store.readClauseTexts(item.name, chapter);
    if (texts.length === 0) continue;
    const tokens = db.tokensInRange(toBcv(item.id, chapter, 0), toBcv(item.id, chapter, 999));
    const result = await ensureAlignment(store, item.name, chapter, tokens, { write: true, rebuild: values.rebuild });
    rows += Object.keys(result.file.rows).length;
    computed += result.computed.length;
    stale.push(...result.stale.map((key) => `${item.name} ${key}`));
  }
}
process.stdout.write(`对照 ${rows} 行，这次重算 ${computed} 行${values.rebuild ? '（--rebuild）' : ''}。\n`);
if (stale.length > 0) {
  process.stdout.write(`人工改正过、译文已改的 ${stale.length} 行要复查：${stale.slice(0, 20).join('、')}${stale.length > 20 ? ' …' : ''}\n`);
}

if (values.report) {
  const scope = all ? '全部' : book!.name;
  const report = buildLexicalReport(await collectLexicalUses(store, db, all ? undefined : new Set([book!.name])));
  const file = all ? path.join(config.workdir, '词义统计.md') : path.join(config.workdir, book!.name, `词义统计-${book!.name}.md`);
  await writeFile(file, lexicalMarkdown(report, scope, new Date().toISOString().slice(0, 10)), 'utf8');
  process.stdout.write(`已写入 ${file}\n`);
}
