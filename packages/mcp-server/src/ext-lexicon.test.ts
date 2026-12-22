/**
 * 翻译 briefing 的扩展词典简义：只留列出的几部、按列出的顺序，每部压成一行；出错时不影响 briefing。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExtClient } from './ext-client.js';
import { briefingGlosses, fullArticle, lexiconDefinition, ruleResources } from './ext-lexicon.js';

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

test('列出的词典里没有这个词、别的词典有：不算出错', async () => {
  const partial = JSON.stringify({ lexicons: [{ resource: 'a', glosses: [], reason: 'no entry' }, { resource: 'x', glosses: ['y'] }] });
  assert.equal(await briefingGlosses(client(partial), { server: 's', tool: 't', briefing: ['a'] }, 'n1'), undefined);
});

test('整篇词条：取 html；词典里没有为 undefined；调用失败、报了原因的给 error', async () => {
  const lexicon = { server: 's', tool: 't', briefing: ['a'] };
  assert.deepEqual(await fullArticle(client(JSON.stringify({ wordId: 'n1', fooLexicons: { resource: 'a', html: '<p>x</p>' } })), lexicon, 'n1', 'a'), { html: '<p>x</p>' });
  assert.equal(await fullArticle(client(JSON.stringify({ wordId: 'n1' })), lexicon, 'n1', 'a'), undefined);
  assert.deepEqual(await fullArticle(client(new Error('down')), lexicon, 'n1', 'a'), { error: 'down' });
  assert.deepEqual(await fullArticle(client(JSON.stringify({ fooLexicons: { resource: 'a', notFound: true, reason: 'broken' } })), lexicon, 'n1', 'a'), { error: 'broken' });
});

test('briefingBy：按新旧约、语言与词类分工，取第一条对上的规则；冠词、宾格标记不查', () => {
  const lexicon = { server: 'ext', tool: 'lookup', briefing: ['nt-lex', 'ot-lex'], briefingBy: [
    { testament: 'ot' as const, lang: 'hebrew' as const, pos: 'verb' as const, resources: ['ot-lex', 'ot-syntax'] },
    { testament: 'ot' as const, lang: 'hebrew' as const, pos: ['noun' as const, 'preposition' as const], resources: ['ot-syntax', 'ot-lex'] },
    { testament: 'ot' as const, lang: 'hebrew' as const, pos: ['conjunction' as const, 'relative' as const, 'interjection' as const], resources: ['ot-lex'] },
  ] };
  const ot = (morph: string) => ({ id: 'o010220010001', bcv: 1022001, morph });
  assert.deepEqual(ruleResources(lexicon, ot('HVhw3ms')), ['ot-lex', 'ot-syntax']);
  assert.deepEqual(ruleResources(lexicon, ot('HNcmsa')), ['ot-syntax', 'ot-lex']);
  assert.deepEqual(ruleResources(lexicon, ot('HR')), ['ot-syntax', 'ot-lex']);
  assert.deepEqual(ruleResources(lexicon, ot('HTr')), ['ot-lex']);
  assert.deepEqual(ruleResources(lexicon, ot('HTj')), ['ot-lex']);
  assert.equal(ruleResources(lexicon, ot('HNpm')), undefined);
  assert.equal(ruleResources(lexicon, ot('HTd')), undefined);
  assert.equal(ruleResources(lexicon, ot('HTo')), undefined);
  // 亚兰文、新约不在这几条规则里
  assert.equal(ruleResources(lexicon, ot('AVqp3ms')), undefined);
  assert.equal(ruleResources(lexicon, { id: 'n440150250011', bcv: 44015025, morph: 'V-AAI-3S' }), undefined);
});

test('简义里混着的义项小字母不算', async () => {
  const text = JSON.stringify({ lexicons: [{ resource: 'a', glosses: ['land', 'territory', 'a', 'to', 'a'] }] });
  assert.deepEqual(await briefingGlosses(client(text), { server: 'ext', tool: 'lookup', briefing: ['a'] }, 'o1'), { glosses: { a: 'land; territory' }, resource: 'a' });
});

test('释义：一次只要一部，按顺序给第一部有这个词的；都没有为 undefined，出错给原因', async () => {
  const lexicon = { server: 's', tool: 't', args: { numbering: 'x' } };
  const asked: Array<Record<string, unknown>> = [];
  const byResource = (replies: Record<string, unknown>): ExtClient => ({
    async callText(_tool, args) {
      asked.push(args);
      return JSON.stringify({ fooLexicons: replies[args.resource as string] ?? [] });
    },
    close: async () => {},
  });
  const found = await lexiconDefinition(byResource({ b: [{ resource: 'b', resourceTitle: 'B', glosses: ['g'], definition: 'd' }] }), lexicon, 'n1', ['a', 'b', 'c']);
  assert.deepEqual(found, { resource: 'b', title: 'B', glosses: ['g'], definition: 'd' });
  assert.deepEqual(asked, ['a', 'b'].map((resource) => ({ numbering: 'x', wordId: 'n1', detail: 'definition', resource, sources: [] })));
  assert.equal(await lexiconDefinition(byResource({}), lexicon, 'n1', ['a']), undefined);
  assert.deepEqual(await lexiconDefinition(byResource({ a: [{ resource: 'a', glosses: [], reason: 'broken' }] }), lexicon, 'n1', ['a']), { error: 'broken' });
  assert.deepEqual(await lexiconDefinition(client(new Error('down')), lexicon, 'n1', ['a']), { error: 'down' });
});
