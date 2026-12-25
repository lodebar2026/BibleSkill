import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Token } from './db.js';
import { findPhrase, phraseKey, phraseMatches, phraseParts } from './phrase.js';
import { GlossaryEntrySchema, type GlossaryEntry } from './schemas.js';

const entry = (fields: Partial<GlossaryEntry>): GlossaryEntry => GlossaryEntrySchema.parse({
  strong: 'H0001', senseKey: null, lemma: '', zh: '译', level: 'preferred', note: '', scope: 'all', version: 0, ...fields,
});

/** 「原形/Strong/词法」一串 → 词。 */
const words = (...list: Array<[string, string, string]>): Token[] => list.map(([lemma, strong, morph], index) => ({
  id: `o01001001${String(index + 1).padStart(3, '0')}1`, ref: '', bcv: 1001001, ord: index, surface: lemma, after: ' ', translit: '', lemma, strong, morph,
  glossEn: '', glossZh: null, sense: null, editions: null, textType: 'L', variantNote: null, significant: false, naBracket: false, qere: false, ketiv: null, speechStart: false,
}));
const VERB: [string, string, string] = ['דָבַר', 'H1696G', 'HVpp3ms'];
const ON: [string, string, string] = ['עַל', 'H5921A', 'HR'];
const HEART: [string, string, string] = ['לֵב', 'H3820A', 'HNcmsc'];
const X: [string, string, string] = ['אֶ֫רֶץ', 'H0776G', 'HNcbsa'];
const phrase = entry({ strong: 'H1696', phrase: 'עַל+לֵב' });

test('词组写法：去元音、Strong 号、可换的词；键与写法无关', () => {
  assert.deepEqual(phraseParts('עַל + לֵב/h3824'), [['על'], ['לב', 'H3824']]);
  assert.equal(phraseKey('עַל+לֵב/לֵבָב'), phraseKey('על+לבב/לב'));
  assert.notEqual(phraseKey('עַל+לֵב'), phraseKey('לֵב+עַל'));
});

test('动词作主词：位置不限；其余的词要按次序、挨着', () => {
  assert.equal(findPhrase(phrase, words(VERB, X, X, X, X, X, ON, HEART)).length, 1);
  assert.equal(findPhrase(phrase, words(ON, HEART, VERB)).length, 1);
  assert.equal(findPhrase(phrase, words(VERB, HEART, ON)).length, 0);
  assert.equal(findPhrase(phrase, words(VERB, ON, X, X, X, X, HEART)).length, 0);
  assert.equal(findPhrase(entry({ ...phrase, stem: 'qal' }), words(VERB, ON, HEART)).length, 0);
  // 两个主词只有近的算
  const [match] = findPhrase(phrase, words(VERB, X, VERB, ON, HEART));
  assert.equal(match[0].ord, 2);
});

test('名词作主词：也要挨着；与主词相同的词不重复算', () => {
  const noun = entry({ strong: 'H3820', phrase: 'אֶרֶץ' });
  assert.equal(findPhrase(noun, words(HEART, X)).length, 1);
  assert.equal(findPhrase(noun, words(HEART, ON, ON, ON, ON, X)).length, 0);
  assert.equal(findPhrase(entry({ strong: 'H0776', phrase: 'אֶרֶץ' }), words(X, X)).length, 1);
  assert.equal(findPhrase(entry({ strong: 'H0776', phrase: 'אֶרֶץ' }), words(X)).length, 0);
});

test('同一处几条都对得上时取词多的', () => {
  const short = entry({ strong: 'H1696', phrase: 'לֵב', zh: '短' });
  assert.deepEqual(phraseMatches(words(VERB, ON, HEART), '创世记', [short, phrase]).map((match) => match.entry), [phrase]);
});
