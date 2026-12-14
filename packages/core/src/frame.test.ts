/**
 * 搭配：介词去元音比较（前缀 מ 与 מִן 同），obj / obj2 别名，几项都在才算对上。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { frameMatches, frameParts, framePart } from './frame.js';

test('搭配各项的比较形式', () => {
  assert.equal(framePart('לְ'), 'ל');
  assert.equal(framePart('מִן'), 'מן');
  assert.equal(framePart('מ'), 'מן');
  assert.equal(framePart('accus.'), 'obj');
  assert.equal(framePart('o2'), 'obj2');
  assert.equal(framePart('ἐν'), 'εν');
  assert.deepEqual(frameParts('obj2 + לְ + obj2'), ['obj2', 'ל']);
});

test('搭配要几项都在', () => {
  assert.equal(frameMatches('obj2+לְ', ['obj', 'obj2', 'ל']), true);
  assert.equal(frameMatches('עַל', ['obj', 'ל']), false);
  assert.equal(frameMatches('', ['obj']), false);
});
