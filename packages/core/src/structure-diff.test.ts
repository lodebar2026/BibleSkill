import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ReferenceClause } from './reference-project.js';
import { clauseKind, diffStructure, type DiffToken, type OurClause } from './structure-diff.js';

const BCV = 16001001;
// 7 个词：0 连词，1-3 实词，4 连词，5-6 实词
const id = (n: number) => `o${BCV}${String(n + 1).padStart(3, '0')}1`;
const MORPHS = ['HC', 'HVqw3ms', 'HNcmsa', 'HNpm', 'HC', 'HVqp3ms', 'HNcmsa'];
const tokens: DiffToken[] = MORPHS.map((morph, n) => ({ id: id(n), bcv: BCV, surface: `w${n}`, morph, strong: morph === 'HC' ? 'H9002' : `H${1000 + n}` }));

const ours = (sub: string, first: number, last: number, extra: Partial<OurClause> = {}): OurClause => ({
  id: `${BCV}${sub}`, type: 'Way0', parentId: null, modifies: null, firstWordId: id(first), lastWordId: id(last), ...extra,
});
const theirs = (sub: string, first: number, last: number, extra: Partial<ReferenceClause> = {}): ReferenceClause => ({
  id: `${BCV}${sub}`, bcv: BCV, type: 'Way0', parentId: null, modifies: null, firstWordId: id(first), lastWordId: id(last), ...extra,
});

test('切分相同、只差连词归前句还是后句的不报', () => {
  const diffs = diffStructure(tokens, [ours('a', 0, 3), ours('b', 4, 6)], [theirs('a', 0, 4), theirs('b', 5, 6)]);
  assert.deepEqual(diffs, []);
});

test('一方切开、另一方没切报 boundary', () => {
  const diffs = diffStructure(tokens, [ours('a', 0, 6)], [theirs('a', 0, 3), theirs('b', 4, 6)]);
  assert.equal(diffs.length, 1);
  assert.equal(diffs[0].kind, 'boundary');
  assert.match(diffs[0].ours, /切成 1 句/);
  assert.match(diffs[0].theirs, /切成 2 句/);
});

test('实词换了句报 boundary', () => {
  const diffs = diffStructure(tokens, [ours('a', 0, 3), ours('b', 4, 6)], [theirs('a', 0, 2), theirs('b', 3, 6)]);
  assert.deepEqual(diffs.map((diff) => diff.kind), ['boundary']);
});

test('挂靠不同报 parent，参照的母句按配上的子句换成本项目 id', () => {
  const diffs = diffStructure(tokens,
    [ours('a', 0, 3), ours('b', 4, 6, { parentId: `${BCV}a` })],
    [theirs('x', 0, 3), theirs('y', 4, 6)]);
  assert.deepEqual(diffs.map((diff) => [diff.kind, diff.clauses]), [['parent', [`${BCV}b`]]]);
  assert.match(diffs[0].theirs, /独立句/);
});

test('modifies 两边都写了且不重叠才报；一方没写不比', () => {
  const a = [ours('a', 0, 3), ours('b', 4, 6, { parentId: `${BCV}a`, modifies: id(2) })];
  assert.deepEqual(diffStructure(tokens, a, [theirs('a', 0, 3), theirs('b', 4, 6, { parentId: `${BCV}a` })]), []);
  const diffs = diffStructure(tokens, a, [theirs('a', 0, 3), theirs('b', 4, 6, { parentId: `${BCV}a`, modifies: [id(3), id(3)] })]);
  assert.deepEqual(diffs.map((diff) => diff.kind), ['modifies']);
});

test('类型只比动词形式：XQtl 与 Qtl0 相同，Ptcp 与 NmCl 不同；参照没标类型不比', () => {
  assert.equal(clauseKind('XQtl'), clauseKind('Qtl0'));
  assert.equal(clauseKind('QtlX'), 'Qtl');
  assert.deepEqual(diffStructure(tokens, [ours('a', 0, 6, { type: 'XQtl' })], [theirs('a', 0, 6, { type: 'Qtl0' })]), []);
  assert.deepEqual(diffStructure(tokens, [ours('a', 0, 6, { type: 'Ptcp' })], [theirs('a', 0, 6, { type: 'NmCl' })]).map((diff) => diff.kind), ['type']);
  assert.deepEqual(diffStructure(tokens, [ours('a', 0, 6, { type: 'Ptcp' })], [theirs('a', 0, 6, { type: '' })]), []);
});

test('参照「同b」的续接片段并回 b', () => {
  const diffs = diffStructure(tokens,
    [ours('a', 0, 6), ours('b', 2, 3)],
    [theirs('a', 0, 1), theirs('b', 2, 3), theirs('c', 4, 6, { type: '同1a', continues: `${BCV}a` })]);
  assert.deepEqual(diffs, []);
});

test('只有一方有分析的节不比', () => {
  assert.deepEqual(diffStructure(tokens, [ours('a', 0, 6)], []), []);
});

test('只是切分粗细不同（一方把从句单切、挂在本组母句下）不报；连带的修饰对象差别也不报', () => {
  const diffs = diffStructure(tokens,
    [ours('a', 0, 3), ours('b', 4, 4, { parentId: `${BCV}a`, modifies: id(2) }), ours('c', 5, 6, { parentId: `${BCV}b`, modifies: id(4) })],
    [theirs('a', 0, 4), theirs('c', 5, 6, { parentId: `${BCV}a`, modifies: [id(2), id(2)] })]);
  assert.deepEqual(diffs, []);
});

test('两句并列（母句都在组外）而参照合成一句，照样报 boundary', () => {
  const diffs = diffStructure(tokens, [ours('a', 0, 3), ours('b', 4, 6)], [theirs('a', 0, 6)]);
  assert.deepEqual(diffs.map((diff) => diff.kind), ['boundary']);
});
