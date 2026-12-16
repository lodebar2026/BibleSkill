/**
 * 分析 briefing 的 paragraphStarts：本书有分段数据时总是给出，节首、节中的段首都列；
 * 范围在同一段内时给一句说明（不然模型会当成没有分段数据，再去取英文译本的分段对比）。
 * 需要 data/bible.sqlite，没有时跳过。
 */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { BibleDb, WorkFileStore, parseScriptureRange } from '@bs/core';
import { buildAnalysisBriefing, createDeps } from './service.js';

const DB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../data/bible.sqlite');

test('分析 briefing：有分段数据时 paragraphStarts 列出节首与节中的段首', { skip: existsSync(DB) ? false : '没有 data/bible.sqlite' }, async () => {
  const workdir = mkdtempSync(path.join(tmpdir(), 'bs-para-'));
  const db = new BibleDb(DB);
  try {
    const deps = createDeps(db, new WorkFileStore(workdir));
    if (!db.hasParagraphs(1) || !db.hasParagraphs(44)) return;

    // 创 42:1-17 的段首都在节首：原先整个字段不出，模型误以为没有分段数据
    const genesis = await buildAnalysisBriefing(deps, parseScriptureRange('创 42:1-17'));
    assert.ok(Array.isArray(genesis.paragraphStarts));
    const starts = genesis.paragraphStarts as string[];
    assert.ok(starts.some((line) => /^42:1 节首（新段，小标题「.+」）$/.test(line)), starts.join('\n'));
    assert.ok(starts.includes('42:6 节首（新段）'), starts.join('\n'));
    assert.ok(starts.every((line) => line.includes('节首')));
    assert.doesNotMatch(genesis.submit, /标「节中」的段首词/);

    // 范围在同一段内
    const inside = await buildAnalysisBriefing(deps, parseScriptureRange('创 42:7-11'));
    assert.equal(typeof inside.paragraphStarts, 'string');
    assert.match(inside.paragraphStarts as string, /同一段内/);

    // 节中段首（徒 8:1b）带词 id，提交说明要求它开新子句
    const acts = await buildAnalysisBriefing(deps, parseScriptureRange('徒 8:1-3'));
    const actsStarts = acts.paragraphStarts as string[];
    assert.ok(actsStarts.some((line) => /^8:1 n44008001008 \S+（节中，新段，小标题「Saul Persecutes the Church」）$/.test(line)), actsStarts.join('\n'));
    assert.match(acts.submit, /标「节中」的段首词必须是某个子句的首词/);
  } finally {
    db.close();
    rmSync(workdir, { recursive: true, force: true });
  }
});

test('historyLine：既有译法一行写完，每种带一个出处', async () => {
  const { historyLine } = await import('./service.js');
  assert.equal(
    historyLine([{ zh: '听见', count: 23, examples: ['1003008a', '1003010b'] }, { zh: '听', count: 10, examples: ['1004023b'] }, { zh: '∅', count: 1, examples: [] }]),
    '听见×23（3:8a） / 听×10（4:23b） / ∅×1',
  );
});
