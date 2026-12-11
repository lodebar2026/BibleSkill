/**
 * 对照纠错：briefing 读参照项目、提交校验、报告与状态。需要 data/bible.sqlite，没有时跳过。
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { BibleDb, WorkFileStore, parseScriptureRange } from '@bs/core';
import { buildComparisonBriefing, comparisonReport, setComparisonStatus, submitComparison } from './compare.js';
import { createDeps } from './service.js';

const DB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../data/bible.sqlite');
const W = (n: string) => `o16001001${n}`;

function entity(id: string, first: string, last: string, type: string, parentId: string | null = null) {
  return {
    id, type, parentId, modifies: null, firstWordId: first, lastWordId: last, verbRange: null, verbPerson: null, verbStem: null,
    subjectRange: null, br: null, alone: false, status: 'accepted', alternatives: [], seedDiff: null, sources: ['ai'], note: '', version: 0,
  };
}

function text(sub: string, zh: string, renderings: Array<{ tokens: string; zh: string }>) {
  return { bcv: 16001001, sub, translationSpan: 1, formatted: JSON.stringify([{ text: zh }]), paraTitle: null, renderings, alternatives: [], sources: ['ai'], version: 0 };
}

function writeChapter(root: string, files: Record<string, unknown>) {
  const dir = path.join(root, '尼希米记', 'ch01');
  mkdirSync(dir, { recursive: true });
  for (const [name, value] of Object.entries(files)) {
    writeFileSync(path.join(dir, name), JSON.stringify(value));
  }
}

test('对照纠错：briefing 列出结构差异与用词候选，提交校验、报告、标状态，重新对照保留状态', { skip: existsSync(DB) ? false : '没有 data/bible.sqlite' }, async () => {
  const workdir = mkdtempSync(path.join(tmpdir(), 'bs-compare-'));
  const refRoot = mkdtempSync(path.join(tmpdir(), 'bs-compare-ref-'));
  const db = new BibleDb(DB);
  try {
    writeChapter(workdir, {
      'clause_entities.json': [
        entity('16001001a', W('0011'), W('0041'), 'NmCl'),
        entity('16001001b', W('0051'), W('0091'), 'Way0'),
        entity('16001001c', W('0101'), W('0132'), 'XQtl'),
      ],
      'clauses.json': [
        text('a', '哈迦利亚的儿子尼希米的言行录。', [{ tokens: W('0011'), zh: '言行录' }, { tokens: W('0021'), zh: '尼希米' }]),
        text('b', '第二十年基斯流月，', [{ tokens: W('0062'), zh: '月' }]),
        text('c', '那时我在书珊城堡。', [{ tokens: W('0111'), zh: '在' }, { tokens: W('0132'), zh: '城堡' }]),
      ],
    });
    // 参照项目把 1b、1c 合成一句；用词：话 / 言行录（报），城堡 / 城堡（不报）
    writeChapter(refRoot, {
      'clause_entities.json': [
        { id: '16001001a', type: 'NmCl', parentId: null, firstWordId: W('0011'), lastWordId: W('0041'), modifies: null },
        { id: '16001001b', type: 'Way0', parentId: null, firstWordId: W('0051'), lastWordId: W('0132'), modifies: null },
      ],
      'clauses.json': [
        { bcv: 16001001, sub: 'a', translationSpan: 1, formatted: JSON.stringify([{ text: '尼希米的话：' }]) },
        { bcv: 16001001, sub: 'b', translationSpan: 1, formatted: JSON.stringify([{ text: '当二十年基斯流月，我在城堡书珊。' }]) },
      ],
      'alignments.json': [{ bcv: 16001001, translationWords: [
        { text: '话', wordIds: [W('0011')], semantic: 'lemma' },
        { text: '城堡', wordIds: [W('0132')], semantic: 'lemma' },
        { text: '当', wordIds: [W('0101')], pos: 'conj', semantic: 'lemma' },
      ] }],
    });
    const deps = createDeps(db, new WorkFileStore(workdir), { reference: { projects: [{ name: 'BT', root: refRoot }], versions: [] } });
    const range = parseScriptureRange('尼 1:1');

    const briefing = await buildComparisonBriefing(deps, range);
    assert.equal(briefing.range, '尼希米记 1:1-1:1');
    assert.deepEqual(briefing.structure?.map((item) => item.kind), ['boundary']);
    assert.match(briefing.lexical ?? '', /言行录\t话/);
    assert.doesNotMatch(briefing.lexical ?? '', /城堡\t城堡/);
    assert.equal(briefing.verses[0].theirs?.BT, '尼希米的话： 当二十年基斯流月，我在城堡书珊。');

    const base = { clauseId: '16001001a', kind: 'lexical', severity: 'minor', source: 'BT', ours: '言行录', theirs: '话', tokens: W('0011'), reason: 'דִּבְרֵי 此处指记录', verdict: 'theirs-wrong' };
    const rejected = await submitComparison(deps, range, [
      { ...base, verdict: 'ours-wrong' },
      { ...base, ours: '城堡', theirs: '城堡', tokens: W('0132') },
    ]);
    assert.deepEqual(rejected.written, []);
    const messages = Object.values(rejected.errors ?? {}).flat().join('\n');
    assert.match(messages, /fix/);
    assert.match(messages, /只差虚字/);

    const ok = await submitComparison(deps, range, [base, { verse: '1:1', kind: 'syntax', severity: 'minor', source: 'BT', ours: '1b、1c 两句', theirs: '一句', reason: '并列两句', verdict: 'both-ok' }]);
    assert.deepEqual(ok.written, ['1:1']);
    const report = await comparisonReport(deps, { range });
    assert.equal(report.items.length, 2);
    assert.deepEqual(report.compared, ['尼希米记 1:1']);

    assert.deepEqual((await setComparisonStatus(deps, ['16001001-1'], 'dismissed', '用户：保留言行录')).changed, ['16001001-1']);
    await submitComparison(deps, range, [base]);
    const stored = await deps.store.readComparison('尼希米记', 1);
    assert.equal(stored[0].items[0].status, 'dismissed');
    assert.equal(stored[0].items[0].note, '用户：保留言行录');
    assert.equal((await comparisonReport(deps, { range })).items.length, 0);
    const again = await buildComparisonBriefing(deps, range);
    assert.match(again.verses[0].dismissed?.[0] ?? '', /保留言行录/);
  } finally {
    db.close();
    rmSync(workdir, { recursive: true, force: true });
    rmSync(refRoot, { recursive: true, force: true });
  }
});
