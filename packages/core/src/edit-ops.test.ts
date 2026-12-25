import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ClauseEntity, ClauseText } from './schemas.js';
import {
  changedClauseVerses,
  finalizeClauses,
  mergeTranslationWithNext,
  mergeWithNext,
  setParent,
  setRange,
  setFields,
  setLogic,
  setRendering,
  splitClause,
  splitTranslation,
  textRowOfWord,
  toggleBr,
  updateRendering,
} from './edit-ops.js';

const V1 = 1001001;
const V2 = 1001002;
const w = (verse: number, word: number) => `o01001${String(verse).padStart(3, '0')}${String(word).padStart(3, '0')}1`;
const words = [1, 2, 3, 4, 5, 6].map((n) => ({ id: w(1, n) })).concat([1, 2].map((n) => ({ id: w(2, n) })));

function clause(bcv: number, sub: string, first: string, last: string, extra: Partial<ClauseEntity> = {}): ClauseEntity {
  return {
    id: `${bcv}${sub}`, type: 'WayX', parentId: null, modifies: null, firstWordId: first, lastWordId: last,
    verbRange: null, verbPerson: null, verbStem: null, subjectRange: null, br: null, alone: false,
    status: 'accepted', alternatives: [], seedDiff: null, sources: ['ai'], note: '', version: 3, ...extra,
  };
}

// 1:1a = w1-w3（谓词 w1，主语 w2），1:1b = w4-w6（挂在 1a 的 w3 上），1:2a 挂在 1:1b
const chapter = [
  clause(V1, 'a', w(1, 1), w(1, 3), { verbRange: w(1, 1), verbPerson: '3ms', subjectRange: w(1, 2) }),
  clause(V1, 'b', w(1, 4), w(1, 6), { type: 'NmCl', parentId: `${V1}a`, modifies: w(1, 3), br: w(1, 5) }),
  clause(V2, 'a', w(2, 1), w(2, 2), { parentId: `${V1}b`, modifies: w(1, 6) }),
];

test('拆分：范围字段按落点分配，后续子句改名，全章 parentId 跟着改', () => {
  const after = splitClause(chapter, w(1, 3), words);
  assert.deepEqual(after.map((c) => [c.id, c.firstWordId, c.lastWordId]), [
    [`${V1}a`, w(1, 1), w(1, 2)],
    [`${V1}b`, w(1, 3), w(1, 3)],
    [`${V1}c`, w(1, 4), w(1, 6)],
    [`${V2}a`, w(2, 1), w(2, 2)],
  ]);
  assert.equal(after[0].verbRange, w(1, 1));
  assert.equal(after[0].type, 'WayX');
  assert.equal(after[1].type, 'nominal');
  assert.equal(after[1].verbRange, null);
  // 原来挂在 1a 的 w3 上的子句，w3 切到了新句，改挂新句
  assert.equal(after[2].parentId, `${V1}b`);
  assert.equal(after[3].parentId, `${V1}c`);
  assert.throws(() => splitClause(chapter, w(1, 4), words), /首词前不能拆/);
});

test('拆分出谓词的一段沿用句型，另一段变名词句', () => {
  const after = splitClause([clause(V1, 'a', w(1, 1), w(1, 6), { verbRange: w(1, 5), subjectRange: `${w(1, 2)}-${w(1, 4)}`, br: `${w(1, 2)},${w(1, 5)}` })], w(1, 4), words);
  assert.equal(after[0].type, 'nominal');
  assert.equal(after[0].subjectRange, `${w(1, 2)}-${w(1, 3)}`);
  assert.equal(after[0].br, w(1, 2));
  assert.equal(after[1].type, 'WayX');
  assert.equal(after[1].verbRange, w(1, 5));
  assert.equal(after[1].br, w(1, 5));
});

test('合并：后句的子句改挂合并句，后面的子句改名', () => {
  const after = mergeWithNext(chapter, `${V1}a`);
  assert.equal(after.length, 2);
  assert.deepEqual([after[0].id, after[0].lastWordId, after[0].br], [`${V1}a`, w(1, 6), w(1, 5)]);
  assert.equal(after[1].parentId, `${V1}a`);
  assert.throws(() => mergeWithNext(chapter, `${V1}b`), /没有下一句/);
});

test('挂接、换行、主语谓词范围', () => {
  assert.equal(setParent(chapter, `${V1}b`, null, w(1, 3))[1].modifies, null);
  assert.throws(() => setParent(chapter, `${V1}a`, `${V1}a`, null), /自己/);
  assert.equal(toggleBr(chapter, w(1, 5))[1].br, null);
  assert.equal(toggleBr(chapter, w(1, 4))[1].br, `${w(1, 4)},${w(1, 5)}`);
  assert.equal(setRange(chapter, `${V1}a`, 'subjectRange', w(1, 3), w(1, 2))[0].subjectRange, `${w(1, 2)}-${w(1, 3)}`);
  assert.equal(setRange(chapter, `${V1}a`, 'verbRange', null)[0].verbRange, null);
});

test('变化的节与 human 标记', () => {
  const after = setParent(chapter, `${V2}a`, null, null);
  const { entities, verses } = finalizeClauses(chapter, after);
  assert.deepEqual(verses, [V2]);
  assert.deepEqual(entities[2].sources, ['ai', 'human']);
  assert.deepEqual(entities[0].sources, ['ai']);
  // 撤销回原样：只差 sources / version 不算变化
  assert.deepEqual(changedClauseVerses(entities, chapter), [V2]);
  assert.deepEqual(changedClauseVerses(chapter.map((c) => ({ ...c, version: 9, sources: [] })), chapter), []);
});

function text(sub: string, value: string, extra: Partial<ClauseText> = {}): ClauseText {
  return {
    bcv: V1, sub, translationSpan: 1, formatted: JSON.stringify([{ text: value }]), paraTitle: null,
    renderings: [], alternatives: [], sources: ['ai'], version: 1, ...extra,
  };
}

test('译文合并与拆开', () => {
  const texts = [
    text('a', '起初神创造', { renderings: [{ tokens: w(1, 1), zh: '创造', at: 3 }] }),
    text('b', '天地', { renderings: [{ tokens: w(1, 5), zh: '天', at: 0 }], formatted: JSON.stringify([{ text: '天地', note: '理由' }]) }),
  ];
  const merged = mergeTranslationWithNext(texts, `${V1}a`);
  assert.equal(merged[0].translationSpan, 2);
  assert.equal(merged[0].formatted, JSON.stringify([{ text: '起初神创造天地', note: '理由' }]));
  // 后一行的位置挪到合并后的译文里
  assert.deepEqual(merged[0].renderings.map((rendering) => rendering.at), [3, 5]);
  assert.deepEqual([merged[1].translationSpan, merged[1].formatted, merged[1].renderings], [0, '[]', []]);
  assert.throws(() => mergeTranslationWithNext(merged, `${V1}a`), /没有下一行/);

  const split = splitTranslation(merged, chapter, `${V1}a`, '起初神创造', '天地');
  assert.equal(split[0].translationSpan, 1);
  assert.deepEqual(split[0].renderings, [{ tokens: w(1, 1), zh: '创造' }]);
  assert.equal(split[1].translationSpan, 1);
  assert.equal(split[1].formatted, JSON.stringify([{ text: '天地' }]));
  assert.deepEqual(split[1].renderings, [{ tokens: w(1, 5), zh: '天' }]);
  assert.throws(() => splitTranslation(texts, chapter, `${V1}a`, '', ''), /没有可拆/);
});

test('译文合并与拆开：补词段与补词说明保留', () => {
  const texts = [
    text('a', '', { formatted: JSON.stringify([{ text: '他', styleName: 'added', note: '补主语' }, { text: '说', note: '甲' }]) }),
    text('b', '', { formatted: JSON.stringify([{ text: '要有' }, { text: '光', styleName: 'added' }]) }),
  ];
  const merged = mergeTranslationWithNext(texts, `${V1}a`);
  assert.deepEqual(JSON.parse(merged[0].formatted), [
    { text: '他', styleName: 'added', note: '补主语' }, { text: '说要有', note: '甲' }, { text: '光', styleName: 'added' },
  ]);
  const split = splitTranslation(merged, chapter, `${V1}a`, '[他]说', '要有[光]');
  assert.deepEqual(JSON.parse(split[0].formatted), [{ text: '他', styleName: 'added', note: '补主语' }, { text: '说', note: '甲' }]);
  assert.deepEqual(JSON.parse(split[1].formatted), [{ text: '要有' }, { text: '光', styleName: 'added' }]);
  assert.throws(() => splitTranslation(merged, chapter, `${V1}a`, '[他说', '要有'), /不成对/);
});

test('词级对齐：找译文行、设定 / 修改 / 删除对照', () => {
  const texts = [
    text('a', '起初神创造天地', { translationSpan: 2, renderings: [{ tokens: w(1, 1), zh: '创造', at: 3 }, { tokens: w(1, 5), zh: '天', note: '理由' }] }),
    text('b', '', { translationSpan: 0, formatted: '[]' }),
  ];
  assert.equal(textRowOfWord(texts, chapter, w(1, 5)), `${V1}a`);
  assert.equal(textRowOfWord(texts, chapter, w(2, 1)), null);

  // 同一词范围：换位置、保留 note；重叠的区间整条被替换；按词序排
  const moved = setRendering(texts, `${V1}a`, { tokens: w(1, 5), zh: '天地', at: 5 });
  assert.deepEqual(moved[0].renderings[1], { tokens: w(1, 5), zh: '天地', at: 5, note: '理由' });
  assert.deepEqual(moved[0].sources, ['ai', 'human']);
  const phrase = setRendering(moved, `${V1}a`, { tokens: `${w(1, 4)}-${w(1, 6)}`, zh: '天地', at: 5 });
  assert.deepEqual(phrase[0].renderings.map((rendering) => rendering.tokens), [w(1, 1), `${w(1, 4)}-${w(1, 6)}`]);
  assert.throws(() => setRendering(texts, `${V1}b`, { tokens: w(1, 5), zh: '天' }), /没有自己的译文行/);

  const untranslated = updateRendering(texts, `${V1}a`, w(1, 1), { zh: '∅', note: '与前词合译' });
  assert.deepEqual(untranslated[0].renderings[0], { tokens: w(1, 1), zh: '∅', note: '与前词合译' });
  const cleared = updateRendering(texts, `${V1}a`, w(1, 5), { note: '' });
  assert.deepEqual(cleared[0].renderings[1], { tokens: w(1, 5), zh: '天' });
  assert.equal(updateRendering(texts, `${V1}a`, w(1, 5), null)[0].renderings.length, 1);
});

test('嵌入：拆分母句时嵌入子句跟着所在的一半；合并时下一句嵌在本句中就并进来', () => {
  // 1:1a = w1-w6，其中 w3-w4 是嵌入的 1:1b
  const nested = [
    clause(V1, 'a', w(1, 1), w(1, 6), { verbRange: w(1, 1) }),
    clause(V1, 'b', w(1, 3), w(1, 4), { type: 'NmCl', parentId: `${V1}a`, modifies: w(1, 2) }),
  ];
  const cutAfter = splitClause(nested, w(1, 5), words);
  assert.deepEqual(cutAfter.map((item) => [item.id, item.firstWordId.slice(-4), item.lastWordId.slice(-4), item.parentId]), [
    ['1001001a', '0011', '0021', null], ['1001001b', '0031', '0041', '1001001a'], ['1001001c', '0051', '0061', null],
  ]);
  assert.equal(textRowOfWord([], nested, w(1, 3)), null);
  const merged = mergeWithNext(nested, `${V1}a`);
  assert.deepEqual(merged.map((item) => [item.id, item.lastWordId.slice(-4)]), [['1001001a', '0061']]);
});


test('拆分、合并后 logic.target 跟着改名', () => {
  const withLogic = chapter.map((c) => (c.id === `${V2}a` ? { ...c, logic: { relation: 'result' as const, target: `${V1}a-${V1}b` } } : c));
  const split = splitClause(withLogic, w(1, 3), words);
  assert.equal(split.find((c) => c.id === `${V2}a`)!.logic!.target, `${V1}a-${V1}c`);
  const merged = mergeWithNext(withLogic, `${V1}a`);
  assert.equal(merged.find((c) => c.id === `${V2}a`)!.logic!.target, `${V1}a`);
});

test('setLogic：设定、去掉，不能指向自己', () => {
  const set = setLogic(chapter, `${V2}a`, { relation: 'cause', target: `${V1}a`, note: '' });
  assert.deepEqual(set.find((c) => c.id === `${V2}a`)!.logic, { relation: 'cause', target: `${V1}a` });
  const cleared = setLogic(set, `${V2}a`, null);
  assert.equal('logic' in cleared.find((c) => c.id === `${V2}a`)!, false);
  assert.throws(() => setLogic(chapter, `${V1}a`, { relation: 'cause', target: `${V1}a` }), /指向自己/);
});

test('setFields：mainline 设为 null 时去掉字段', () => {
  const on = setFields(chapter, `${V1}a`, { mainline: false, status: 'needs-review' });
  assert.equal(on[0].mainline, false);
  assert.equal(on[0].status, 'needs-review');
  assert.equal('mainline' in setFields(on, `${V1}a`, { mainline: null })[0], false);
  assert.throws(() => setFields(chapter, '1001009a', { note: 'x' }), /找不到子句/);
});

test('拆分：嵌在后半句位置、但修饰前半句词的子句仍挂前半句', () => {
  const nested = [
    clause(V1, 'a', w(1, 1), w(1, 6), { verbRange: w(1, 1) }),
    clause(V1, 'b', w(1, 5), w(1, 5), { parentId: `${V1}a`, modifies: w(1, 2) }),
  ];
  const after = splitClause(nested, w(1, 3), words);
  assert.equal(after.find((c) => c.firstWordId === w(1, 5))!.parentId, `${V1}a`);
});

test('多段谓语：两个 wayyiqtol 共用后一句的主语时合并成两段谓语，拆开时逐段分回；setRange 可追加一段', () => {
  // 创 30:7 型：1a = w1-w2（וַתַּהַר עוֹד，谓词 w1，无主语），1b = w3-w6（וַתֵּלֶד בִּלְהָה …，谓词 w3，主语 w4）
  const verse = [
    clause(V1, 'a', w(1, 1), w(1, 2), { type: 'Way0', verbRange: w(1, 1) }),
    clause(V1, 'b', w(1, 3), w(1, 6), { verbRange: w(1, 3), subjectRange: w(1, 4) }),
  ];
  const [merged] = mergeWithNext(verse, `${V1}a`);
  assert.equal(merged.verbRange, `${w(1, 1)},${w(1, 3)}`);
  assert.equal(merged.subjectRange, w(1, 4));
  assert.equal(merged.type, 'WayX');
  const [left, right] = splitClause([merged], w(1, 3), words);
  assert.equal(left.verbRange, w(1, 1));
  assert.equal(right.verbRange, w(1, 3));
  // 前一句已有主语的不算共用，照旧只留前一句的谓语
  const own = mergeWithNext([{ ...verse[0], type: 'WayX', subjectRange: w(1, 2) }, verse[1]], `${V1}a`)[0];
  assert.equal(own.verbRange, w(1, 1));
  const appended = setRange([verse[0]], `${V1}a`, 'verbRange', w(1, 5), w(1, 5), true)[0];
  assert.equal(appended.verbRange, `${w(1, 1)},${w(1, 5)}`);
});

test('词级对照：重设译法时保留短注，清空才去掉', () => {
  const formatted = JSON.stringify([{ text: '生在我膝上，', brief: '指收养' }]);
  const row = { bcv: 1001001, sub: 'a', translationSpan: 1, formatted, paraTitle: null, renderings: [{ tokens: w(1, 1), zh: '膝', at: 3, brief: '指名下' }], alternatives: [], sources: ['ai'], version: 0 } as unknown as ClauseText;
  const again = setRendering([row], '1001001a', { tokens: w(1, 1), zh: '膝上', at: 3 });
  assert.equal(again[0].renderings[0].brief, '指名下');
  assert.equal('brief' in updateRendering(again, '1001001a', w(1, 1), { brief: '' })[0].renderings[0], false);
});
