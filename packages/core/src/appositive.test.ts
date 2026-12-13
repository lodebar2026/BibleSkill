import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isAppositive } from './appositive.js';
import type { TokenSyntax } from './db.js';

const node = (id: number, rule: string) => ({ id, role: null, rule, cls: 'np', clauseType: null });
// 徒 15:25–26：Np-Appos 下一边是 Βαρναβᾷ καὶ Παύλῳ，一边是 ἀνθρώποις παραδεδωκόσι …
const root = [node(1, 'ClCl2'), node(2, 'PrepNp'), node(3, 'Np-Appos')];
const syntax = new Map<string, TokenSyntax>([
  ['names', { role: null, path: [...root, node(4, 'Np-Appos'), node(5, 'NpaNp')] }],
  ['men', { role: null, path: [...root, node(6, 'NpAdjp')] }],
  ['other', { role: null, path: [node(1, 'ClCl2'), node(7, 'NpAdjp')] }],
]);

test('同位语：首词是名词、与所配的词分属同一个 Np-Appos 的不同部分', () => {
  assert.equal(isAppositive({ id: 'men', morph: 'N-DPM' }, 'names', syntax), true);
  // 首词不是名词（分词、关系代词开头的是定语）
  assert.equal(isAppositive({ id: 'men', morph: 'V-RAP-DPM' }, 'names', syntax), false);
  // 最后一个共同结点不是同位结构
  assert.equal(isAppositive({ id: 'other', morph: 'N-DPM' }, 'names', syntax), false);
  assert.equal(isAppositive({ id: 'men', morph: 'N-DPM' }, undefined, syntax), false);
});
