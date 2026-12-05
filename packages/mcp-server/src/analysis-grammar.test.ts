/**
 * 分析 briefing 的 grammarRefs：配置了语法书反查（config.json 的 grammar）才出现。需要 data/bible.sqlite，没有时跳过。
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

test('分析 briefing：有 grammar 配置时带 grammarRefs，没有时不带', { skip: existsSync(DB) ? false : '没有 data/bible.sqlite' }, async () => {
  const workdir = mkdtempSync(path.join(tmpdir(), 'bs-grammar-'));
  const db = new BibleDb(DB);
  try {
    const range = parseScriptureRange('创 31:15');
    const store = new WorkFileStore(workdir);
    const plain = await buildAnalysisBriefing(createDeps(db, store), range);
    assert.equal(plain.grammarRefs, undefined);
    const grammar = { server: 'ext', tool: 'refs', article: { tool: 'fetch' } };
    const withGrammar = await buildAnalysisBriefing(createDeps(db, store, { grammar }), range);
    assert.match(withGrammar.grammarRefs ?? '', /ext 服务器的 refs/);
    assert.match(withGrammar.grammarRefs ?? '', /fetch/);
  } finally {
    db.close();
    rmSync(workdir, { recursive: true, force: true });
  }
});
