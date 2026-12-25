import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { BibleDb, GlossaryEntrySchema, type GlossaryEntry, type Token } from '@bs/core';
import { checkRenderings, glossaryFor } from './consistency.js';
import { phraseBriefing, phraseVerses, phrasesWithWord } from './phrase-check.js';

const DB = fileURLToPath(new URL('../../../data/bible.sqlite', import.meta.url));
const skip = existsSync(DB) ? false : '没有 data/bible.sqlite';

const entry = (fields: Partial<GlossaryEntry>): GlossaryEntry => GlossaryEntrySchema.parse({
  strong: 'H1696', senseKey: null, lemma: 'דִּבֶּר', phrase: 'עַל+לֵב/לֵבָב', zh: '对…的心讲话', level: 'preferred', note: '', scope: 'all', version: 0, ...fields,
});
const formatted = (text: string) => JSON.stringify([{ text }]);

test('词组条目：译文合乎的放行，里面的词不再逐个查；不合的拦下，写 note 放行', { skip }, () => {
  const db = new BibleDb(DB);
  // 得 2:13d：你又对你婢女的心讲话
  const tokens = db.tokensInRange(8002013, 8002013);
  const id = (word: string) => `o08002013${word}`;
  const check = (zh: string, glossary: GlossaryEntry[], note?: string) => checkRenderings({
    formatted: formatted(zh),
    renderings: [{ tokens: id('0091'), zh: '讲话', note }, { tokens: id('0111'), zh: '心' }, { tokens: id('0121'), zh: '婢女' }],
  }, tokens, '路得记', glossary, new Map());

  // 主词另有的单词条目（锁定别的译法）让位给词组
  const word = entry({ strong: 'H1696G', phrase: null, zh: '说', level: 'locked' });
  assert.deepEqual(check('又对你婢女的心讲话', [entry({}), word]), []);
  assert.equal(check('又对你婢女的心讲话', [word]).length, 1);

  const wrong = check('又安慰你的婢女', [entry({}), word]);
  assert.equal(wrong.length, 1);
  assert.equal(wrong[0].severity, 'warning');
  assert.match(wrong[0].message, /默认译为「对…的心讲话」/);
  assert.deepEqual(check('又安慰你的婢女', [entry({})], '不照惯用语译'), []);
  // 写 note 放行词组后，各词仍按自己的条目查
  assert.match(check('又安慰你的婢女', [entry({}), word], '不照惯用语译')[0].message, /锁定译为「说」/);
  assert.equal(check('又安慰你的婢女', [entry({ level: 'locked' })], '理由')[0].severity, 'error');
});

test('词组条目：只在这条译文自己的词里找；几个词合译也查', { skip }, () => {
  const db = new BibleDb(DB);
  const tokens = db.tokensInRange(8002013, 8002013);
  const id = (word: string) => `o08002013${word}`;
  // 同一节的另一句（你安慰了我）不含这几个词
  assert.deepEqual(checkRenderings({ formatted: formatted('因为你安慰了我'), renderings: [{ tokens: id('0071'), zh: '安慰' }] }, tokens, '路得记', [entry({})], new Map()), []);
  const merged = (zh: string) => checkRenderings({ renderings: [{ tokens: `${id('0091')}-${id('0122')}`, zh }] }, tokens, '路得记', [entry({})], new Map());
  assert.deepEqual(merged('对你婢女的心讲话'), []);
  assert.equal(merged('安慰你的婢女').length, 1);
});

test('词组条目不当作主词自己的条目；briefing、按词查、全书查找', { skip }, () => {
  const db = new BibleDb(DB);
  const tokens = db.tokensInRange(8002013, 8002013);
  const verb = tokens.find((token) => token.id === 'o080020130091') as Token;
  assert.equal(glossaryFor(verb, '路得记', [entry({ strong: 'H1696G' })]), undefined);

  assert.deepEqual(phraseBriefing([{ id: '8002013a', tokens: tokens.slice(0, 5) }, { id: '8002013d', tokens }], '路得记', [entry({})])?.map((item) => item.here), [['8002013d']]);
  assert.equal(phraseBriefing([{ id: '8002013d', tokens }], '创世记', [entry({ scope: '路得记' })]), undefined);

  assert.equal(phrasesWithWord({ strong: 'H3820A', lemma: 'לֵב' }, [entry({})]).length, 1);
  assert.equal(phrasesWithWord({ strong: 'H0559', lemma: 'אָמַר' }, [entry({})]).length, 0);

  const verses = phraseVerses(db, entry({}), () => true);
  for (const bcv of [1034003, 1050021, 7019003, 8002013, 10019007, 14030022, 14032006, 23040002, 28002014]) assert.ok(verses.includes(bcv), String(bcv));
});
