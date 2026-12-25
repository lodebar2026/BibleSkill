import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DiagramData } from './diagram.js';
import { noteHash, sensitiveNote, toPublicDiagram, untranslatedVerses } from './public-diagram.js';

const SECRET = 'SECRET';
/** 每一层都塞进不该公开的字段与没见过的新字段；投影后整份 JSON 里不能有 SECRET。 */
function sample(): DiagramData {
  const word = {
    id: 'n44007018001', bcv: 44007018, text: 'ἄχρι', after: ' ', lemma: 'ἄχρι', translit: 'achri', strong: 'G0891', morph: 'PREP', morphExp: '介词',
    morphOriginal: 'ADV', morphNote: SECRET, glossEn: 'until', glossZh: '直到', sense: SECRET, rendering: '直到', renderingNote: '介词作连词',
    gcase: null, tense: null, mood: null, voice: null, stem: null, future: SECRET,
  };
  return {
    title: '使徒行传 7:18', isOT: false, narrative: true, future: SECRET, words: { [word.id]: word },
    verses: [{
      bcv: 44007018, verse: 18, wordIds: [word.id], future: SECRET,
      translation: [{ text: '直到', w: word.id, row: SECRET, at: 0, wordNote: 'BDAG 解作「直到」', wordSource: 'ἄχρι' }, { text: '注', marker: true, note: '和合本作另一读法' }, { text: '那时', note: '补时间' }],
      paragraphs: [{ title: SECRET, wordId: word.id, at: 0, future: SECRET }],
      lines: [{ wordId: word.id, kind: 'line', level: 1, at: 2, future: SECRET }],
    }],
    clauses: [{
      id: '44007018a', parentId: null, label: '主句', link: null, gist: [{ text: '直到', row: SECRET }], status: 'needs-review',
      review: { seedDiff: SECRET, reasons: [SECRET] }, compare: [SECRET], type: '', ntForm: null, gapFrom: null,
      chips: [{ role: null, wordIds: [word.id], slots: [{ id: 's', at: 0, clauseIds: [], future: SECRET }], future: SECRET }],
      fromWordId: word.id, targetWordId: null, targetWordIds: [], targetSlot: null, wholeClause: false, above: false, wireLabel: null,
      logic: { relation: 'cause', label: '原因', targetIds: [], targetText: '17', note: '请用户决定', line: true, future: SECRET }, mainline: null, cognate: [],
      records: [{ tag: '译注', text: SECRET }], paragraph: { title: SECRET }, future: SECRET,
    }],
    lexicon: { G0891: [{ source: SECRET, lemma: '', gloss: '', definition: '' }] },
    poetry: {
      colons: [{ id: '44007018.1', bcv: 44007018, index: 1, wordIds: [word.id], chips: [{ role: null, wordIds: [], clauseId: null, label: null, chain: null, future: SECRET }],
        zh: [{ text: '直到', row: SECRET }], subs: [{ clauseId: 'x', text: 'y', future: SECRET }], logic: [], strophe: null, member: 0, future: SECRET }],
      strophes: [{ members: [], unit: 'colon', summary: '', orders: [], runs: [{ from: 0, to: 1, columns: ['a'], future: SECRET }], gaps: [], gapLabels: [], kind: null, pattern: null,
        chains: [{ index: 0, letter: 'a', kinds: [], ballast: false, antonym: false, future: SECRET }], marks: [], note: 'HALOT 如此', future: SECRET }],
      stanzas: [], devices: [], chiasms: [], future: SECRET,
      quotes: [{ clauseIds: [], ot: '珥 2:28', kind: 'quote', note: null, translation: ['引文译文'] }], acrostic: {},
    },
  } as unknown as DiagramData;
}

test('投影：禁用字段与没列明的新字段都不带出，敏感译注不输出并列入报告', () => {
  const { data, withheld } = toPublicDiagram(sample(), { titles: new Map([['n44007018001', '大纲标题']]) });
  const text = JSON.stringify(data);
  assert.doesNotMatch(text, /SECRET|BDAG|和合本|请用户|HALOT|引文译文/);
  assert.deepEqual(withheld.map((item) => item.reason).sort(), ['内部用语', '词典', '词典', '译本'].sort());
  assert.equal(data.verses[0].paragraphs[0].title, '大纲标题');
  assert.equal(data.clauses[0].paragraph?.title, '大纲标题');
  assert.equal(data.clauses[0].status, 'needs-review');
  assert.deepEqual(data.lexicon, {});
  // 段数不变，引诗与段首的下标仍指对
  assert.equal(data.verses[0].translation.length, 3);
  assert.deepEqual(data.verses[0].translation[1], { text: '' });
  assert.equal(data.verses[0].translation[2].note, '补时间');
  assert.equal(data.words.n44007018001.renderingNote, '介词作连词');
});

test('投影：批准过的译注照原文输出；所引的章已公开时才带旧约译文；没有大纲标题的段首不给标题', () => {
  const { data, withheld } = toPublicDiagram(sample(), { titles: new Map(), approvedNotes: new Set([noteHash('BDAG 解作「直到」')]), quoteAllowed: (ot) => ot === '珥 2:28' });
  assert.equal(data.verses[0].translation[0].wordNote, 'BDAG 解作「直到」');
  assert.equal(withheld.length, 3);
  assert.deepEqual(data.poetry?.quotes[0].translation, ['引文译文']);
  assert.equal(data.verses[0].paragraphs[0].title, null);
});

test('敏感译注的判断；没译的节（合译并进前一节的不算）', () => {
  assert.equal(sensitiveNote('ἐν 作时间状语'), null);
  assert.equal(sensitiveNote('照 NA28 与 ESV'), '译本、校勘本');
  assert.equal(sensitiveNote('词典另列一义'), '词典');
  for (const text of ['与既有译法相同', '沿用原译', '按审校意见改译', '按平衡档位保留意象']) assert.equal(sensitiveNote(text), '内部用语');
  assert.equal(sensitiveNote('七十士译本作“奴仆”'), null);
  const verse = (n: number, text: string, through?: number) => ({ bcv: 44015000 + n, verse: n, wordIds: [], translation: text ? [{ text }] : [], paragraphs: [], ...(through ? { through: 44015000 + through } : {}) });
  assert.deepEqual(untranslatedVerses({ verses: [verse(17, '合译', 18), verse(18, ''), verse(19, '')] }), [19]);
});

test('短注公开时照样显示；提到不公开资料的扣下，部件仍占位', () => {
  const data = sample();
  data.verses[0].translation = [{ text: '王' }, { text: '', brief: '指法老' }, { text: '', brief: 'HALOT 如此' }];
  assert.deepEqual(toPublicDiagram(data, { titles: new Map() }).data.verses[0].translation, [{ text: '王' }, { text: '', brief: '指法老' }, { text: '' }]);
});
