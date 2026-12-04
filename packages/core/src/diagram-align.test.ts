import assert from 'node:assert/strict';
import { test } from 'node:test';
import { coverCuts, wordCover } from './diagram-align.js';

const tokens = ['o1', 'o2', 'o3', 'o4'].map((id) => ({ id }));

test('词级对照：区间展开成各词，被隔开的译法各段都算，∅ 与没有对照的字为空', () => {
  const plain = '他受了多少苦';
  const cover = wordCover({
    renderings: [
      { tokens: 'o1-o2', zh: '受…苦' },
      { tokens: 'o3', zh: '多少' },
      { tokens: 'o4', zh: '∅' },
    ],
  }, plain, tokens);
  assert.deepEqual(cover, ['', 'o1 o2', '', 'o3', 'o3', 'o1 o2']);
  assert.deepEqual(coverCuts(cover, 0, plain.length), [0, 1, 2, 3, 5, 6]);
  assert.deepEqual(coverCuts(cover, 3, 5), [3, 5]);
});

test('词级对照：at 过期时重新定位；几个词合译成同一个中文词时都记上', () => {
  const cover = wordCover({
    renderings: [
      { tokens: 'o2', zh: '天地', at: 5 },
      { tokens: 'o1', zh: '天地' },
    ],
  }, '创造天地', tokens);
  assert.deepEqual(cover, ['', '', 'o1 o2', 'o1 o2']);
});
