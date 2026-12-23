import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ClauseEntity, ClauseText, PoetryContent, Token } from '@bs/core';
import { checkPoetryContent, itemVerses, mergePoetry, parsePoetry, poetryReview, parallelPairs, poetryTextIssues, splitSpansByChapter, stalePoetry, type PoetryCtx } from './poetry-check.js';

// 诗 1:2 的样子：8 个词，前 4 个一行、后 4 个一行；第 5 个词是带前缀的两个语素
const BCV = 19001002;
function token(word: number, morpheme = 1, after = ' '): Token {
  return {
    id: `o19001002${String(word).padStart(3, '0')}${morpheme}`, ref: '', bcv: BCV, ord: word, surface: `w${word}.${morpheme}`, after,
    translit: '', lemma: '', strong: 'H1234', morph: 'HNcmsa', glossEn: '', glossZh: null, sense: null, editions: null, textType: 'L',
    variantNote: null, significant: false, naBracket: false, qere: false, ketiv: null, speechStart: false,
  };
}
const tokens = [token(1), token(2), token(3), token(4), token(5, 1, ''), token(5, 2), token(6), token(7), token(8, 1, '׃ ')];
const id = (word: number, morpheme = 1) => `o19001002${String(word).padStart(3, '0')}${morpheme}`;

function clause(sub: string, first: string, last: string): ClauseEntity {
  return {
    id: `${BCV}${sub}`, type: 'qatal', parentId: null, modifies: null, firstWordId: first, lastWordId: last, verbRange: null, verbPerson: null,
    verbStem: null, subjectRange: null, br: null, alone: false, status: 'accepted', alternatives: [], seedDiff: null, sources: [], note: '', version: 0,
  };
}
const clauses = [clause('a', id(1), id(4)), clause('b', id(5), id(8))];
const ctx: PoetryCtx = { verses: new Map([[BCV, tokens]]), clauses };

const poem = (extra: Partial<PoetryContent> = {}): PoetryContent => parsePoetry({
  spans: [{ first: id(1), last: id(8) }],
  breaks: [id(4)],
  strophes: [{ members: [`${BCV}.1`, `${BCV}.2`], links: [{ a: id(2), b: id(6), kind: 'synonym' }, { a: id(3), b: id(7), kind: 'repetition' }] }],
  ...extra,
});

test('合格的诗：范围、断点、联与对应', () => {
  assert.deepEqual(checkPoetryContent(poem(), ctx).errors, []);
});

test('断点不能落在语素中间、不能在诗的范围外；对应要在前后两行', () => {
  const errors = checkPoetryContent(poem({
    breaks: [id(5, 1)],
    strophes: [{ members: [`${BCV}.1`, `${BCV}.2`], links: [{ a: id(6), b: id(2), kind: 'synonym' }] }],
  }), ctx).errors;
  assert.ok(errors.some((message) => /语素或 maqqef/.test(message)), errors.join('\n'));
  assert.ok(errors.some((message) => /a 要在前一行/.test(message)), errors.join('\n'));
  const outside = checkPoetryContent(poem({ spans: [{ first: id(5, 1), last: id(8) }], breaks: [id(2)], strophes: [] }), ctx).errors;
  assert.ok(outside.some((message) => /不在诗的范围/.test(message)), outside.join('\n'));
});

test('成员要存在；交错标签前后对称', () => {
  const errors = checkPoetryContent(poem({
    strophes: [{ members: [`${BCV}.1`, `${BCV}.3`], links: [] }],
    chiasms: [{ elements: [{ label: 'A', range: id(1) }, { label: 'B', range: id(2) }, { label: 'A', range: id(8) }] }],
  }), ctx).errors;
  assert.ok(errors.some((message) => /19001002\.3 不是现有的诗行/.test(message)));
  assert.ok(errors.some((message) => /前后对称/.test(message)));
  assert.deepEqual(checkPoetryContent(poem({ chiasms: [{ elements: [{ label: 'A', range: id(1) }, { label: 'B', range: id(2) }, { label: "A'", range: id(8) }] }] }), ctx).errors, []);
});

test('合并：本次范围内的整体替换，范围外的诗范围保留两头', () => {
  const existing = poem({ spans: [{ first: 'o190010010011', last: 'o190010030091' }], breaks: [id(4), 'o190010010031'] });
  const merged = mergePoetry(existing, parsePoetry({ spans: [{ first: id(1), last: id(8) }], breaks: [id(3)] }), new Set([BCV]));
  assert.deepEqual(merged.spans, [
    { first: 'o190010010011', last: 'o190010020000' },
    { first: id(1), last: id(8) },
    { first: 'o190010029999', last: 'o190010030091' },
  ]);
  assert.deepEqual(merged.breaks, ['o190010010031', id(3)]);
  assert.deepEqual(merged.strophes, []);
});

test('译文：一个子句一行；合并时用 \\n 分行；合并同一个联的两行违反判据 C', () => {
  const content = poem();
  assert.deepEqual(poetryTextIssues([{ bcv: BCV, sub: 'a', span: 1, text: '甲' }, { bcv: BCV, sub: 'b', span: 1, text: '乙' }], clauses, tokens, content), []);
  const merged = poetryTextIssues([{ bcv: BCV, sub: 'a', span: 2, text: '甲乙' }, { bcv: BCV, sub: 'b', span: 0, text: '' }], clauses, tokens, content);
  assert.deepEqual(merged.map((issue) => issue.kind), ['lines', 'merge']);
  assert.deepEqual(parallelPairs(clauses, tokens, content), ['a|b']);
  assert.deepEqual(parallelPairs(clauses, tokens, poem({ strophes: [] })), []);
  // 一个子句跨两行
  const long = [clause('a', id(1), id(8))];
  const issues = poetryTextIssues([{ bcv: BCV, sub: 'a', span: 1, text: '甲乙' }], long, tokens, poem({ strophes: [] }));
  assert.match(issues[0].message, /在 o190010020041 w4\.1 后换行.*分成 2 行/);
  assert.deepEqual(poetryTextIssues([{ bcv: BCV, sub: 'a', span: 1, text: '甲\n乙' }], long, tokens, poem({ strophes: [] })), []);
});

test('审校：诗行数对不上要改译，词对译法只作提示，失效的结构报出', () => {
  const text = (sub: string, value: string, renderings: ClauseText['renderings']): ClauseText => ({
    bcv: BCV, sub, translationSpan: 1, formatted: JSON.stringify([{ text: value }]), paraTitle: null, renderings, alternatives: [], sources: [], version: 0,
  });
  const texts = [
    text('a', '甲乙\n丙', [{ tokens: id(2), zh: '律法' }, { tokens: id(3), zh: '思想' }]),
    text('b', '丁戊', [{ tokens: id(6), zh: '律法' }, { tokens: id(7), zh: '默想' }]),
  ];
  const review = poetryReview(poem(), texts, ctx, 2);
  assert.equal(review.issues.length, 1);
  assert.equal(review.hints.length, 2);
  assert.deepEqual(stalePoetry(poem(), { ...ctx, clauses: [] }), []);
  assert.equal(stalePoetry(poem({ strophes: [{ members: [`${BCV}a`, `${BCV}b`], links: [] }] }), { ...ctx, clauses: [] }).length, 1);
});

test('引子：从首行第一个词起、不出首行、不占整行、不又标对应', () => {
  const strophe = { members: [`${BCV}.1`, `${BCV}.2`], links: [{ a: id(3), b: id(7), kind: 'synonym' as const }] };
  const errorsOf = (intro: string) => checkPoetryContent(poem({ strophes: [{ ...strophe, intro }] }), ctx).errors.join('\n');
  assert.equal(errorsOf(`${id(1)}-${id(2)}`), '');
  assert.match(errorsOf(id(2)), /第一个词起/);
  assert.match(errorsOf(`${id(1)}-${id(6)}`), /不出首行/);
  assert.match(errorsOf(`${id(1)}-${id(4)}`), /单独成一行/);
  assert.match(errorsOf(`${id(1)}-${id(3)}`), /不能又标对应/);
});

test('诗的范围跨章时按章切开，同章的不动', () => {
  const word = (key: string) => ({ ...token(1), id: `o${key}` });
  const verses = new Map([[21009017, [word('210090170011'), word('210090170021')]], [21009018, [word('210090180011')]], [21010001, [word('210100010011')]], [21010002, [word('210100020011')]]]);
  assert.deepEqual(splitSpansByChapter([{ first: 'o210090170021', last: 'o210100010011' }], verses), [
    { first: 'o210090170021', last: 'o210090180011' }, { first: 'o210100010011', last: 'o210100010011' },
  ]);
  const same = [{ first: 'o210100010011', last: 'o210100020011' }];
  assert.deepEqual(splitSpansByChapter(same, verses), same);
});

test('一项结构涉及的节：书卷号 1–9 的节号只有 7 位，也认得出', () => {
  // 撒上 2 章的联与诗节，没有写对应（links）时只有诗行 id
  assert.deepEqual(itemVerses({ members: ['9002001.3', '9002001.4'], links: [] }), [9002001, 9002001]);
  assert.deepEqual(itemVerses({ first: '9002004.1', last: '9002008.6', title: '耶和华翻转人的境况' }), [9002004, 9002008]);
  assert.deepEqual(itemVerses({ members: ['1049003a', '19001002.1'] }), [1049003, 19001002]);
  assert.deepEqual(itemVerses('o090020010062'), [9002001]);
});
