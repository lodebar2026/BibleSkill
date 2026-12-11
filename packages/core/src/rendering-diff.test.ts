import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diffRenderings, trivialRenderingDiff } from './rendering-diff.js';

test('相同、互相包含、只差虚字的不算用词不同', () => {
  assert.ok(trivialRenderingDiff('王', '君王'));
  assert.ok(trivialRenderingDiff('听见了', '听见'));
  assert.ok(trivialRenderingDiff('他们的', '他们'));
  assert.ok(trivialRenderingDiff('[人]', '人'));
  assert.ok(!trivialRenderingDiff('敬畏', '惧怕'));
});

test('只比参照里表达词义的词：连词、语法成分、补词不比，没对齐的不报', () => {
  const ours = [{ bcv: 1, sub: 'a', renderings: [
    { tokens: 'o010010010011', zh: '敬畏' },
    { tokens: 'o010010010021', zh: '而且' },
    { tokens: 'o010010010031-o010010010041', zh: '圣殿' },
    { tokens: 'o010010010051', zh: '城' },
  ] }];
  const words = [
    { bcv: 1, text: '惧怕', tokenIds: ['o010010010011'], semantic: 'lemma' },
    { bcv: 1, text: '并且', tokenIds: ['o010010010021'], pos: 'conj', semantic: 'lemma' },
    { bcv: 1, text: '了', tokenIds: ['o010010010011'], semantic: 'grammar_tense_aspect' },
    { bcv: 1, text: '殿', tokenIds: ['o010010010041'], semantic: 'lemma' },
  ];
  assert.deepEqual(diffRenderings(ours, words), [
    { bcv: 1, clauseId: '1a', tokens: 'o010010010011', ours: '敬畏', theirs: '惧怕' },
  ]);
});
