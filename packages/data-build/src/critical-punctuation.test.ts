import assert from 'node:assert/strict';
import test from 'node:test';
import { applyCriticalPunctuation, markSpeechStarts, parseCriticalVerse } from './critical-punctuation.js';
import { loadCriticalText, mergeCriticalTexts } from './critical-text.js';
import type { TokenRow } from './stepbible.js';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const token = (bcv: number, ord: number, surface: string, after: string, lemma = 'x'): TokenRow => ({
  id: `n${bcv}${String(ord).padStart(3, '0')}`, ref: `Act.${ord}`, bcv, ord, surface, after, translit: '', lemma, strong: '', morph: '',
  glossEn: '', glossZh: null, sense: null, editions: null, textType: 'NKO', variantNote: null, significant: false, naBracket: false, qere: false, ketiv: null,
  maculaBcv: bcv, speechStart: false,
});

test('解析校勘本一节：只取词与词后标点，校勘符号、编号、双括号、参见记号跳过', () => {
  const words = parseCriticalVerse('Ἦσαν δὲ* ⸆ ἐν Ἀντιοχείᾳ διδάσκαλοι* ⸂ὅ τε⸃ Βαρναβᾶς ὁ °1[τοῦ] κυρίου·* ἀλλʼ ἰδοὺ; ⟦Πάντα⟧');
  assert.deepEqual(words.map((word) => [word.key, word.punct]), [
    ['ησαν', ''], ['δε', ''], ['εν', ''], ['αντιοχεια', ''], ['διδασκαλοι', ''], ['ο', ''], ['τε', ''], ['βαρναβασ', ''], ['ο', ''], ['του', ''],
    ['κυριου', '·'], ['αλλ', ''], ['ιδου', ';'], ['παντα', ''],
  ]);
});

test('标点改成校勘本的；词形里的问号挪到词后', () => {
  const tokens = [token(44013001, 1, 'διδάσκαλοι', ', '), token(44013001, 2, 'ὅ', ' '), token(44013001, 3, 'Ἰσραήλ;', ''), token(44013001, 4, 'κατ', '᾽ ')];
  const { changed, capitals } = applyCriticalPunctuation(tokens, new Map([[44013001, { text: 'διδάσκαλοι* ⸂ὅ Ἰσραήλ*; κατʼ', source: 'NA28' }]]), () => {});
  assert.equal(changed, 1);
  assert.deepEqual([...capitals].map((item) => item.surface), ['Ἰσραήλ']);
  assert.deepEqual(tokens.map((item) => [item.surface, item.after]), [['διδάσκαλοι', ' '], ['ὅ', ' '], ['Ἰσραήλ', '\u037e'], ['κατ', '᾽ ']]);
});

test('NA28：说话动词后的上点，下一个词是引语开头；上点前没有说话动词的不算', () => {
  const tokens = [
    token(44001006, 1, 'λέγοντες', '\u0387 ', 'λέγω'), token(44001006, 2, 'κύριε', ', '), token(44001006, 3, 'θεοῦ', '\u0387 '),
    token(44001006, 4, 'ἐπειδὴ', ' '), token(44001006, 5, 'λαλοῦντος', '· ', 'λαλέω'), token(44001006, 6, 'ὃς', ' '), token(44001007, 1, 'εἶπεν', ' ', 'ἔπω, ἐρῶ, εἶπον'), token(44001007, 2, 'αὐτοῖς', '\u0387 '), token(44001007, 3, 'οὐχ', ' '),
  ];
  assert.equal(markSpeechStarts(tokens), 2);
  assert.deepEqual(tokens.filter((item) => item.speechStart).map((item) => item.surface), ['κύριε', 'οὐχ']);
});

test('UBS5：说话动词后逗号接（校勘本里）大写的词、ὅτι 后大写的非专名是引语开头；专名、小写词不算', () => {
  // 主干词形照 TAGNT 是小写，大写与否看校勘本
  const tokens = [
    token(44008030, 1, 'εἶπεν', ', ', 'εἶπον'), token(44008030, 2, 'ἆρά', ' ', 'ἆρα'), token(44008030, 3, 'γινώσκεις', '; '),
    token(44008031, 1, 'εἶπεν', ', ', 'εἶπον'), token(44008031, 2, 'πῶς', ' ', 'πῶς'), token(44008031, 3, 'με', '; '),
    token(44008031, 4, 'παρεκάλεσέν', ' ', 'παρακαλέω'), token(44008031, 5, 'τε', ' '), token(44008031, 6, 'Φίλιππον', ' ', 'Φίλιππος'),
    token(43001020, 1, 'ὡμολόγησεν', ' ', 'ὁμολογέω'), token(43001020, 2, 'ὅτι', ' ', 'ὅτι'), token(43001020, 3, 'ἐγὼ', ' ', 'ἐγώ'),
    token(43001021, 1, 'λέγει', ' ', 'λέγω'), token(43001021, 2, 'ὅτι', ' ', 'ὅτι'), token(43001021, 3, 'Ἰησοῦς', ' ', 'Ἰησοῦς'),
    token(40011022, 1, 'λέγω', ' ', 'λέγω'), token(40011022, 2, 'ὑμῖν', ', '), { ...token(40011022, 3, 'Τύρῳ', ' ', 'Τύρος'), morph: 'N-DSF-L' },
    token(43021015, 1, 'λέγει', ' ', 'λέγω'), token(43021015, 2, 'Πέτρῳ', ', ', 'Πέτρος'), { ...token(43021015, 3, 'Σίμων', ' ', 'Σίμων'), morph: 'N-VSM-P' },
  ];
  const capitals = new Set([tokens[1], tokens[4], tokens[8], tokens[11], tokens[14], tokens[17], tokens[19], tokens[20]]);
  assert.equal(markSpeechStarts(tokens, () => 'UBS5', capitals), 4);
  assert.deepEqual(tokens.filter((item) => item.speechStart).map((item) => item.surface), ['ἆρά', 'πῶς', 'ἐγὼ', 'Σίμων']);
});

test('校勘本文件：新格式带来源，旧格式当作 NA28；合并时逐节取 UBS5 优先', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'critical-'));
  writeFileSync(path.join(dir, 'na28.json'), JSON.stringify({ 44008030: 'NA 30', 44008031: 'NA 31' }));
  writeFileSync(path.join(dir, 'ubs5.json'), JSON.stringify({ source: 'UBS5', verses: { 44008031: 'UBS 31' } }));
  const na28 = loadCriticalText(path.join(dir, 'na28.json'));
  const ubs5 = loadCriticalText(path.join(dir, 'ubs5.json'));
  assert.equal(na28.source, 'NA28');
  assert.equal(ubs5.source, 'UBS5');
  const merged = mergeCriticalTexts([na28, ubs5]);
  assert.deepEqual([...merged], [[44008031, { text: 'UBS 31', source: 'UBS5' }], [44008030, { text: 'NA 30', source: 'NA28' }]]);
});
