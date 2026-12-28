import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inTokenRanges, joinTokenRanges, tokenRangesOverlap } from './ids.js';

test('分段的 tokens：拆开、拼回、判断相交，中间隔着的词不算在内', () => {
  assert.equal(joinTokenRanges(['n01-n02', 'n05', 'n05']), 'n01-n02,n05');
  assert.equal(inTokenRanges('n02,n05', 'n05'), true);
  assert.equal(inTokenRanges('n02,n05', 'n03'), false);
  assert.equal(tokenRangesOverlap('n02,n05', 'n03-n04'), false);
  assert.equal(tokenRangesOverlap('n02,n05', 'n04-n06'), true);
});
