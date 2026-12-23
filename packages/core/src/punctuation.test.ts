import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fullWidthDeep, fullWidthPunctuation } from './punctuation.js';

test('半角标点：紧挨中文的改全角，章节号、外文、数字不动', () => {
  assert.equal(fullWidthPunctuation('你往那位神的殿去的时候,\n留心你的脚步。'), '你往那位神的殿去的时候，\n留心你的脚步。');
  assert.equal(fullWidthPunctuation('那位神为什么要发怒, 毁坏[你]的工程呢?'), '那位神为什么要发怒，毁坏[你]的工程呢？');
  assert.equal(fullWidthPunctuation('[声音就来],'), '[声音就来]，');
  assert.equal(fullWidthPunctuation('见 4:3，HALOT: to grant, to give；1,000 人'), '见 4:3，HALOT: to grant, to give；1,000 人');
  assert.equal(fullWidthPunctuation('to grant: give, take'), 'to grant: give, take');
});

test('半角标点：逐个字符串改，JSON 形式的小标题不破坏', () => {
  assert.deepEqual(fullWidthDeep({ clauseId: '21005001a', span: 1, note: '中文,前置', fix: [{ tokens: 'o1', zh: '好' }], paraTitle: '[{"text":"神前,少言"}]', merge: null }),
    { clauseId: '21005001a', span: 1, note: '中文，前置', fix: [{ tokens: 'o1', zh: '好' }], paraTitle: '[{"text":"神前，少言"}]', merge: null });
});
