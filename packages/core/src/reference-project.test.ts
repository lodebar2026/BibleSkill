import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseReferenceChapter, referenceIdMapper } from './reference-project.js';

test('旧约按 Macula 映射，映射表里没有且两套节号相同的用同一 id；新约按节内序号', () => {
  const macula = new Map([['o160030380011', 'o160040060011']]);
  const map = referenceIdMapper({
    tokenOfMacula: (id) => macula.get(id),
    tokenAtOrd: (bcv, ord) => (bcv === 44001014 && ord === 7 ? 'n44001014011' : undefined),
    bcvOfMaculaVerse: (prefix) => (prefix === 'o16007011' ? 16007011 : null),
    hasToken: (id) => id === 'o160070110021',
  });
  assert.equal(map('o160030380011'), 'o160040060011');
  assert.equal(map('o160070110021'), 'o160070110021');
  assert.equal(map('o160070110099'), undefined);
  assert.equal(map('n44001014008'), 'n44001014011');
});

test('子句、译文按映射后的英文节号归节；「同30b」记下续接对象；映射不上的列出', () => {
  const map = (id: string) => ({ o160030380011: 'o160040060011', o160030380021: 'o160040060021' } as Record<string, string>)[id];
  const data = parseReferenceChapter({
    entities: [
      { id: '16003038a', type: 'Way0', parentId: null, firstWordId: 'o160030380011', lastWordId: 'o160030380021', modifies: null },
      { id: '16003038b', type: '同30b', parentId: null, firstWordId: 'o160030380021', lastWordId: 'o160030380021' },
      { id: '16003038c', type: 'Way0', parentId: null, firstWordId: 'o160030389991', lastWordId: 'o160030389991' },
    ],
    texts: [{ bcv: 16003038, sub: 'a', translationSpan: 1, formatted: JSON.stringify([{ text: '我们' }, { text: '就', styleName: 'added' }]) }],
    alignments: [{ bcv: 16003038, translationWords: [{ text: '我们', wordIds: ['o160030380011'], semantic: 'lemma' }] }],
  }, map);
  assert.equal(data.clauses.length, 2);
  assert.equal(data.clauses[0].bcv, 16004006);
  assert.equal(data.clauses[1].continues, '16003030b');
  assert.deepEqual(data.texts, [{ clauseId: '16003038a', bcv: 16004006, span: 1, text: '我们[就]' }]);
  assert.equal(data.words[0].bcv, 16004006);
  assert.deepEqual(data.unmapped, ['o160030389991']);
});
