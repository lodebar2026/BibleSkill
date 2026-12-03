import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diffParts, trimSame } from './text-diff.js';

test('内容相同返回 null', () => {
  assert.equal(diffParts('起初神创造天地。', '起初神创造天地。'), null);
});

test('只标出改了的字', () => {
  assert.deepEqual(diffParts('起初神创造天地。', '太初神创造天地。'), [
    { kind: 'del', text: '起' }, { kind: 'ins', text: '太' }, { kind: 'same', text: '初神创造天地。' },
  ]);
});

test('id 整体比较，不拆成单个数字', () => {
  assert.deepEqual(diffParts('w1–w5 · 挂 1001001a', 'w1–w5 · 挂 1001001b'), [
    { kind: 'same', text: 'w1–w5 · 挂 ' }, { kind: 'del', text: '1001001a' }, { kind: 'ins', text: '1001001b' },
  ]);
});

test('长段相同的文字收成省略号', () => {
  const parts = trimSame(diffParts('甲'.repeat(40) + '乙', '甲'.repeat(40) + '丙')!, 3);
  assert.deepEqual(parts, [{ kind: 'same', text: '…甲甲甲' }, { kind: 'del', text: '乙' }, { kind: 'ins', text: '丙' }]);
});
