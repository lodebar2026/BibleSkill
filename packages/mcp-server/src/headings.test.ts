import assert from 'node:assert/strict';
import test from 'node:test';
import type { ClauseText } from '@bs/core';
import { keepHeadings } from './service.js';

const title = (text: string) => JSON.stringify([{ text }]);
const row = (sub: string, paraTitle: string | null): ClauseText => ({
  bcv: 1001001, sub, translationSpan: 1, formatted: JSON.stringify([{ text: '译文。' }]), paraTitle, renderings: [], alternatives: [], sources: ['ai'], version: 0,
});
const stored = [row('a', title('旧标题')), row('b', '[]')];

test('keepHeadings：整次没给标题时沿用原有的', () => {
  const rows = [row('a', '[]'), row('b', '[]')];
  assert.deepEqual(keepHeadings(rows, [{ clauseId: '1001001a' }, { clauseId: '1001001b' }], stored), ['1001001a']);
  assert.deepEqual(rows.map((item) => item.paraTitle), [title('旧标题'), '[]']);
});

test('keepHeadings：给了别的标题算重拟，空串是明确去掉，非段首不加', () => {
  const redrafted = [row('a', '[]'), row('b', title('新标题'))];
  assert.deepEqual(keepHeadings(redrafted, [{ clauseId: '1001001a' }, { clauseId: '1001001b', paraTitle: '新标题' }], stored), []);
  assert.equal(redrafted[0].paraTitle, '[]');
  const removed = [row('a', '[]')];
  assert.deepEqual(keepHeadings(removed, [{ clauseId: '1001001a', paraTitle: '' }], stored), []);
  assert.equal(removed[0].paraTitle, '[]');
  const notStart = [row('a', null)];
  assert.deepEqual(keepHeadings(notStart, [{ clauseId: '1001001a' }], stored), []);
  assert.equal(notStart[0].paraTitle, null);
});
