import assert from 'node:assert/strict';
import { test } from 'node:test';
import { grammarExcerpt, grammarSections, grammarToolHint, verseRefPattern } from './grammar.js';

const GEN_31_15 = 1031015;

test('按小节字母切分，只标出提到本节的小节', () => {
  const text = [
    '§ 1. Title.', 'a', 'Intro, see Ex 3:14.', 'b', 'First point.', 'More of b, e.g. Gn 30:2, 31:15, 46:4.',
    'q', 'Another point, Gen 31:150 and 131:15 do not count.', 'aa', 'Late point (Gen. 31:15).',
  ].join('\n\n');
  const excerpt = grammarExcerpt(text, GEN_31_15);
  assert.equal(excerpt.matched, true);
  assert.deepEqual(excerpt.sections.map((item) => item.label), [null, 'a', 'b', 'q', 'aa']);
  assert.deepEqual(excerpt.sections.filter((item) => item.hit).map((item) => item.label), ['b', 'aa']);
  assert.equal(excerpt.sections[2].text, 'First point.\n\nMore of b, e.g. Gn 30:2, 31:15, 46:4.');
});

test('没有小节字母时每段算一节；一处都没提到时 matched 为 false', () => {
  const plain = grammarExcerpt('Para one.\n\nPara two cites 31.15 here.\n\nPara three.', GEN_31_15);
  assert.deepEqual(plain.sections.map((item) => item.hit), [false, true, false]);
  assert.equal(grammarExcerpt('Only 31:14–16 here.', GEN_31_15).matched, false);
});

test('引用式样：章:节、章.节，前后不连别的数字', () => {
  const pattern = verseRefPattern(GEN_31_15);
  for (const yes of ['Gn 31:15', 'Gen. 31.15', '31:15f', '(31 : 15)']) assert.match(yes, new RegExp(pattern.source));
  for (const no of ['31:150', '131:15', '2:31:15', '31:1']) assert.doesNotMatch(no, new RegExp(pattern.source));
});

test('调用说明写明工具与参数，没有正文工具时不提', () => {
  const full = grammarToolHint({ server: 'ext', tool: 'refs', article: { tool: 'fetch' } }, 'analyze');
  assert.match(full, /ext 服务器的 refs/);
  assert.match(full, /"resource":"<resourceId>","ref":"<articleName>"/);
  const listOnly = grammarToolHint({ server: 'ext', tool: 'refs' }, 'chat');
  assert.doesNotMatch(listOnly, /articleName/);
  assert.match(listOnly, /用户问某节的语法点/);
});

test('按块切小节：块下标不含小节字母那一块，空块跳过', () => {
  const sections = grammarSections(['§ 1', 'a', 'x Gn 31:15', '', 'b', 'more text', 'and more'], GEN_31_15);
  assert.deepEqual(sections.map((item) => [item.label, item.blocks, item.hit]), [[null, [0], false], ['a', [2], true], ['b', [5, 6], false]]);
});
