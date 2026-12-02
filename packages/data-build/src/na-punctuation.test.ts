import assert from 'node:assert/strict';
import test from 'node:test';
import { applyNaPunctuation, markSpeechStarts, parseNaVerse } from './na-punctuation.js';
import type { TokenRow } from './stepbible.js';

const token = (bcv: number, ord: number, surface: string, after: string, lemma = 'x'): TokenRow => ({
  id: `n${bcv}${String(ord).padStart(3, '0')}`, ref: `Act.${ord}`, bcv, ord, surface, after, translit: '', lemma, strong: '', morph: '',
  glossEn: '', glossZh: null, sense: null, editions: null, textType: 'NKO', variantNote: null, significant: false, naBracket: false, qere: false, ketiv: null,
  maculaBcv: bcv, rowEditions: null, speechStart: false, naSigns: null, altPunct: null,
} as TokenRow);

test('解析 NA28 一节：标点、前后的校勘符号、单独的符号、编号', () => {
  const words = parseNaVerse('Ἦσαν δὲ* ⸆ ἐν Ἀντιοχείᾳ διδάσκαλοι* ⸂ὅ τε⸃ Βαρναβᾶς ὁ °1[τοῦ] κυρίου·* ἀλλʼ ἰδοὺ;');
  assert.deepEqual(words.map((word) => [word.key, word.punct, word.before, word.after]), [
    ['ησαν', '', '', ''], ['δε', '', '', ''], ['εν', '', '⸆', ''], ['αντιοχεια', '', '', ''], ['διδασκαλοι', '', '', ''],
    ['ο', '', '⸂', ''], ['τε', '', '', '⸃'], ['βαρναβασ', '', '', ''], ['ο', '', '', ''], ['του', '', '°1[', ']'],
    ['κυριου', '·', '', ''], ['αλλ', '', '', ''], ['ιδου', ';', '', ''],
  ]);
});

test('标点改成 NA28 的，原来的记在 altPunct；词形里的问号挪到词后；校勘符号记下', () => {
  const tokens = [
    token(44013001, 1, 'διδάσκαλοι', ', '), token(44013001, 2, 'ὅ', ' '), token(44013001, 3, 'τε', ' '),
    token(44013001, 4, 'Ἰσραήλ;', ''), token(44013001, 5, 'κατ', '᾽ '),
  ];
  const changed = applyNaPunctuation(tokens, new Map([[44013001, 'διδάσκαλοι* ⸂ὅ τε⸃ Ἰσραήλ*; κατʼ']]), () => {});
  assert.equal(changed, 1);
  assert.deepEqual(tokens.map((item) => [item.surface, item.after, item.altPunct, item.naSigns]), [
    ['διδάσκαλοι', ' ', ',', null], ['ὅ', ' ', null, '⸂…'], ['τε', ' ', null, '…⸃'], ['Ἰσραήλ', ';', null, null], ['κατ', '᾽ ', null, null],
  ]);
});

test('说话动词后的上点：下一个词是引语开头；上点前没有说话动词的不算', () => {
  const tokens = [
    token(44001006, 1, 'λέγοντες', '· ', 'λέγω'), token(44001006, 2, 'κύριε', ', '), token(44001006, 3, 'θεοῦ', '· '),
    token(44001006, 4, 'ἐπειδὴ', ' '), token(44001006, 5, 'λαλοῦντος', '\u0387 ', 'λαλέω'), token(44001006, 6, 'ὃς', ' '), token(44001007, 1, 'εἶπεν', ' ', 'ἔπω, ἐρῶ, εἶπον'), token(44001007, 2, 'αὐτοῖς', '· '), token(44001007, 3, 'οὐχ', ' '),
  ];
  assert.equal(markSpeechStarts(tokens), 2);
  assert.deepEqual(tokens.filter((item) => item.speechStart).map((item) => item.surface), ['κύριε', 'οὐχ']);
});
