import assert from 'node:assert/strict';
import { test } from 'node:test';
import { acrosticLetters, colonGender, colonSeeds, firstLetter, innerBreaks, poetryGenre, repeatCandidates, usesPoeticAccents, versesCola } from './poetry.js';
import { patternSummary, strophePattern } from './poetry-pattern.js';
import { toBcv } from './ref.js';

const words = (bcv: number, rows: Array<[string, string, string]>) => rows.map(([id, surface, after]) => ({ id, bcv, surface, after }));

// 诗 1:3（诗体重音系统）
const PS_1_3 = words(19001003, [
  ['o190010030011', 'וְֽ', ''], ['o190010030012', 'הָיָ֗ה', ' '], ['o190010030021', 'כְּ', ''], ['o190010030022', 'עֵץ֮', ' '],
  ['o190010030031', 'שָׁת֪וּל', ' '], ['o190010030041', 'עַֽל', '־'], ['o190010030051', 'פַּלְגֵ֫י', ' '], ['o190010030061', 'מָ֥יִם', ' '],
  ['o190010030071', 'אֲשֶׁ֤ר', ' '], ['o190010030081', 'פִּרְי֨', ''], ['o190010030082', 'וֹ', '׀ '], ['o190010030091', 'יִתֵּ֬ן', ' '],
  ['o190010030101', 'בְּ', ''], ['o190010030102', 'עִתּ֗', ''], ['o190010030103', 'וֹ', ' '], ['o190010030111', 'וְ', ''],
  ['o190010030112', 'עָלֵ֥', ''], ['o190010030113', 'הוּ', ' '], ['o190010030121', 'לֹֽא', '־'], ['o190010030131', 'יִבּ֑וֹל', ' '],
  ['o190010030141', 'וְ', ''], ['o190010030142', 'כֹ֖ל', ' '], ['o190010030151', 'אֲשֶׁר', '־'], ['o190010030161', 'יַעֲשֶׂ֣ה', ' '],
  ['o190010030171', 'יַצְלִֽיחַ', '׃ '],
]);

// 赛 1:3（散文重音系统）
const ISA_1_3 = words(23001003, [
  ['o230010030011', 'יָדַ֥ע', ' '], ['o230010030021', 'שׁוֹר֙', ' '], ['o230010030031', 'קֹנֵ֔', ''], ['o230010030032', 'הוּ', ' '],
  ['o230010030041', 'וַ', ''], ['o230010030042', 'חֲמ֖וֹר', ' '], ['o230010030051', 'אֵב֣וּס', ' '], ['o230010030061', 'בְּעָלָ֑י', ''],
  ['o230010030062', 'ו', ' '], ['o230010030071', 'יִשְׂרָאֵל֙', ' '], ['o230010030081', 'לֹ֣א', ' '], ['o230010030091', 'יָדַ֔ע', ' '],
  ['o230010030101', 'עַמִּ֖', ''], ['o230010030102', 'י', ' '], ['o230010030111', 'לֹ֥א', ' '], ['o230010030121', 'הִתְבּוֹנָֽן', '׃ '],
]);

test('体裁：诗篇、约伯诗文是诗；先知书交模型判断；诗篇标题与散文不是', () => {
  assert.equal(poetryGenre(toBcv(19, 1, 1)), 'poetry');
  assert.equal(poetryGenre(toBcv(19, 3, 0)), undefined);
  assert.equal(poetryGenre(toBcv(18, 3, 3)), 'poetry');
  assert.equal(poetryGenre(toBcv(18, 2, 1)), undefined);
  assert.equal(poetryGenre(toBcv(23, 1, 2)), 'check');
  assert.equal(poetryGenre(toBcv(1, 49, 3)), 'poetry');
  assert.equal(poetryGenre(toBcv(1, 48, 3)), undefined);
  assert.equal(poetryGenre(toBcv(50, 2, 6)), undefined);
  assert.equal(usesPoeticAccents(toBcv(18, 42, 6)), true);
  assert.equal(usesPoeticAccents(toBcv(18, 42, 7)), false);
});

test('诗体重音的诗行种子：诗 1:3 在 athnach 断，长行再看 revia', () => {
  assert.deepEqual(colonSeeds(PS_1_3), ['o190010030061', 'o190010030103', 'o190010030131', 'o190010030171']);
});

test('散文重音的诗行种子：赛 1:3 在 athnach 断，两半各在 zaqef 再断', () => {
  assert.deepEqual(colonSeeds(ISA_1_3), ['o230010030032', 'o230010030062', 'o230010030091', 'o230010030121']);
});

test('诗行：按范围标出诗，节内断点切行，id 为 bcv.n；范围外是散文', () => {
  const whole = { spans: [{ first: 'o230010010011', last: 'o230010039999' }], breaks: ['o230010030062'] };
  assert.deepEqual(versesCola(whole, ISA_1_3).map((colon) => [colon.id, colon.words.length]), [['23001003.1', 9], ['23001003.2', 7]]);
  assert.deepEqual(versesCola({ spans: [], breaks: [] }, ISA_1_3), []);
  // 诗从 1:3 第 5 个词起（前面当散文框架），断点不用写节末
  const partial = { spans: [{ first: 'o230010030071', last: 'o230010039999' }], breaks: [] };
  assert.deepEqual(versesCola(partial, ISA_1_3).map((colon) => colon.words[0]), ['o230010030071']);
  assert.deepEqual(innerBreaks(colonSeeds(ISA_1_3), ISA_1_3, whole.spans), ['o230010030032', 'o230010030062', 'o230010030091']);
});

test('离合字母：取每节首字，末尾形换成一般形', () => {
  assert.equal(firstLetter('אַ֥שְֽׁרֵי'), 'א');
  assert.equal(firstLetter('ךְ'), 'כ');
  const verses = new Map([[toBcv(19, 119, 9), words(toBcv(19, 119, 9), [['o191190090011', 'בַּ', ''], ['o191190090012', 'מֶּ֤ה', ' ']])]]);
  assert.deepEqual([...acrosticLetters(verses, { spans: [], breaks: [] })], [['19119009', 'ב']]);
  const other = new Map([[toBcv(19, 1, 1), PS_1_3]]);
  assert.equal(acrosticLetters(other, { spans: [], breaks: [] }).size, 0);
});

test('性别配对：一行名词全阳、全阴或混合', () => {
  const noun = (morph: string) => ({ id: 'x', bcv: 1, surface: '', after: ' ', morph });
  assert.equal(colonGender([noun('HNcmpa'), noun('HNcmsc')]), 'm');
  assert.equal(colonGender([noun('HNcfpc'), noun('HR/Ncfsc')]), 'f');
  assert.equal(colonGender([noun('HNcmpa'), noun('HNcfsa')]), 'mixed');
  assert.equal(colonGender([noun('HVqp3ms')]), undefined);
});

test('重复词候选：首末节都出现的实词', () => {
  const w = (bcv: number, strong: string) => ({ id: `${bcv}`, bcv, surface: strong, after: ' ', strong, lemma: strong });
  const verses = new Map([
    [19001001, [w(19001001, 'H7563'), w(19001001, 'H1870')]],
    [19001003, [w(19001003, 'H6086')]],
    [19001006, [w(19001006, 'H7563G'), w(19001006, 'H1870')]],
  ]);
  assert.deepEqual(repeatCandidates(verses, () => true), ['H7563：1:1, 1:6', 'H1870：1:1, 1:6']);
});

// 格局：用小段词 id 模拟各行
const line = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `o19${prefix}${String(i + 1).padStart(3, '0')}1`);

test('同序平行：耶 51:27 动词 // 动词，宾语 // 宾语，处所 // 处所', () => {
  const a = line('051027001', 3);
  const b = line('051027002', 3);
  const pattern = strophePattern([{ id: 'A', words: a }, { id: 'B', words: b }], [
    { a: a[0], b: b[0], kind: 'synonym' }, { a: a[1], b: b[1], kind: 'synonym' }, { a: a[2], b: b[2], kind: 'synonym' },
  ]);
  assert.deepEqual(pattern.orders, [null, 'parallel']);
  assert.deepEqual(pattern.slots.map((slot) => slot.label), ['a', 'b', 'c', 'a′', 'b′', 'c′']);
  assert.equal(patternSummary(pattern), '同序');
});

test('交错：诗 107:16 动词—宾语 // 宾语—动词', () => {
  const a = line('107016001', 2);
  const b = line('107016002', 2);
  const pattern = strophePattern([{ id: 'A', words: a }, { id: 'B', words: b }], [
    { a: a[0], b: b[1], kind: 'synonym' }, { a: a[1], b: b[0], kind: 'synonym' },
  ]);
  assert.deepEqual(pattern.orders, [null, 'chiastic']);
  assert.deepEqual(pattern.slots.filter((slot) => slot.member === 1).map((slot) => slot.label), ['b′', 'a′']);
});

test('省略 abc // b′c′：王下 19:23 后一行没有动词', () => {
  const a = line('019023001', 3);
  const b = line('019023002', 2);
  const pattern = strophePattern([
    { id: 'A', words: a, constituents: [[a[0]], [a[1]], [a[2]]] },
    { id: 'B', words: b, constituents: [[b[0]], [b[1]]] },
  ], [{ a: a[1], b: b[0], kind: 'synonym' }, { a: a[2], b: b[1], kind: 'synonym', ballast: true }]);
  assert.deepEqual(pattern.gaps, [[], ['a']]);
  assert.equal(patternSummary(pattern), '同序，省略 a');
  assert.equal(pattern.chains.find((chain) => chain.letter === 'c')?.ballast, true);
});

test('部分交错与三行联：第三行接着排撇号', () => {
  const a = line('007021001', 3);
  const b = line('007021002', 3);
  const c = line('007021003', 2);
  const pattern = strophePattern([{ id: 'A', words: a }, { id: 'B', words: b }, { id: 'C', words: c }], [
    { a: a[0], b: b[2], kind: 'synonym' }, { a: a[1], b: b[0], kind: 'synonym' }, { a: a[2], b: b[1], kind: 'synonym' },
    { a: a[0], b: c[0], kind: 'repetition' }, { a: a[1], b: c[1], kind: 'synonym' },
  ]);
  assert.deepEqual(pattern.orders, [null, 'partial-chiastic', 'parallel']);
  assert.deepEqual(pattern.slots.filter((slot) => slot.member === 2).map((slot) => slot.label), ['a″', 'b″']);
  assert.deepEqual(pattern.chains.find((chain) => chain.letter === 'a')?.kinds, ['synonym', 'repetition']);
});

test('格局：后一行有自己的谓语不算省略；首行没对应、也没被省略的成分不标字母', () => {
  // 诗 1:1b–c（简化）：לֹא הָלַךְ בַּעֲצַת רְשָׁעִים // וּבְדֶרֶךְ חַטָּאִים לֹא עָמָד
  const pattern = strophePattern([
    { id: 'A', words: ['w1', 'w2', 'w3'], constituents: [['w1'], ['w2'], ['w3']], ownPredicate: true, gappable: [false, true, false] },
    { id: 'B', words: ['w4', 'w5', 'w6'], constituents: [['w4'], ['w5'], ['w6']], ownPredicate: true },
  ], [{ a: 'w2', b: 'w6', kind: 'correlative' }, { a: 'w3', b: 'w4', kind: 'correlative' }]);
  assert.deepEqual(pattern.gaps, [[], []]);
  assert.deepEqual(pattern.slots.filter((slot) => slot.member === 0).map((slot) => slot.label), [null, 'a', 'b']);
  assert.equal(pattern.orders[1], 'chiastic');
  // 后一行没有谓语：首行的谓语算省略，状语不算
  const gapped = strophePattern([
    { id: 'A', words: ['w1', 'w2', 'w3'], constituents: [['w1'], ['w2'], ['w3']], gappable: [false, true, true] },
    { id: 'B', words: ['w4', 'w5'], constituents: [['w4'], ['w5']], ownPredicate: false },
  ], [{ a: 'w3', b: 'w5', kind: 'synonym' }]);
  assert.deepEqual(gapped.gaps[1], ['a']);
});

test('格局：名词句的表语算自己的谓语，不算承前省略（拿 2:6）', () => {
  // 6.1 状语 a、谓语 b；6.2 名词句（主语、表语）只和首行的 a 对应；6.3 谓语与首行谓语反义
  const pattern = strophePattern([
    { id: 'A', words: ['w1', 'w2'], constituents: [['w1'], ['w2']], ownPredicate: true, gappable: [false, true] },
    { id: 'B', words: ['w3', 'w4', 'w5'], constituents: [['w3'], ['w4'], ['w5']], ownPredicate: true },
    { id: 'C', words: ['w6', 'w7'], constituents: [['w6'], ['w7']], ownPredicate: true },
  ], [{ a: 'w1', b: 'w3', kind: 'correlative' }, { a: 'w2', b: 'w6', kind: 'antonym' }]);
  assert.deepEqual(pattern.gaps, [[], [], []]);
  assert.equal(patternSummary(pattern), undefined);
  // 撇号按出现次数：b 第二次出现在第三行，标 b′
  assert.deepEqual(pattern.slots.filter((slot) => slot.member === 2).map((slot) => slot.label), ['b′', null]);
});

test('格局：首行之外才出现的链第一次不加撇号；首行比不出顺序时与前面的行比（拿 2:3）', () => {
  // 3.1 只有 a；3.2 a′ b；3.3 a″ b′，二、三行同序
  const pattern = strophePattern([
    { id: 'A', words: ['w1', 'w2'] },
    { id: 'B', words: ['w3', 'w4'] },
    { id: 'C', words: ['w5', 'w6'] },
  ], [{ a: 'w2', b: 'w3', kind: 'synonym' }, { a: 'w3', b: 'w5', kind: 'synonym' }, { a: 'w4', b: 'w6', kind: 'synonym' }]);
  assert.deepEqual(pattern.slots.map((slot) => slot.label), ['a', 'a′', 'b', 'a″', 'b′']);
  assert.deepEqual(pattern.orders, [null, null, 'parallel']);
  assert.deepEqual(pattern.orderBases, [null, null, 1]);
  assert.deepEqual(pattern.runs, [{ from: 1, to: 2, columns: ['a', 'b'] }]);
  assert.equal(patternSummary(pattern), '2–3 行同序');
});

test('格局：承前省略的占位按出现次数标撇号', () => {
  const pattern = strophePattern([
    { id: 'A', words: ['w1', 'w2', 'w3'], constituents: [['w1'], ['w2'], ['w3']], ownPredicate: true, gappable: [true, true, true] },
    { id: 'B', words: ['w4', 'w5'], constituents: [['w4'], ['w5']], ownPredicate: false },
  ], [{ a: 'w2', b: 'w4', kind: 'synonym' }, { a: 'w3', b: 'w5', kind: 'synonym' }]);
  assert.deepEqual(pattern.gaps, [[], ['a']]);
  assert.deepEqual(pattern.gapLabels, [[], ['a′']]);
});

test('按列对齐：两行同序成一组（拿 2:4）', () => {
  const pattern = strophePattern([
    { id: 'A', words: ['w1', 'w2', 'w3'], constituents: [['w1'], ['w2'], ['w3']], ownPredicate: true },
    { id: 'B', words: ['w4', 'w5', 'w6'], constituents: [['w4'], ['w5'], ['w6']], ownPredicate: true },
  ], [{ a: 'w2', b: 'w5', kind: 'antonym' }, { a: 'w3', b: 'w6', kind: 'correlative' }]);
  assert.deepEqual(pattern.runs, [{ from: 0, to: 1, columns: ['a', 'b'] }]);
  assert.equal(patternSummary(pattern), '同序');
});

test('按列对齐：首行交错、后两行彼此同序，列按原文语序（拿 2:5）', () => {
  const pattern = strophePattern([
    { id: 'A', words: ['w1', 'w2'] },
    { id: 'B', words: ['w3', 'w4'] },
    { id: 'C', words: ['w5', 'w6'] },
  ], [
    { a: 'w1', b: 'w4', kind: 'synonym' }, { a: 'w2', b: 'w3', kind: 'synonym' },
    { a: 'w3', b: 'w5', kind: 'correlative' }, { a: 'w4', b: 'w6', kind: 'synonym' },
  ]);
  assert.deepEqual(pattern.runs, [{ from: 1, to: 2, columns: ['b', 'a'] }]);
  assert.equal(patternSummary(pattern), '交错；2–3 行同序');
});

test('按列对齐：先后冲突就断开；省略的成分留一列', () => {
  const broken = strophePattern([
    { id: 'A', words: ['w1', 'w2'] },
    { id: 'B', words: ['w3', 'w4'] },
    { id: 'C', words: ['w5', 'w6'] },
  ], [
    { a: 'w1', b: 'w3', kind: 'synonym' }, { a: 'w2', b: 'w4', kind: 'synonym' },
    { a: 'w1', b: 'w6', kind: 'synonym' }, { a: 'w2', b: 'w5', kind: 'synonym' },
  ]);
  assert.deepEqual(broken.runs, [{ from: 0, to: 1, columns: ['a', 'b'] }]);
  assert.equal(patternSummary(broken), '2 行同序；3 行交错');
  const gapped = strophePattern([
    { id: 'A', words: ['w1', 'w2', 'w3'], constituents: [['w1'], ['w2'], ['w3']] },
    { id: 'B', words: ['w4', 'w5'], constituents: [['w4'], ['w5']] },
  ], [{ a: 'w2', b: 'w4', kind: 'synonym' }, { a: 'w3', b: 'w5', kind: 'synonym' }]);
  assert.deepEqual(gapped.runs, [{ from: 0, to: 1, columns: ['a', 'b', 'c'] }]);
});

test('三行联：一行没有成分对应、另两行平行时写整行的格局（拿 2:3 A / B / B′）', () => {
  const members = [{ id: 'A', words: ['w1', 'w2'] }, { id: 'B', words: ['w3', 'w4'] }, { id: 'C', words: ['w5', 'w6'] }];
  const first = strophePattern(members, [{ a: 'w3', b: 'w5', kind: 'synonym' }, { a: 'w4', b: 'w6', kind: 'synonym' }]);
  assert.deepEqual(first.slots.map((slot) => slot.label), ['a', 'b', 'a′', 'b′']);
  assert.equal(patternSummary(first), 'A / B / B′；2–3 行同序');
  const last = strophePattern(members, [{ a: 'w1', b: 'w3', kind: 'synonym' }, { a: 'w2', b: 'w4', kind: 'synonym' }]);
  assert.equal(patternSummary(last), 'A / A′ / B；同序');
  const middle = strophePattern(members, [{ a: 'w1', b: 'w5', kind: 'synonym' }, { a: 'w2', b: 'w6', kind: 'synonym' }]);
  assert.equal(patternSummary(middle), 'A / B / A′；同序');
});
