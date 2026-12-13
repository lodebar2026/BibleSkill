/**
 * 翻译 briefing 的扩展词典简义：只留列出的几部、按列出的顺序，每部压成一行；出错时不影响 briefing。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExtClient } from './ext-client.js';
import { briefingGlosses } from './ext-lexicon.js';

const client = (text: string | Error): ExtClient => ({
  async callText() {
    if (text instanceof Error) throw text;
    return text;
  },
  close: async () => {},
});

const reply = JSON.stringify({
  wordId: 'n1',
  entries: [],
  fooLexicons: [
    { resource: 'a', resourceTitle: 'A', glosses: ['one', 'two', 'two', 'three', 'four'] },
    { resource: 'b', resourceTitle: 'B', glosses: ['x'.repeat(50)] },
    { resource: 'c', resourceTitle: 'C', glosses: [] },
  ],
});

test('只留列出的词典，按列出的顺序，每部最多三条、去重、过长截短', async () => {
  const lexicon = { server: 's', tool: 't', briefing: ['b', 'a', 'c', 'z'] };
  const result = await briefingGlosses(client(reply), lexicon, 'n1');
  const glosses = result && 'glosses' in result ? result.glosses : undefined;
  assert.deepEqual(Object.keys(glosses!), ['b', 'a']);
  assert.equal(glosses!.a, 'one; two; three');
  assert.equal(glosses!.b, `${'x'.repeat(40)}…`);
});

test('没有列出词典、找不到词时为 undefined', async () => {
  assert.equal(await briefingGlosses(client(reply), { server: 's', tool: 't' }, 'n1'), undefined);
  assert.equal(await briefingGlosses(client(JSON.stringify({ found: false })), { server: 's', tool: 't', briefing: ['a'] }, 'n1'), undefined);
  assert.equal(await briefingGlosses(client(reply), { server: 's', tool: 't', briefing: ['c'] }, 'n1'), undefined);
});

test('扩展出错时给出原因：调用失败、返回不了词典、列出的词典都报了原因（本机词典程序升级后连不上）', async () => {
  const lexicon = { server: 's', tool: 't', briefing: ['a', 'b'] };
  assert.deepEqual(await briefingGlosses(client(new Error('down')), lexicon, 'n1'), { error: 'down' });
  assert.deepEqual(await briefingGlosses(client('读取逐词数据出错'), lexicon, 'n1'), { error: '读取逐词数据出错' });
  const broken = JSON.stringify({ lexicons: [{ resource: 'a', glosses: [], reason: 'AppSettings is missing value' }, { resource: 'b', glosses: [], reason: null }] });
  assert.deepEqual(await briefingGlosses(client(broken), lexicon, 'n1'), { error: 'AppSettings is missing value' });
});
