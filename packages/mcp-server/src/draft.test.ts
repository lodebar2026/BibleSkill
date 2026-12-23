import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keepDrafts, mergeDrafts, type TranslationDrafts } from './draft.js';

const all = () => true;
const city = { clauseId: '28008014c', span: 1, text: '犹大增多坚固的城，', renderings: [{ tokens: 'o1', zh: '增多' }, { tokens: 'o2', zh: '城' }] };
const fire = { clauseId: '28008014d', span: 1, text: '我要降火', renderings: [{ tokens: 'o3', zh: '火' }] };
const drafts = (...items: Array<{ clauseId: string }>): TranslationDrafts => {
  const map: TranslationDrafts = new Map();
  keepDrafts(map, items, new Set(items.map((item) => Number(item.clauseId.slice(0, 8)))));
  return map;
};

test('补交：fix 换词时译文跟着换，没给的句子照暂存的', () => {
  const { items, patched } = mergeDrafts([{ clauseId: '28008014c', fix: [{ tokens: 'o2', zh: '城邑' }] }], drafts(city, fire), all);
  assert.deepEqual(items, [{ ...city, text: '犹大增多坚固的城邑，', renderings: [{ tokens: 'o1', zh: '增多' }, { tokens: 'o2', zh: '城邑' }] }, fire]);
  assert.deepEqual(patched, { '28008014c': '犹大增多坚固的城邑，' });
});

test('补交：只补说明、补漏掉的词、同时给 text、旧词不止一处时不自动换', () => {
  const merge = (item: object) => mergeDrafts([{ clauseId: '28008014c', ...item }], drafts(city), all).items[0] as typeof city;
  assert.deepEqual(merge({ fix: [{ tokens: 'o2', note: '同译' }] }), { ...city, renderings: [city.renderings[0], { tokens: 'o2', zh: '城', note: '同译' }] });
  assert.deepEqual(merge({ fix: [{ tokens: 'o9', zh: '坚固' }] }).renderings.at(-1), { tokens: 'o9', zh: '坚固' });
  assert.equal(merge({ text: '犹大多造坚城', fix: [{ tokens: 'o1', zh: '多造' }] }).text, '犹大多造坚城');
  const twice = { ...city, text: '城连着城' };
  assert.equal((mergeDrafts([{ clauseId: city.clauseId, fix: [{ tokens: 'o2', zh: '城邑' }] }], drafts(twice), all).items[0] as typeof city).text, '城连着城');
  assert.throws(() => merge({ fix: [{ tokens: 'o9', note: 'x' }] }), /没有 o9 这条 rendering/);
});

test('补交：整句重写时同节其余的补齐；没有暂存时 fix 报错；写入后清掉', () => {
  const map = drafts(city, fire);
  const rewritten = { ...fire, text: '我却要降火' };
  assert.deepEqual(mergeDrafts([rewritten], map, all).items, [rewritten, city]);
  keepDrafts(map, [city, fire], new Set());
  assert.equal(map.size, 0);
  assert.deepEqual(mergeDrafts([rewritten], map, all).items, [rewritten]);
  assert.throws(() => mergeDrafts([{ clauseId: '28008014c', fix: [] }], map, all), /没有暂存的译文/);
});

test('补交：跨节合译的两节一起带上，不越出范围', () => {
  const head = { clauseId: '44015017d', span: 2, text: '甲', renderings: [] };
  const tail = { clauseId: '44015018a', span: 0, text: '', renderings: [] };
  const fix = [{ clauseId: '44015017d', note: '改', fix: [] }];
  assert.equal(mergeDrafts(fix, drafts(head, tail), all).items.length, 2);
  assert.equal(mergeDrafts([{ ...tail }], drafts(head, tail), all).items.length, 2);
  assert.equal(mergeDrafts(fix, drafts(head, tail), (bcv) => bcv === 44015017).items.length, 1);
});
