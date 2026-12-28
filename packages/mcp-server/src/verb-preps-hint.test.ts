/** 提交与审校时提示漏关联的介词：只提醒，不影响写入。需要 data/bible.sqlite，没有时跳过。 */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { BibleDb, WorkFileStore, parseScriptureRange } from '@bs/core';
import { createDeps, reviewReport, submitClauseAnalysis, submitTranslation } from './service.js';
import type { PrepEvidenceLookup } from './verb-preps.js';

const DB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../data/bible.sqlite');
const word = (order: number) => `n52005025${String(order).padStart(3, '0')}`;

test('prepHint：词典在本节有依据才提示；关联后不再提示；查词典出错照常写入', { skip: existsSync(DB) ? false : '没有 data/bible.sqlite' }, async () => {
  const workdir = mkdtempSync(path.join(tmpdir(), 'bs-preps-'));
  const db = new BibleDb(DB);
  try {
    const store = new WorkFileStore(workdir);
    const range = parseScriptureRange('帖前 5:25');
    const withEvidence = (prepEvidence?: PrepEvidenceLookup) => createDeps(db, store, { prepEvidence });
    const analysis = await submitClauseAnalysis(withEvidence(), range, [{ id: '52005025a', type: 'imperative', firstWordId: word(1), lastWordId: word(5), verbRange: word(2) }]);
    assert.deepEqual(analysis.errors, []);

    const prayer = { tokens: word(2), zh: '记念' };
    const items = [{ clauseId: '52005025a', span: 1, text: '弟兄们，你们也要记念我们。', renderings: [{ tokens: word(1), zh: '弟兄们' }, prayer] }];
    const verse = withEvidence(async () => ({ level: 'verse' }));
    const hinted = await submitTranslation(verse, range, items);
    assert.deepEqual(hinted.errors, []);
    assert.deepEqual(hinted.writtenVerses, ['5:25']);
    assert.equal(hinted.prepHint?.total, 1);
    assert.equal(hinted.prepHint?.items[0].merged, `${word(2)},${word(4)}`);
    assert.equal((await reviewReport(verse, { range })).prepHints?.total, 1);
    assert.equal((await reviewReport(verse, {})).prepHints, undefined);

    assert.equal((await submitTranslation(withEvidence(async () => ({ level: 'pattern' })), range, items)).prepHint, undefined);
    assert.equal((await submitTranslation(withEvidence(), range, items)).prepHint, undefined);
    const broken = await submitTranslation(withEvidence(async () => { throw new Error('词典没开'); }), range, items);
    assert.deepEqual(broken.writtenVerses, ['5:25']);
    assert.equal(broken.prepHint, undefined);

    const linked = await submitTranslation(verse, range, [{ clauseId: '52005025a', fix: [{ tokens: `${word(2)},${word(4)}`, zh: '记念' }] }]);
    assert.deepEqual(linked.errors, []);
    assert.equal(linked.prepHint, undefined);
  } finally {
    db.close();
    rmSync(workdir, { recursive: true, force: true });
  }
});
