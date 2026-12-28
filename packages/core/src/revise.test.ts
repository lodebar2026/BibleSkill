import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ClauseText } from './schemas.js';
import { locateText, locateWords, reviseRow } from './revise.js';

const w = (n: number) => `o010010010${n}01`;

function row(segments: Array<{ text: string; styleName?: string; note?: string }>, renderings: ClauseText['renderings'], sub = 'a'): ClauseText {
  return {
    bcv: 1001001, sub, translationSpan: 1, formatted: JSON.stringify(segments), paraTitle: null,
    renderings, alternatives: [], sources: ['ai'], version: 1,
  };
}

// 起初神创造天地：w1 起初、w2 创造、w3 神、w5 天、w6 地
const base = row([{ text: '起初神创造天地', note: '理由' }], [
  { tokens: w(1), zh: '起初', at: 0 },
  { tokens: w(2), zh: '创造', at: 3, note: '用词' },
  { tokens: w(3), zh: '神' },
  { tokens: w(5), zh: '天' },
  { tokens: w(6), zh: '地', at: 6 },
]);

test('原文侧：换掉一个词的译法，正文与对照一起改，后面的位置顺移', () => {
  const revision = locateWords(base, [w(2)]);
  assert.deepEqual([revision.at, revision.from, revision.tokens], [3, '创造', w(2)]);
  const after = reviseRow(base, revision, '造');
  assert.deepEqual(JSON.parse(after.formatted), [{ text: '起初神造天地', note: '理由' }]);
  assert.deepEqual(after.renderings, [
    { tokens: w(1), zh: '起初', at: 0 },
    { tokens: w(2), zh: '造', at: 3, note: '用词' },
    { tokens: w(3), zh: '神', at: 2 },
    { tokens: w(5), zh: '天', at: 4 },
    { tokens: w(6), zh: '地', at: 5 },
  ]);
  assert.deepEqual(after.sources, ['ai', 'human']);
  assert.equal(reviseRow(base, revision, '造', '新说明').renderings[1].note, '新说明');
  assert.throws(() => reviseRow(base, revision, ' '), /不能为空/);
});

test('原文侧：几个词并成一条区间对照；不相连、没有对照、不连续时报错', () => {
  const both = locateWords(base, [w(5), w(6)]);
  assert.deepEqual([both.at, both.from, both.tokens], [5, '天地', `${w(5)}-${w(6)}`]);
  const after = reviseRow(base, both, '诸天与地');
  assert.equal(JSON.parse(after.formatted)[0].text, '起初神创造诸天与地');
  assert.deepEqual(after.renderings.at(-1), { tokens: `${w(5)}-${w(6)}`, zh: '诸天与地', at: 5 });
  assert.equal(after.renderings.length, 4);
  assert.throws(() => locateWords(base, [w(1), w(2)]), /不相连/);
  assert.throws(() => locateWords(base, [w(4)]), /没有用词对照/);
  const gapped = row([{ text: '受了多少苦' }], [{ tokens: w(1), zh: '受…苦' }]);
  assert.throws(() => locateWords(gapped, [w(1)]), /不连续/);
});

test('译文侧：按偏移或唯一出现处定位；重合的对照跟着改；跨补词边界报错', () => {
  const rows = [base, row([{ text: '地是空虚' }], [], 'b')];
  assert.deepEqual(locateText(rows, '神', `${base.bcv}a`, 2), { key: '1001001a', at: 2, from: '神', covered: [] });
  assert.equal(locateText(rows, '空虚').key, '1001001b');
  assert.throws(() => locateText(rows, '地'), /不止一处/);
  assert.throws(() => locateText(rows, '光'), /找不到/);
  const after = reviseRow(base, locateText(rows, '神', '1001001a', 2), '上帝');
  assert.equal(JSON.parse(after.formatted)[0].text, '起初上帝创造天地');
  assert.deepEqual(after.renderings.find((item) => item.tokens === w(3)), { tokens: w(3), zh: '上帝', at: 2 });
  assert.equal(after.renderings.find((item) => item.tokens === w(2))!.at, 4);

  const supplied = row([{ text: '他', styleName: 'added', note: '补主语' }, { text: '说' }], []);
  assert.throws(() => reviseRow(supplied, locateText([supplied], '他说'), '她说'), /边界/);
  assert.deepEqual(JSON.parse(reviseRow(supplied, locateText([supplied], '他'), '她').formatted), [
    { text: '她', styleName: 'added', note: '补主语' }, { text: '说' },
  ]);
});

test('原文侧：改译动词 + 隔开的介词时，对照仍是分段的；中间的词不受牵连', () => {
  const split = row([{ text: '人扑向他们' }], [{ tokens: `${w(2)},${w(5)}`, zh: '扑向' }, { tokens: w(3), zh: '人' }]);
  assert.equal(locateWords(split, [w(3)]).tokens, w(3));
  const verb = locateWords(split, [w(2)]);
  assert.deepEqual([verb.from, verb.tokens], ['扑向', `${w(2)},${w(5)}`]);
  assert.equal(reviseRow(split, verb, '扑到').renderings.find((item) => item.zh === '扑到')!.tokens, `${w(2)},${w(5)}`);
});
