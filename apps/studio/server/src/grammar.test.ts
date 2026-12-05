/**
 * 「语法」页：扩展返回的条目与正文的解析（不连扩展）。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseGrammarArticle, parseGrammarResult } from './grammar.js';

test('条目：补默认值、按 owned 或书名判断能否取正文、主题说明两种写法都认', () => {
  const result = parseGrammarResult(JSON.stringify({
    reference: '创世记 31:15',
    typeGlossary: { Syntax: 'about syntax', Bad: 3 },
    items: [
      { type: 'Syntax', resourceId: 'R1', resourceTitle: 'Book One', articleName: 'S.1', articleTitle: '§ 1', count: 2 },
      { type: 'Syntax', resourceId: 'R2', articleName: 'S.2', count: 1 },
      { type: 'Morphology', resourceId: 'R3', resourceTitle: 'Book Three', articleName: 'S.3', owned: false },
      { type: 'Syntax', articleName: 'missing resource' },
    ],
  }));
  assert.equal(result.reference, '创世记 31:15');
  assert.deepEqual(result.glossary, { Syntax: 'about syntax' });
  assert.deepEqual(result.items.map((item) => [item.resourceId, item.owned, item.count]), [['R1', true, 2], ['R2', false, 1], ['R3', false, 0]]);
  assert.equal(result.error, undefined);
  assert.deepEqual(parseGrammarResult(JSON.stringify({ items: [], typeGlossary: [{ type: 'Syntax', description: 'd' }] })).glossary, { Syntax: 'd' });
});

test('不可用、没找到、不是 JSON 时给 error，不抛出', () => {
  assert.equal(parseGrammarResult(JSON.stringify({ available: false, reason: 'sidecar down' })).error, 'sidecar down');
  assert.equal(parseGrammarResult(JSON.stringify({ notFound: true, reason: 'no data', items: [] })).error, 'no data');
  assert.match(parseGrammarResult('oops').error!, /不是 JSON/);
});

test('正文：取 title 与 text；取不到时给原因', () => {
  assert.deepEqual(parseGrammarArticle(JSON.stringify({ title: '§ 1', text: 'body' })), { title: '§ 1', text: 'body' });
  assert.equal(parseGrammarArticle(JSON.stringify({ notFound: true, reason: '本机没有' })).error, '本机没有');
  assert.equal(parseGrammarArticle(JSON.stringify({ available: false })).error, '取不到这篇');
  assert.deepEqual(parseGrammarArticle('plain text'), { title: '', text: 'plain text' });
  assert.deepEqual(parseGrammarArticle(JSON.stringify({ title: 't', text: 'x', html: '<p>x</p>' })), { title: 't', text: 'x', html: '<p>x</p>' });
});
