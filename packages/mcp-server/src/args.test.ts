import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveRange } from './args.js';

test('range 写成不连续的几段时说明要分开提交', () => {
  assert.throws(() => resolveRange({ range: '尼 7:5-6, 7:8-15' }), /只能是一段连续经文.*分几次提交/);
  assert.throws(() => resolveRange({ range: '尼希米记 9:1,9:4-6' }), /只能是一段连续经文/);
  assert.equal(resolveRange({ range: '尼 7:5-15' }).startBcv, 16007005);
});
