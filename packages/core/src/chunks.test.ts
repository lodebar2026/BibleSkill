import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chunkLabel, chunkMissing, chunkProgress, planChunks, planChunkBounds, resolveRangeText, type VerseBoundary } from './chunks.js';

const verses = (strengths: number[]): VerseBoundary[] => strengths.map((strength, index) => ({ bcv: 1001001 + index, strength }));

test('不长的范围只有一块', () => {
  assert.deepEqual(planChunkBounds(verses(Array(25).fill(0))), [[0, 25]]);
});

test('块界放在离 15 节最近的段首', () => {
  const s = Array(40).fill(0);
  s[0] = 3; s[9] = 3; s[16] = 3; s[30] = 3;
  assert.deepEqual(planChunkBounds(verses(s)), [[0, 16], [16, 40]]);
});

test('带小标题的段首优先于离 15 节更近的段首', () => {
  const s = Array(40).fill(0);
  s[15] = 3; s[22] = 4;
  assert.deepEqual(planChunkBounds(verses(s)), [[0, 22], [22, 40]]);
});

test('25 节内没有段首时拉长到下一个段首，不从段中切开', () => {
  const s = Array(55).fill(1);
  s[0] = 3; s[33] = 3;
  assert.deepEqual(planChunkBounds(verses(s)), [[0, 33], [33, 55]]);
});

test('40 节内都没有段首，就在 15 节附近最强处切', () => {
  const s = Array(60).fill(0);
  s[14] = 1;
  assert.deepEqual(planChunkBounds(verses(s))[0], [0, 14]);
});

test('剩下的不少于 6 节', () => {
  const s = Array(30).fill(0);
  s[27] = 3;
  const bounds = planChunkBounds(verses(s));
  assert.ok(bounds.every(([start, end]) => end - start >= 6), JSON.stringify(bounds));
});

test('块的范围写法', () => {
  assert.equal(chunkLabel('创世记', 1001001, 1002003), '创世记 1:1-2:3');
  assert.equal(chunkLabel('创世记', 1002004, 1002025), '创世记 2:4-25');
});

test('做到哪一步：每节有子句覆盖算分析过，块内子句都有译文算翻译过', () => {
  const chunk = { verses: [1001001, 1001002], startBcv: 1001001, endBcv: 1001002 };
  const clauses = [
    { id: '1001001a', firstWordId: 'o010010010011', lastWordId: 'o010010020011' },
    { id: '1001002a', firstWordId: 'o010010020021', lastWordId: 'o010010020051' },
  ];
  assert.deepEqual(chunkProgress(chunk, clauses.slice(0, 1), []), { analyzed: true, translated: false });
  assert.deepEqual(chunkProgress(chunk, [{ ...clauses[0], lastWordId: 'o010010010051' }], []), { analyzed: false, translated: false });
  const text = (sub: string, bcv: number, formatted = '[{"text":"起初"}]') => ({ bcv, sub, formatted, translationSpan: 1 });
  assert.deepEqual(chunkProgress(chunk, clauses, [text('a', 1001001)]), { analyzed: true, translated: false });
  assert.deepEqual(chunkProgress(chunk, clauses, [text('a', 1001001), { ...text('a', 1001002, '[]'), translationSpan: 0 }]), { analyzed: true, translated: true });
});

test('块里还没做的节：没分析的节、子句没译文的节', () => {
  const chunk = { verses: [1001001, 1001002, 1001003], startBcv: 1001001, endBcv: 1001003 };
  const clauses = [{ id: '1001001a', firstWordId: 'o010010010011', lastWordId: 'o010010010051' }, { id: '1001002a', firstWordId: 'o010010020011', lastWordId: 'o010010020051' }];
  const text = { bcv: 1001001, sub: 'a', formatted: '[{"text":"起初"}]', translationSpan: 1 };
  assert.deepEqual(chunkMissing(chunk, [], []), { unanalyzed: [1001001, 1001002, 1001003], untranslated: [1001001, 1001002, 1001003] });
  assert.deepEqual(chunkMissing(chunk, clauses, [text]), { unanalyzed: [1001003], untranslated: [1001002, 1001003] });
});

test('只写书名是整卷；其余原样', () => {
  const db = { lastVerseOfBook: (bookId: number) => (bookId === 1 ? 1050026 : undefined) };
  assert.equal(resolveRangeText(db, '创'), '创世记 1-50');
  assert.equal(resolveRangeText(db, ' 创世记 '), '创世记 1-50');
  assert.equal(resolveRangeText(db, '创 1:1-5'), '创 1:1-5');
  assert.throws(() => resolveRangeText(db, '出埃及记'), /没有出埃及记/);
});

test('块不跨诗与散文：创 48–49 在 49:2（雅各的祝福）处切开，诗篇标题与诗同块', () => {
  const verses = (book: number, chapters: Array<[number, number]>, from = 1) => chapters.flatMap(([chapter, count]) =>
    Array.from({ length: count - from + 1 }, (_, i) => book * 1_000_000 + chapter * 1000 + i + from));
  const fake = (bcvs: number[]) => ({
    verseEdges: () => bcvs.map((bcv) => ({ bcv, firstId: `x${bcv}`, lastAfter: ' ' })),
    hasParagraphs: () => false,
    paragraphsInRange: () => [],
  });
  const genesis = planChunks(fake(verses(1, [[48, 22], [49, 33]])) as never, '创 48-49');
  assert.ok(genesis.some((chunk) => chunk.startBcv === 1049002), genesis.map((chunk) => chunk.range).join(' / '));
  assert.equal(genesis.find((chunk) => chunk.startBcv === 1049002)?.genre, 'poetry');
  const psalms = planChunks(fake(verses(19, [[3, 8], [4, 8], [5, 12]], 0)) as never, '诗 3-5');
  assert.ok(psalms.every((chunk) => chunk.genre === 'poetry'));
});
