/**
 * 查学术词典用的词类：在词级对照的词类上分出专名、数词、副词、小品词；冠词、宾格标记、后缀没有词类。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lexiconClass } from './content-word.js';

const ot = (morph: string) => lexiconClass({ id: 'o010220010001', morph });

test('旧约词类：实词与专名、数词', () => {
  assert.deepEqual(ot('HVqw3ms'), { lang: 'hebrew', pos: 'verb' });
  assert.deepEqual(ot('HNcmpa'), { lang: 'hebrew', pos: 'noun' });
  assert.deepEqual(ot('HNpm'), { lang: 'hebrew', pos: 'proper' });
  assert.deepEqual(ot('HAamsc'), { lang: 'hebrew', pos: 'adjective' });
  assert.deepEqual(ot('HAcfsc'), { lang: 'hebrew', pos: 'numeral' });
  assert.deepEqual(ot('AVqp3ms'), { lang: 'aramaic', pos: 'verb' });
});

test('旧约词类：虚词；冠词、宾格标记、后缀不查词典', () => {
  assert.equal(ot('HR').pos, 'preposition');
  assert.equal(ot('HRd').pos, 'preposition');
  assert.equal(ot('HTc').pos, 'conjunction');
  assert.equal(ot('HTr').pos, 'relative');
  assert.equal(ot('HTn').pos, 'negation');
  assert.equal(ot('HTj').pos, 'interjection');
  assert.equal(ot('HTm').pos, 'pronoun');
  assert.equal(ot('HPp3ms').pos, 'pronoun');
  assert.equal(ot('HD').pos, 'adverb');
  assert.equal(ot('HTi').pos, 'particle');
  assert.equal(ot('HTd').pos, undefined);
  assert.equal(ot('HTo').pos, undefined);
  assert.equal(ot('HSp3ms').pos, undefined);
});

test('新约词类', () => {
  const nt = (morph: string) => lexiconClass({ id: 'n440150250011', morph }).pos;
  assert.equal(nt('V-AAI-3S'), 'verb');
  assert.equal(nt('PREP'), 'preposition');
  assert.equal(nt('PRT-N'), 'negation');
  assert.equal(nt('ADV'), 'adverb');
  assert.equal(nt('T-NSM'), undefined);
});
