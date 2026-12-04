import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Token } from '@bs/core';
import { buildLexicalReport, type LexicalUse } from './lexical-stats.js';

const token = (id: string, strong: string, lemma: string, morph: string, sense: string | null = null) =>
  ({ id, strong, lemma, morph, sense, glossEn: lemma, bcv: 44007034 } as unknown as Token);

const use = (t: Token, lexical: string | null, grammar: LexicalUse['grammar'] = [], extra: Partial<LexicalUse> = {}): LexicalUse =>
  ({ token: t, lexical, grammar, inferred: false, phrase: false, rowKey: '44007034b', ...extra });

test('词义统计：「他们」「他」算同一译法，语法字按来源另计；实词、虚词分开', () => {
  const autos = token('n1', 'G0846', 'αὐτός', 'P-GPM');
  const kai = token('n2', 'G2532', 'καί', 'CONJ');
  const akouo = token('n3', 'G0191', 'ἀκούω', 'V-AAI-1S');
  const horao = token('n4', 'G3708', 'ὁράω', 'V-2AAI-1S');
  const report = buildLexicalReport([
    use(autos, '他', [{ kind: '复数', zh: '们' }, { kind: '属格', zh: '的' }]),
    use(autos, '他'),
    use(kai, '也', [], { inferred: true }),
    use(kai, '和', [], { inferred: true }),
    use(akouo, '听见', [{ kind: '完成体', zh: '了' }]),
    use(akouo, '听'),
    use(horao, '看见'),
    use(akouo, '看见'),
    use(kai, null),
    use(akouo, '听见', [], { phrase: true }),
  ]);
  // 代词归虚词：两次都是「他」，不算一词多译
  assert.deepEqual(report.function.oneToMany.map((item) => [item.lemma, item.renderings.map((r) => [r.zh, r.count, r.inferred])]),
    [['καί', [['也', 1, 1], ['和', 1, 1]]]]);
  // 实词：ἀκούω 有「听见」「听」「看见」三种（合译的不算）；「看见」由两个词共用
  assert.deepEqual(report.content.oneToMany.map((item) => [item.lemma, item.total, item.renderings.map((r) => r.zh)]), [['ἀκούω', 3, ['听见', '听', '看见']]]);
  assert.deepEqual(report.content.manyToOne.map((item) => [item.zh, item.words.map((w) => w.lemma)]), [['看见', ['ἀκούω', 'ὁράω']]]);
  assert.deepEqual(report.grammar.map((item) => [item.kind, item.zh]), [['复数', [{ zh: '们', count: 1 }]], ['属格', [{ zh: '的', count: 1 }]], ['完成体', [{ zh: '了', count: 1 }]]]);
  assert.deepEqual(report.counts, { words: 10, aligned: 9, inferred: 2, phrase: 1, unaligned: 1 });
});
