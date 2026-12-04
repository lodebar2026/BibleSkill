import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { ensureAlignment, readAlignment, rowHash, toCells, toSegments } from './alignment-store.js';
import type { Token } from './db.js';
import type { ClauseEntity, ClauseText } from './schemas.js';
import { WorkFileStore } from './store.js';

const BCV = 1001003;
// 创 1:3c 就有了光
const TOKENS = [
  { id: 'o010010030051', morph: 'Hc', strong: 'H9001', glossZh: '就' },
  { id: 'o010010030052', morph: 'HVqw3ms', strong: 'H1961', glossZh: '有' },
  { id: 'o010010030061', morph: 'HNcfsa', strong: 'H0216', glossZh: '光' },
] as unknown as Token[];

const clause: ClauseEntity = {
  id: `${BCV}c`, type: 'Way0', parentId: null, modifies: null, firstWordId: 'o010010030051', lastWordId: 'o010010030061',
  verbRange: 'o010010030052', verbPerson: '3ms', verbStem: 'qal', subjectRange: 'o010010030061', br: null, alone: false,
  status: 'accepted', alternatives: [], seedDiff: null, sources: ['ai'], note: '', version: 0,
} as unknown as ClauseEntity;

function text(value: string, renderings: ClauseText['renderings']): ClauseText {
  return {
    bcv: BCV, sub: 'c', translationSpan: 1, formatted: JSON.stringify([{ text: value }]), paraTitle: null,
    renderings, alternatives: [], sources: ['ai'], version: 0,
  };
}

async function setup(): Promise<WorkFileStore> {
  const store = new WorkFileStore(await mkdtemp(path.join(tmpdir(), 'bs-align-')));
  await store.replaceClauseEntitiesForVerses('创世记', 1, new Set([BCV]), [clause]);
  await store.replaceClauseTextsForVerses('创世记', 1, new Set([BCV]),
    [text('就有了光。', [{ tokens: 'o010010030052', zh: '有' }, { tokens: 'o010010030061', zh: '光' }])]);
  return store;
}

test('对照分段：段与每字往返一致；指纹随译文、renderings、所译的词变', () => {
  const cells = [{ w: 'a', g: '', k: '' }, { w: 'a', g: '', k: '' }, { w: '', g: 'a', k: '完成体' }, { w: '', g: '', k: '' }];
  const segments = toSegments('创造了。', cells);
  assert.deepEqual(segments, [{ t: '创造', w: 'a' }, { t: '了', g: 'a', k: '完成体' }, { t: '。' }]);
  assert.deepEqual(toCells(segments), cells);
  const base = text('就有了光。', [{ tokens: 'o1', zh: '有' }]);
  assert.equal(rowHash(base, ['o1']), rowHash({ ...base }, ['o1']));
  assert.notEqual(rowHash(base, ['o1']), rowHash(text('就有光。', base.renderings), ['o1']));
  assert.notEqual(rowHash(base, ['o1']), rowHash(base, ['o1', 'o2']));
});

test('存盘：没有的行补上并写回；再读不重算；改了译文只重算那一行', async () => {
  const store = await setup();
  const first = await ensureAlignment(store, '创世记', 1, TOKENS, { write: true });
  assert.deepEqual(first.computed, [`${BCV}c`]);
  assert.equal(first.written, true);
  const row = (await readAlignment(store, '创世记', 1)).rows[`${BCV}c`];
  assert.deepEqual(row.segments, [
    { t: '就', w: 'o010010030051' }, { t: '有', w: 'o010010030052' }, { t: '了', g: 'o010010030052', k: '完成体' }, { t: '光', w: 'o010010030061' }, { t: '。' },
  ]);
  assert.deepEqual(row.inferred, ['o010010030051']);
  const second = await ensureAlignment(store, '创世记', 1, TOKENS, { write: true });
  assert.deepEqual([second.computed, second.written], [[], false]);
  await store.replaceClauseTextsForVerses('创世记', 1, new Set([BCV]),
    [text('就有光。', [{ tokens: 'o010010030052', zh: '有' }, { tokens: 'o010010030061', zh: '光' }])]);
  const third = await ensureAlignment(store, '创世记', 1, TOKENS, { write: false });
  assert.deepEqual(third.computed, [`${BCV}c`]);
  assert.equal(third.written, false);
  // 只读时不写盘
  assert.equal((await readAlignment(store, '创世记', 1)).rows[`${BCV}c`].segments.length, 5);
});

test('存盘：人工改正过的行不重算，译文改了标 stale', async () => {
  const store = await setup();
  await ensureAlignment(store, '创世记', 1, TOKENS, { write: true });
  const file = path.join(store.chapterDir('创世记', 1), 'alignment.json');
  const data = JSON.parse(await readFile(file, 'utf8'));
  data.rows[`${BCV}c`].manual = true;
  data.rows[`${BCV}c`].segments[0] = { t: '就', g: 'o010010030052', k: '人工' };
  await writeFile(file, JSON.stringify(data));
  const same = await ensureAlignment(store, '创世记', 1, TOKENS, { write: true, rebuild: true });
  assert.deepEqual([same.computed, same.stale], [[], []]);
  await store.replaceClauseTextsForVerses('创世记', 1, new Set([BCV]),
    [text('就有光。', [{ tokens: 'o010010030052', zh: '有' }, { tokens: 'o010010030061', zh: '光' }])]);
  const changed = await ensureAlignment(store, '创世记', 1, TOKENS, { write: true });
  assert.deepEqual([changed.computed, changed.stale], [[], [`${BCV}c`]]);
  const row = (await readAlignment(store, '创世记', 1)).rows[`${BCV}c`];
  assert.deepEqual([row.manual, row.stale, row.segments[0].k], [true, true, '人工']);
});
