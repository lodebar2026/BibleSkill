import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Token } from './db.js';
import type { DiagramClause } from './diagram.js';
import { buildPoetryView } from './diagram-poetry.js';
import { emptyPoetry } from './poetry-schema.js';
import type { ClauseEntity, ClauseText } from './schemas.js';

// 创 4:23 后两行：כִּי אִישׁ הָרַגְתִּי לְפִצְעִי // וְיֶלֶד לְחַבֻּרָתִי（一个子句跨两行，B 行省略动词）
const ROWS: Array<[string, string, string]> = [
  ['o010040230121', 'כִּ֣י', ' '], ['o010040230131', 'אִ֤ישׁ', ' '], ['o010040230141', 'הָרַ֙גְתִּי֙', ' '], ['o010040230151', 'לְ', ''],
  ['o010040230152', 'פִצְעִ֔', ''], ['o010040230153', 'י', ' '], ['o010040230161', 'וְ', ''], ['o010040230162', 'יֶ֖לֶד', ' '],
  ['o010040230171', 'לְ', ''], ['o010040230172', 'חַבֻּרָתִֽ', ''], ['o010040230173', 'י', '׃ '],
];
const tokens = ROWS.map(([id, surface, after]) => ({ id, bcv: 1004023, surface, after })) as unknown as Token[];
const clause = { id: '1004023c', parentId: null, firstWordId: 'o010040230121', lastWordId: 'o010040230173' } as unknown as ClauseEntity;
const chip = (role: string, wordIds: string[], fronted?: true) => ({ role, wordIds, ...(fronted ? { fronted } : {}) });
const diagramClause = {
  id: '1004023c',
  chips: [
    chip('conj', ['o010040230121']), chip('o', ['o010040230131'], true), chip('v', ['o010040230141']),
    chip('adv', ['o010040230151', 'o010040230152', 'o010040230153']), chip('conj', ['o010040230161']),
    // 分析把「少年人」与「为了我的创伤」放在同一个成分块里
    chip('o', ['o010040230162', 'o010040230171', 'o010040230172', 'o010040230173']),
  ],
} as unknown as DiagramClause;
const text = {
  bcv: 1004023, sub: 'c', translationSpan: 1, paraTitle: null, renderings: [], alternatives: [], sources: [], version: 1,
  formatted: JSON.stringify([{ text: '因为我因自己受的伤杀了人，\n也为自己受的创伤杀了少年人！' }]),
} as unknown as ClauseText;

test('诗行视图：成分块按行切开、按对应再切；中文按换行分给各行；B 行省略的谓语留占位', () => {
  const poetry = {
    ...emptyPoetry(),
    spans: [{ first: 'o010040230121', last: 'o010040230173' }],
    breaks: ['o010040230153'],
    strophes: [{
      members: ['1004023.1', '1004023.2'],
      links: [
        { a: 'o010040230131', b: 'o010040230162', kind: 'synonym' as const },
        { a: 'o010040230151-o010040230153', b: 'o010040230171-o010040230173', kind: 'synonym' as const },
      ],
    }],
  };
  const view = buildPoetryView({ poetry, tokens, clauses: [clause], texts: [text], diagramClauses: [diagramClause] })!;
  assert.deepEqual(view.colons.map((colon) => colon.id), ['1004023.1', '1004023.2']);
  assert.deepEqual(view.colons.map((colon) => colon.zh.map((part) => part.text).join('')), ['因为我因自己受的伤杀了人，', '也为自己受的创伤杀了少年人！']);
  const second = view.colons[1].chips;
  assert.deepEqual(second.map((item) => [item.role, item.wordIds.length, item.label]), [['conj', 1, null], ['o', 1, 'a′'], ['o', 3, 'c′']]);
  assert.deepEqual(view.strophes[0].gaps, [[], ['b']]);
  assert.equal(view.colons[1].strophe, 0);
  assert.equal(view.colons[1].member, 1);
  // 同序的联，前置照标
  assert.equal(view.colons[0].chips.find((item) => item.label === 'a')?.fronted, true);
});

test('诗行视图：没有诗行、联与引用时不给', () => {
  assert.equal(buildPoetryView({ poetry: emptyPoetry(), tokens, clauses: [clause], texts: [text], diagramClauses: [diagramClause] }), undefined);
});

test('诗行视图：引子的成分块标 intro，不标字母，也不算后一行省略的成分', () => {
  const poetry = {
    ...emptyPoetry(),
    spans: [{ first: 'o010040230121', last: 'o010040230173' }],
    breaks: ['o010040230153'],
    strophes: [{
      members: ['1004023.1', '1004023.2'],
      intro: 'o010040230121-o010040230141',
      links: [{ a: 'o010040230151-o010040230153', b: 'o010040230171-o010040230173', kind: 'synonym' as const }],
    }],
  };
  const view = buildPoetryView({ poetry, tokens, clauses: [clause], texts: [text], diagramClauses: [diagramClause] })!;
  assert.deepEqual(view.colons[0].chips.map((item) => [item.role, item.intro ?? false, item.label]), [['conj', true, null], ['o', true, null], ['v', true, null], ['adv', false, 'a']]);
  assert.deepEqual(view.strophes[0].gaps, [[], []]);
});
