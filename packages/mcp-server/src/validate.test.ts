import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ClauseEntity, SeedClause, Token } from '@bs/core';
import { checkRenderings, buildConsistencyReport, wordRenderings, isCollision, sameRendering, sameRoot, type RenderingMemory, type SenseHistory } from './consistency.js';
import { SubmittedClauseSchema, SubmittedTranslationSchema, checkClauseAnalysis, checkTranslations } from './validate.js';

const BCV = 1001001;

function token(word: number, morph: string, strong: string, sense: string | null = null): Token {
  return {
    id: `o01001001${String(word).padStart(3, '0')}1`, ref: `Gen.1.1#${word}`, bcv: BCV, ord: word - 1,
    surface: `w${word}`, after: ' ', translit: '', lemma: `l${word}`, strong, morph, glossEn: `g${word}`,
    glossZh: null, sense, editions: null, textType: 'L', variantNote: null, significant: false, naBracket: false, qere: false, ketiv: null, speechStart: false,
  };
}

// 4 个词：介词、动词、名词、名词
const tokens = [token(1, 'HR', 'H9003'), token(2, 'HVqp3ms', 'H1254A'), token(3, 'HNcmpa', 'H0430G'), token(4, 'HNcfsa', 'H0776G', 'S1')];
const verses = new Map([[BCV, tokens]]);
const id = (word: number) => tokens[word - 1].id;

function clause(sub: string, first: number, last: number, extra: Record<string, unknown> = {}) {
  return { id: `${BCV}${sub}`, firstWordId: id(first), lastWordId: id(last), type: 'qatal', verbRange: id(2), ...extra };
}

test('子句首尾相接覆盖全节时通过，并换算展示码、回填动词信息', () => {
  const result = checkClauseAnalysis([clause('a', 1, 4, { subjectRange: id(3) })], verses, []);
  assert.deepEqual(result.errors, []);
  assert.equal(result.accepted[0].type, 'QtlX');
  assert.equal(result.accepted[0].verbStem, 'qal');
  assert.equal(result.accepted[0].verbPerson, '3ms');
});

test('并列表语的后一项不能当谓语：创 30:33c אֵינֶנּוּ נָקֹד וְטָלוּא 把 טָלוּא 标成谓语被拒；名词句不填 verbRange、并列第一项作谓语都通过', () => {
  // אֵינֶ נּוּ נָקֹד וְ טָלוּא
  const words = [token(1, 'HNcmsc', 'H0369'), token(2, 'HSp3ms', 'H9023'), token(3, 'HAamsa', 'H5348'), token(4, 'HC', 'H9002'), token(5, 'HVqsmsa', 'H2921')];
  const verse = new Map([[BCV, words]]);
  const run = (extra: Record<string, unknown>) => checkClauseAnalysis([{ id: `${BCV}a`, firstWordId: words[0].id, lastWordId: words[4].id, subjectRange: words[1].id, ...extra }], verse, []).errors;
  assert.match(run({ type: 'participle', verbRange: words[4].id }).map((error) => error.messages.join()).join(), /并列表语的后一项/);
  assert.deepEqual(run({ type: 'nominal', verbRange: null }), []);
  // 句首的 וְ + 分词（וְהוּא יֹשֵׁב 一类）不算
  const lead = [token(1, 'HC', 'H9002'), token(2, 'HVqrmsa', 'H3427')];
  assert.deepEqual(checkClauseAnalysis([{ id: `${BCV}a`, firstWordId: lead[0].id, lastWordId: lead[1].id, type: 'participle', verbRange: lead[1].id }], new Map([[BCV, lead]]), []).errors, []);
});

test('多段谓语：两个 wayyiqtol 共用后置主语合成一句（创 30:7），verbRange 写成两段通过；段首不是动词、段有重叠、主语压在某段上都被拒', () => {
  // וַ תַּהַר עוֹד וַ תֵּלֶד בִּלְהָה
  const words = [token(1, 'HC', 'H9001'), token(2, 'HVqw3fs', 'H2029'), token(3, 'HD', 'H5750'), token(4, 'HC', 'H9001'), token(5, 'HVqw3fs', 'H3205'),
    token(6, 'HNpf', 'H1090')];
  const verse = new Map([[BCV, words]]);
  const run = (verbRange: string, subjectRange = words[5].id) => checkClauseAnalysis([{ id: `${BCV}a`, firstWordId: words[0].id, lastWordId: words[5].id,
    type: 'wayyiqtol', verbRange, subjectRange }], verse, []);
  const ok = run(`${words[1].id},${words[4].id}`);
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.accepted[0].type, 'WayX');
  assert.equal(ok.accepted[0].verbPerson, '3fs');
  const messages = (result: ReturnType<typeof run>) => result.errors.map((error) => error.messages.join()).join();
  assert.match(messages(run(`${words[1].id},${words[2].id}`)), /每段都要从动词起/);
  assert.match(messages(run(`${words[1].id}-${words[4].id},${words[4].id}`)), /重叠/);
  assert.match(messages(run(`${words[1].id},${words[4].id}`, `${words[4].id}-${words[5].id}`)), /包含了谓词/);
});

test('לֵאמֹר 单独成句：并进说话动词或引语都被拒，单独一句通过', () => {
  // וַיַּעַן יוֹסֵף לֵ אמֹר בִּלְעָדָי
  const words = [token(1, 'Hc', 'H9001'), token(2, 'HVqw3ms', 'H6030B'), token(3, 'HNpm', 'H3130G'), token(4, 'HR', 'H9005'), token(5, 'HVqcc', 'H0559'), token(6, 'HAcbsc', 'H1107')];
  const verse = new Map([[BCV, words]]);
  const w = (n: number) => words[n - 1].id;
  const speech = { id: `${BCV}a`, firstWordId: w(1), type: 'wayyiqtol', verbRange: w(2), subjectRange: w(3) };
  const rest = { type: 'nominal', verbRange: null, parentId: `${BCV}b`, modifies: w(5) };
  const errors = (clauses: Array<Record<string, unknown>>) => checkClauseAnalysis(clauses, verse, []).errors.map((error) => error.messages.join()).join();
  assert.match(errors([{ ...speech, lastWordId: w(5) }, { id: `${BCV}b`, firstWordId: w(6), lastWordId: w(6), ...rest, parentId: `${BCV}a`, modifies: w(2) }]), /לֵאמֹר.*单独成句/);
  assert.match(errors([{ ...speech, lastWordId: w(3) }, { id: `${BCV}b`, firstWordId: w(4), lastWordId: w(6), ...rest, parentId: `${BCV}a`, modifies: w(2) }]), /לֵאמֹר.*单独成句/);
  assert.equal(errors([{ ...speech, lastWordId: w(3) },
    { id: `${BCV}b`, firstWordId: w(4), lastWordId: w(5), type: 'infinitive_construct', verbRange: w(5), parentId: `${BCV}a`, modifies: w(2) },
    { id: `${BCV}c`, firstWordId: w(6), lastWordId: w(6), ...rest }]), '');
});

test('לֵאמֹר 后面只跟介词带代词后缀（לֵאמֹר לוֹ）时算同一句', () => {
  // וַיַּעֲנוּ לֵ אמֹר לְ וֹ
  const words = [token(1, 'Hc', 'H9001'), token(2, 'HVqw3mp', 'H6030B'), token(3, 'HR', 'H9005'), token(4, 'HVqcc', 'H0559'), token(5, 'HRd', 'H9005'), token(6, 'HSp3ms', 'H9033')];
  const w = (n: number) => words[n - 1].id;
  const result = checkClauseAnalysis([{ id: `${BCV}a`, firstWordId: w(1), lastWordId: w(2), type: 'wayyiqtol', verbRange: w(2) },
    { id: `${BCV}b`, firstWordId: w(3), lastWordId: w(6), type: 'infinitive_construct', verbRange: w(4), parentId: `${BCV}a`, modifies: w(2) }], new Map([[BCV, words]]), []);
  assert.deepEqual(result.errors, []);
});

test('漏词、重叠、跳字母都按节报错', () => {
  assert.match(checkClauseAnalysis([clause('a', 1, 3)], verses, []).errors[0].messages.join(), /节末漏了词/);
  assert.match(checkClauseAnalysis([clause('a', 1, 3), clause('b', 3, 4)], verses, []).errors[0].messages.join(), /重叠/);
  assert.match(checkClauseAnalysis([clause('a', 1, 2), clause('c', 3, 4, { type: 'nominal', verbRange: null })], verses, []).errors[0].messages.join(), /应为 1001001b/);
});

test('嵌入：子句可以整个落在另一子句中间；交叉、挂到别处、字段落在嵌入子句的词上都被拒', () => {
  const embedded = (extra: Record<string, unknown> = {}) => clause('b', 3, 3, { type: 'nominal', verbRange: null, parentId: '1001001a', modifies: id(2), ...extra });
  assert.deepEqual(checkClauseAnalysis([clause('a', 1, 4), embedded()], verses, []).errors, []);
  assert.match(checkClauseAnalysis([clause('a', 1, 4), embedded({ parentId: null, modifies: null })], verses, []).errors[0].messages.join(), /嵌在 1001001a 中间/);
  assert.match(checkClauseAnalysis([clause('a', 1, 3), clause('b', 2, 4, { type: 'nominal', verbRange: null })], verses, []).errors[0].messages.join(), /重叠交叉/);
  assert.match(checkClauseAnalysis([clause('a', 1, 4, { verbRange: id(3) }), embedded()], verses, []).errors[0].messages.join(), /verbRange .* 不在本子句范围内/);
  assert.match(checkClauseAnalysis([clause('a', 1, 4), embedded({ modifies: id(3) })], verses, []).errors[0].messages.join(), /不在父句/);
});

test('嵌入：与容器合译时 rendering 范围到覆盖子句里最靠后的词', () => {
  const nested: ClauseEntity[] = [
    { ...entities[0], lastWordId: id(4) },
    { ...entities[1], firstWordId: id(3), lastWordId: id(3), parentId: '1001001a', modifies: id(2) },
  ];
  const result = checkTranslations([
    { clauseId: '1001001a', span: 2, merge: 'constituent', note: '关系从句嵌在宾语中间', text: '神创造了大地', renderings: allRendered },
    { clauseId: '1001001b', span: 0, text: '' },
  ], new Map([[BCV, nested]]), verses);
  assert.deepEqual(result.errors, []);
});

test('parentId 找不到、modifies 不在父句内、成环都被拒', () => {
  const missing = checkClauseAnalysis([clause('a', 1, 4, { parentId: '1001001z' })], verses, []);
  assert.match(missing.errors[0].messages.join(), /找不到/);
  const badModifies = checkClauseAnalysis(
    [clause('a', 1, 2), clause('b', 3, 4, { type: 'nominal', verbRange: null, parentId: '1001001a', modifies: id(4) })],
    verses, [],
  );
  assert.match(badModifies.errors[0].messages.join(), /不在父句/);
  const nested = (modifies: string) => checkClauseAnalysis(
    [clause('a', 1, 2), clause('b', 3, 4, { type: 'nominal', verbRange: null, parentId: '1001001a', modifies })], verses, []);
  assert.equal(nested(`${id(1)}-${id(2)}`).errors.length, 0);
  assert.match(nested(`${id(1)}-${id(3)}`).errors[0].messages.join(), /不在父句/);
  assert.match(nested(`${id(2)}-${id(1)}`).errors[0].messages.join(), /不在父句/);
  const cycle = checkClauseAnalysis(
    [clause('a', 1, 2, { parentId: '1001001b' }), clause('b', 3, 4, { type: 'nominal', verbRange: null, parentId: '1001001a' })],
    verses, [],
  );
  assert.match(cycle.errors[0].messages.join(), /成环/);
});

test('mainline 只用于顶层子句，且要在 note 写理由', () => {
  const check = (extra: Record<string, unknown>) => checkClauseAnalysis(
    [clause('a', 1, 2), clause('b', 3, 4, { type: 'nominal', verbRange: null, ...extra })], verses, []);
  assert.equal(check({ mainline: true, note: '推进情节' }).errors.length, 0);
  assert.equal(check({ mainline: true, note: '推进情节' }).accepted.find((item) => item.id === '1001001b')?.mainline, true);
  assert.match(check({ mainline: true }).errors[0].messages.join(), /note 写理由/);
  assert.match(check({ mainline: false, note: '背景', parentId: '1001001a' }).errors[0].messages.join(), /只用于顶层子句/);
});

test('挂接不交叉：越过不在父句之下的子句被拒；中间的子句也挂在父句下时通过；写 seedDiff 放行并标 needs-review', () => {
  const nominal = { type: 'nominal', verbRange: null };
  const crossing = [clause('a', 1, 2), clause('b', 3, 3, nominal), clause('c', 4, 4, { ...nominal, parentId: '1001001a', modifies: id(2) })];
  assert.match(checkClauseAnalysis(crossing, verses, []).errors[0].messages.join(), /越过了 1001001b.*连线会交叉/);
  const nested = [clause('a', 1, 2), clause('b', 3, 3, { ...nominal, parentId: '1001001a', modifies: id(2) }), clause('c', 4, 4, { ...nominal, parentId: '1001001a', modifies: id(2) })];
  assert.deepEqual(checkClauseAnalysis(nested, verses, []).errors, []);
  const argued = crossing.map((item, i) => (i === 2 ? { ...item, seedDiff: '后置成分，句法上仍属 a' } : item));
  const result = checkClauseAnalysis(argued, verses, []);
  assert.deepEqual(result.errors, []);
  assert.equal(result.accepted[2].status, 'needs-review');
  assert.match(result.overrides[0].overridden.join(), /越过了 1001001b/);
  // 被推翻的检查记进 reviewReasons：子句 id 换成「章:节字母」，去掉教模型写 seedDiff 的半句
  assert.deepEqual(result.accepted[2].reviewReasons, [
    'parentId 1:1a 越过了 1:1b（它挂在 顶层，不在 1:1a 之下），连线会交叉：句法上通常应挂 1:1b，或与它同挂 顶层（parentId 为 null）',
  ]);
});

test('ambiguous 必须带 alternatives；句型错约别被拒', () => {
  assert.match(checkClauseAnalysis([clause('a', 1, 4, { status: 'ambiguous' })], verses, []).errors[0].messages.join(), /alternatives/);
  assert.match(checkClauseAnalysis([clause('a', 1, 4, { type: 'aorist_ind' })], verses, []).errors[0].messages.join(), /旧约基础句型/);
});

const entities: ClauseEntity[] = [
  { id: '1001001a', type: 'Qtl0', parentId: null, modifies: null, firstWordId: id(1), lastWordId: id(2), verbRange: id(2), verbPerson: null, verbStem: null, subjectRange: null, br: null, alone: false, status: 'accepted', alternatives: [], seedDiff: null, sources: [], note: '', version: 0 },
  { id: '1001001b', type: 'NmCl', parentId: null, modifies: null, firstWordId: id(3), lastWordId: id(4), verbRange: null, verbPerson: null, verbStem: null, subjectRange: null, br: null, alone: false, status: 'accepted', alternatives: [], seedDiff: null, sources: [], note: '', version: 0 },
];
const clausesByVerse = new Map([[BCV, entities]]);
const allRendered = [{ tokens: id(2), zh: '创造' }, { tokens: id(3), zh: '神' }, { tokens: id(4), zh: '大地' }];

test('合并两句：首句 span=2、次句 span=0 通过', () => {
  const result = checkTranslations([
    { clauseId: '1001001a', span: 2, merge: 'reorder', text: '神创造了大地', renderings: allRendered },
    { clauseId: '1001001b', span: 0, text: '' },
  ], clausesByVerse, verses);
  assert.deepEqual(result.errors, []);
  assert.equal(result.accepted[0].translationSpan, 2);
  assert.deepEqual(result.accepted[0].renderings.map((rendering) => rendering.at), [1, 0, 4]);
});

test('跨节合并：末句可以并进下一节开头没有谓词的子句（徒 15:17c–18a），两节要一起提交；下一节有谓词的不行，有一节退回另一节也退回', () => {
  const BCV2 = 1001002;
  const next = { ...token(1, 'HAamsa', 'H5348'), id: 'o010010020011', bcv: BCV2 };
  const tokensBoth = new Map([[BCV, tokens], [BCV2, [next]]]);
  const verbless: ClauseEntity = { ...entities[1], id: '1001002a', parentId: '1001001b', firstWordId: next.id, lastWordId: next.id, verbRange: null };
  const both = new Map([[BCV, entities], [BCV2, [verbless]]]);
  const submission = (extra: Record<string, unknown> = {}) => [
    { clauseId: '1001001a', span: 1, text: '他创造了', renderings: [{ tokens: id(2), zh: '创造' }] },
    { clauseId: '1001001b', span: 2, merge: 'reorder', text: '斑点的神与大地', renderings: [{ tokens: id(3), zh: '神' }, { tokens: id(4), zh: '大地' }, { tokens: next.id, zh: '斑点' }], ...extra },
    { clauseId: '1001002a', span: 0, text: '' },
  ];
  const ok = checkTranslations(submission(), both, tokensBoth);
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.accepted.map((row) => `${row.bcv}${row.sub}:${row.translationSpan}`), ['1001001a:1', '1001001b:2', '1001002a:0']);
  // 只交上一节
  const alone = checkTranslations(submission().slice(0, 2), both, tokensBoth);
  assert.match(alone.errors[0].messages.join(), /两节要一起提交/);
  // 只交下一节的 span=0
  const orphan = checkTranslations(submission().slice(2), both, tokensBoth);
  assert.match(orphan.errors[0].messages.join(), /上一节要一起提交/);
  // 下一节开头的子句有谓词
  const withVerb = new Map([[BCV, entities], [BCV2, [{ ...verbless, verbRange: next.id }]]]);
  assert.match(checkTranslations(submission(), withVerb, tokensBoth).errors[0].messages.join(), /跨节合并只限下一节开头没有谓词的子句/);
  // 上一节出错，下一节一起退回
  const bad = checkTranslations(submission({ text: '斑点的神' }), both, tokensBoth);
  assert.deepEqual(bad.errors.map((error) => error.bcv), [BCV, BCV2]);
  assert.deepEqual(bad.accepted.map((row) => row.bcv), []);
});

test('span 不合法、实词缺 rendering、rendering 不在译文里都被拒', () => {
  const badSpan = checkTranslations([
    { clauseId: '1001001a', span: 2, text: '神创造了大地', renderings: allRendered },
    { clauseId: '1001001b', span: 1, text: 'x' },
  ], clausesByVerse, verses);
  assert.match(badSpan.errors[0].messages.join(), /必须为 span=0/);
  const missing = checkTranslations([
    { clauseId: '1001001a', span: 1, text: '创造', renderings: [{ tokens: id(2), zh: '创造' }] },
    { clauseId: '1001001b', span: 1, text: '神大地', renderings: [{ tokens: id(3), zh: '神' }] },
  ], clausesByVerse, verses);
  assert.match(missing.errors[0].messages.join(), /实词缺 rendering/);
  const absent = checkTranslations([
    { clauseId: '1001001a', span: 1, text: '创造', renderings: [{ tokens: id(2), zh: '造' }, { tokens: id(2), zh: '做' }] },
    { clauseId: '1001001b', span: 1, text: '神大地', renderings: [{ tokens: id(3), zh: '神' }, { tokens: id(4), zh: '大地' }] },
  ], clausesByVerse, verses);
  assert.match(absent.errors[0].messages.join(), /没有出现在译文里/);
});

test('tokens 用逗号分段：只连一个实词与隔开的虚词，每段都要在本句内', () => {
  const run = (parts: string) => checkTranslations([
    { clauseId: '1001001a', span: 1, text: '创造', renderings: [{ tokens: parts, zh: '创造' }] },
    { clauseId: '1001001b', span: 1, text: '神大地', renderings: [{ tokens: id(3), zh: '神' }, { tokens: id(4), zh: '大地' }] },
  ], clausesByVerse, verses).errors.map((error) => error.messages.join()).join();
  assert.equal(run(`${id(1)},${id(2)}`), '');
  assert.match(run(`${id(2)},${id(3)}`), /里的 .* 不在本句/);
  const merged = checkTranslations([
    { clauseId: '1001001a', span: 2, merge: 'reorder', text: '神创造了大地', renderings: [{ tokens: `${id(2)},${id(4)}`, zh: '创造' }, { tokens: id(3), zh: '神' }] },
    { clauseId: '1001001b', span: 0, text: '' },
  ], clausesByVerse, verses);
  assert.match(merged.errors[0].messages.join(), /用逗号连了几个实词/);
});

test('格式错误附上出错字段的正确写法', () => {
  // 认得出是哪一句的只退这一节，认不出的整批退回
  const bad = { span: 'καὶ', text: '神', renderings: [{ tokens: `${id(2)} ${id(3)}`, zh: '神' }] };
  const { errors, accepted } = checkTranslations([{ clauseId: '1001001a', ...bad }], clausesByVerse, verses);
  assert.deepEqual(accepted, []);
  assert.deepEqual(errors.map((error) => error.bcv), [1001001]);
  assert.match(errors[0].messages.join(), /span 是整数[\s\S]*不连续的词分成几条 rendering/);
  assert.throws(() => checkTranslations([{ clauseId: '一', ...bad }], clausesByVerse, verses), /span 是整数/);
  assert.throws(() => checkClauseAnalysis([{ id: '1001001a', firstWordId: 1 }], verses, []), /firstWordId \/ lastWordId 是/);
});

test('用词统一：locked 违反为 error，偏离既有译法无 note 为 warning，有 note 放行', () => {
  const glossary = [{ strong: 'H0430G', senseKey: null, lemma: '', zh: '神', level: 'locked' as const, note: '', scope: 'all', version: 0 }];
  const memory: RenderingMemory = new Map([['H0776G|S1', { key: 'H0776G|S1', strong: 'H0776G', lemma: '', glossEn: '', uses: [{ zh: '大地', clauseKey: '1001002a' }] }]]);
  const issues = checkRenderings({ renderings: [{ tokens: id(3), zh: '上帝' }, { tokens: id(4), zh: '地' }] }, tokens, '创世记', glossary, memory);
  assert.deepEqual(issues.map((issue) => issue.severity), ['error', 'warning']);
  const reasoned = checkRenderings({ renderings: [{ tokens: id(4), zh: '地', note: '此处另有所指' }] }, tokens, '创世记', glossary, memory);
  assert.deepEqual(reasoned, []);
});

test('用词统一：搭配条目在动词带这几项时优先；短语合译里要有搭配条目的译法', () => {
  const glossary = [
    { strong: 'H1254A', senseKey: null, lemma: '', zh: '创造', level: 'preferred' as const, note: '', scope: 'all', version: 0 },
    { strong: 'H1254A', senseKey: null, frame: 'obj+בְּ', lemma: '', zh: '造', level: 'locked' as const, note: '', scope: 'all', version: 0 },
  ];
  const withFrame = new Map([[id(2), ['ב', 'obj']]]);
  const single = (zh: string, frames?: Map<string, string[]>) => checkRenderings({ renderings: [{ tokens: id(2), zh }] }, tokens, '创世记', glossary, new Map(), frames);
  assert.match(single('创造', withFrame)[0].message, /锁定（搭配 obj\+בְּ）译为「造」/);
  assert.deepEqual(single('造', withFrame), []);
  // 条目写「…」分段时与连写的译法算同一个
  assert.deepEqual(checkRenderings({ renderings: [{ tokens: id(2), zh: '造成' }] }, tokens, '创世记', [{ ...glossary[1], zh: '造…成' }], new Map(), withFrame), []);
  // 不给搭配、或只对上一部分时，照普通条目
  assert.deepEqual(single('创造'), []);
  assert.deepEqual(single('创造', new Map([[id(2), ['obj']]])), []);
  assert.equal(single('造', new Map([[id(2), ['obj']]]))[0].severity, 'warning');
  const phrase = (zh: string) => checkRenderings({ renderings: [{ tokens: `${id(2)}-${id(4)}`, zh }] }, tokens, '创世记', glossary, new Map(), withFrame);
  assert.deepEqual(phrase('神造了地'), []);
  assert.equal(phrase('神做成了地')[0].severity, 'error');
});

test('用词统一：Macula 标了几个义项的词按第一个义项归并（创 41:40 נָשַׁק 改作“服从”要报偏离）；术语表旧的多义项键照样生效', () => {
  const multi = [tokens[0], tokens[1], tokens[2], { ...tokens[3], sense: 'S1 S3' }];
  const memory: RenderingMemory = new Map([['H0776G|S1', { key: 'H0776G|S1', strong: 'H0776G', lemma: '', glossEn: '', uses: [{ zh: '大地', clauseKey: '1001002a' }] }]]);
  const issues = checkRenderings({ renderings: [{ tokens: id(4), zh: '地' }] }, multi, '创世记', [], memory);
  assert.equal(issues.length, 1);
  assert.match(issues[0].message, /大地/);
  const glossary = [{ strong: 'H0776G', senseKey: 'H0776G|S1 S3', lemma: '', zh: '大地', level: 'locked' as const, note: '', scope: 'all', version: 0 }];
  const locked = checkRenderings({ renderings: [{ tokens: id(4), zh: '地' }] }, tokens, '创世记', glossary, new Map());
  assert.deepEqual(locked.map((issue) => issue.severity), ['error']);
});

test('撞名：别的原文词已用同一中文词时 warning，同根、专名、术语表认可的不算', () => {
  const owner = (strong: string, lemma: string, zh: string, morph = 'HNcmsa') => [`${strong}|S`, { key: `${strong}|S`, strong, lemma, glossEn: '', morph, uses: [{ zh, clauseKey: '1001009a' }] }] as [string, SenseHistory];
  const memory: RenderingMemory = new Map([owner('H9999', 'עָבַד', '地')]);
  const clash = checkRenderings({ renderings: [{ tokens: id(4), zh: '地' }] }, tokens, '创世记', [], memory);
  assert.match(clash[0].message, /已用来译 עָבַד/);
  assert.deepEqual(checkRenderings({ renderings: [{ tokens: id(4), zh: '地', note: '两词此处同义' }] }, tokens, '创世记', [], memory), []);
  const approved = [{ strong: tokens[3].strong, senseKey: null, lemma: '', zh: '地', level: 'preferred' as const, note: '', scope: 'all', version: 0 }];
  assert.deepEqual(checkRenderings({ renderings: [{ tokens: id(4), zh: '地' }] }, tokens, '创世记', approved, memory), []);
  const named: RenderingMemory = new Map([owner('H9999', 'עָבַד', '地', 'HNpm')]);
  assert.deepEqual(checkRenderings({ renderings: [{ tokens: id(4), zh: '地' }] }, tokens, '创世记', [], named), []);
  const established: RenderingMemory = new Map([owner('H9999', 'עָבַד', '地'), [`${tokens[3].strong}|S1`, { key: `${tokens[3].strong}|S1`, strong: tokens[3].strong, lemma: '', glossEn: '', uses: [{ zh: '地', clauseKey: '1001010a' }] }]]);
  assert.deepEqual(checkRenderings({ renderings: [{ tokens: id(4), zh: '地' }] }, tokens, '创世记', [], established), []);
  assert.ok(sameRoot('בָּרַךְ', 'בְּרָכָה'));
  assert.ok(sameRoot('מוּת', 'מָוֶת'));
  assert.ok(sameRoot('שָׁמַר', 'מִשְׁמֶרֶת'));
  assert.ok(!sameRoot('מוּת', 'מִשְׁמֶרֶת'));
  assert.ok(!sameRoot('זָרַע', 'עָבַד'));
});

test('一致性报告：一词多译与多词一译', () => {
  const memory: RenderingMemory = new Map([
    ['A|1', { key: 'A|1', strong: 'H0001', lemma: 'a', glossEn: '', uses: [{ zh: '父', clauseKey: 'x' }, { zh: '父亲', clauseKey: 'y' }] }],
    ['B|1', { key: 'B|1', strong: 'H0002', lemma: 'b', glossEn: '', uses: [{ zh: '父亲', clauseKey: 'z' }] }],
  ]);
  const report = buildConsistencyReport(memory);
  assert.equal(report.oneToMany.length, 1);
  assert.equal(report.manyToOne[0].zh, '父亲');
});

test('按词查：只列这个词的各处译法，以及同一中文词还译了哪些别的词；strong 不分末尾字母', () => {
  const memory: RenderingMemory = new Map([
    ['A|1', { key: 'A|1', strong: 'H0001G', lemma: 'a', glossEn: '', uses: [{ zh: '父', clauseKey: 'x' }, { zh: '父亲', clauseKey: 'y' }, { zh: '父亲', clauseKey: 'w' }] }],
    ['B|1', { key: 'B|1', strong: 'H0002', lemma: 'b', glossEn: '', uses: [{ zh: '父亲', clauseKey: 'z' }] }],
  ]);
  const [sense] = wordRenderings(memory, { strong: 'H0001' });
  assert.deepEqual(sense.renderings.map((item) => [item.zh, item.clauses]), [['父亲', ['y', 'w']], ['父', ['x']]]);
  assert.deepEqual(sense.renderings[0].sharedWith?.map((item) => item.lemma), ['b']);
  assert.equal(wordRenderings(memory, { senseKey: 'B|1' }).length, 1);
  assert.equal(wordRenderings(memory, { senseKey: 'C|1' }).length, 0);
});

const seed: SeedClause = {
  seedId: 's', bcvFirst: BCV, bcvLast: BCV, parentSeedId: null, rule: null, role: null, attributive: false,
  predicateToken: id(2), subjectTokens: [id(3)], tokens: [id(1), id(2), id(3), id(4)],
};

test('主语检查：漏标、标错、主语被切走都拒绝，写 seedDiff 放行', () => {
  const run = (clauses: unknown[]) => checkClauseAnalysis(clauses, verses, [], [seed]).errors.map((e) => e.messages.join()).join();
  assert.match(run([clause('a', 1, 4)]), /没有填 subjectRange/);
  assert.match(run([clause('a', 1, 4, { subjectRange: id(4) })]), /不重叠/);
  assert.match(run([clause('a', 1, 2), clause('b', 3, 4, { type: 'nominal', verbRange: null })]), /切走/);
  assert.equal(run([clause('a', 1, 4, { subjectRange: id(3) })]), '');
  const overridden = checkClauseAnalysis([clause('a', 1, 4, { seedDiff: '此处 Macula 把表语标成了主语' })], verses, [], [seed]);
  assert.deepEqual(overridden.errors, []);
  assert.equal(overridden.accepted[0].status, 'needs-review');
  assert.equal(overridden.overrides.length, 1);
  assert.equal(overridden.accepted[0].reviewReasons?.length, 1);
  assert.doesNotMatch(overridden.accepted[0].reviewReasons![0], /seedDiff|[no]\d{11}/);
  // 人工改过的子句即是复核结论，不再降为 needs-review
  const human = checkClauseAnalysis([clause('a', 1, 4, { seedDiff: '人工复核：表语', sources: ['ai', 'human'] })], verses, [], [seed]);
  assert.equal(human.accepted[0].status, 'accepted');
  assert.equal(human.accepted[0].reviewReasons, undefined);
  // 主语包含谓词：写 seedDiff 也不放行
  assert.match(run([clause('a', 1, 4, { subjectRange: `${id(2)}-${id(3)}`, seedDiff: 'x' })]), /包含了谓词/);
});

test('不定式作主语：与谓词同句；分开切被拒（Macula 标 role s，或谓词是 δοκέω、δεῖ 等无人称动词），写 seedDiff 放行并待复核', () => {
  // 徒 15:25 ἔδοξεν ἡμῖν γενομένοις ὁμοθυμαδὸν πέμψαι ἄνδρας
  const NT = 44015025;
  const g = (n: number, morph: string, strong: string): Token => ({ ...token(n, morph, strong), id: `n${NT}${String(n).padStart(3, '0')}`, bcv: NT });
  const words = [g(1, 'V-AAI-3S', 'G1380'), g(2, 'P-1DP', 'G1473'), g(3, 'V-2ADP-DPM', 'G1096'), g(4, 'ADV', 'G3661'), g(5, 'V-AAN', 'G3992'), g(6, 'N-APM', 'G0435')];
  const w = (n: number) => words[n - 1].id;
  const verse = new Map([[NT, words]]);
  const seeds = (role: string | null, headStrong = 'G1380'): SeedClause[] => {
    words[0].strong = headStrong;
    return [
      { seedId: 'h', bcvFirst: NT, bcvLast: NT, parentSeedId: null, rule: 'ClCl2', role: null, attributive: false, predicateToken: w(1), subjectTokens: [], tokens: [w(1), w(2)] },
      { seedId: 'i', bcvFirst: NT, bcvLast: NT, parentSeedId: 'h', rule: 'V-O', role, attributive: false, predicateToken: w(5), subjectTokens: [], tokens: [w(5), w(6)] },
    ];
  };
  const nt = (sub: string, first: number, last: number, extra: Record<string, unknown> = {}) =>
    ({ id: `${NT}${sub}`, firstWordId: w(first), lastWordId: w(last), type: '', verbRange: null, ...extra });
  const split = [nt('a', 1, 2, { verbRange: w(1) }), nt('b', 3, 4, { verbRange: w(3), parentId: `${NT}a`, modifies: w(1) }), nt('c', 5, 6, { verbRange: w(5), parentId: `${NT}a`, modifies: w(1) })];
  const merged = [nt('a', 1, 6, { verbRange: w(1) }), nt('b', 3, 4, { verbRange: w(3), parentId: `${NT}a`, modifies: w(5) })];
  const run = (clauses: unknown[], s: SeedClause[]) => checkClauseAnalysis(clauses, verse, [], s).errors.map((e) => e.messages.join()).join();
  assert.match(run(split, seeds('s')), /πέμψαι|w5.*不定式作主语/);
  assert.match(run(split, seeds(null)), /不定式作主语/);
  assert.equal(run(merged, seeds('s')), '');
  // 谓词不是无人称动词、Macula 也没标主语（如目的不定式）：不查
  assert.equal(run(split, seeds('adv', 'G2064')), '');
  const overridden = checkClauseAnalysis([split[0], split[1], { ...split[2], seedDiff: '此处不定式表目的' }], verse, [], seeds('s'));
  assert.deepEqual(overridden.errors, []);
  assert.equal(overridden.accepted.find((c) => c.id === `${NT}c`)?.status, 'needs-review');
});

test('争议：ambiguous 子句须给 alternatives 与 note', () => {
  const ambiguous = new Map([
    ['1001001a', { analysis: [{ summary: '另一断句' }] }],
    ['1001001b', { analysis: [] }],
  ]);
  const base = [
    { clauseId: '1001001a', span: 1, text: '创造', renderings: [{ tokens: id(2), zh: '创造' }] },
    { clauseId: '1001001b', span: 1, text: '神大地', renderings: [{ tokens: id(3), zh: '神' }, { tokens: id(4), zh: '大地' }] },
  ];
  const bare = checkTranslations(base, clausesByVerse, verses, ambiguous).errors[0].messages.join();
  assert.match(bare, /alternatives 给出另一读法/);
  const handled = checkTranslations([
    { ...base[0], note: '取 a 读法，因 …', alternatives: [{ text: '另一译法', kind: 'punctuation', basis: '另一断句传统' }] },
    base[1],
  ], clausesByVerse, verses, ambiguous);
  assert.deepEqual(handled.errors, []);
  assert.equal(handled.accepted[0].alternatives.length, 1);
  assert.match(handled.accepted[0].formatted, /取 a 读法/);
  // 工作目录关闭争议：不查 ambiguous 与异文
  assert.deepEqual(checkTranslations(base, clausesByVerse, verses, ambiguous, { disputes: false }).errors, []);
});

test('子句 id 的前导零在提交时去掉', () => {
  const parsed = SubmittedClauseSchema.parse({ id: '09009011a', firstWordId: 'o090090110011', lastWordId: 'o090090110011', parentId: '09009011b' });
  assert.equal(parsed.id, '9009011a');
  assert.equal(parsed.parentId, '9009011b');
  assert.equal(SubmittedTranslationSchema.parse({ clauseId: '09009011a' }).clauseId, '9009011a');
  assert.equal(SubmittedClauseSchema.parse({ id: '1001001a', firstWordId: 'x', lastWordId: 'x' }).id, '1001001a');
});

test('合并子句的分行符：字面的 \\n 还原成换行（text 与 alternatives）', () => {
  const parsed = SubmittedTranslationSchema.parse({
    clauseId: '1001001a', text: '来到\\n通往城里的那扇铁门，',
    alternatives: [{ text: '甲，\\r\\n乙', kind: 'syntax', basis: 'x' }],
  });
  assert.equal(parsed.text, '来到\n通往城里的那扇铁门，');
  assert.equal(parsed.alternatives[0].text, '甲，\n乙');
  assert.equal(SubmittedTranslationSchema.parse({ clauseId: '1001001a', text: '甲，\n乙' }).text, '甲，\n乙');
  assert.equal(SubmittedTranslationSchema.safeParse({ clauseId: '1001001a', alternatives: [{ text: '', kind: 'syntax', basis: 'x' }] }).success, false);
});

test('补词：[ ] 拆成补词段，renderings 按去掉括号的译文定位；supplied 写进补词说明', () => {
  const result = checkTranslations([
    { clauseId: '1001001a', span: 1, text: '[他]创造', renderings: [{ tokens: id(2), zh: '创造' }], supplied: [{ text: '他', note: '原文只有动词' }] },
    { clauseId: '1001001b', span: 1, text: '神[和]大地', renderings: [{ tokens: id(3), zh: '神' }, { tokens: id(4), zh: '大地' }] },
  ], clausesByVerse, verses);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(JSON.parse(result.accepted[0].formatted), [{ text: '他', styleName: 'added', note: '原文只有动词' }, { text: '创造' }]);
  assert.deepEqual(result.accepted[1].renderings.map((rendering) => rendering.at), [0, 2]);
  const unpaired = checkTranslations([
    { clauseId: '1001001a', span: 1, text: '[他创造', renderings: [{ tokens: id(2), zh: '创造' }] },
    { clauseId: '1001001b', span: 1, text: '神大地', renderings: [{ tokens: id(3), zh: '神' }, { tokens: id(4), zh: '大地' }] },
  ], clausesByVerse, verses);
  assert.match(unpaired.errors[0].messages.join(), /不成对/);
});

test('合并理由：span>1 须写 merge；reorder 却各行顺序同原文的拒绝；constituent 须写 log（旧的写 note 也收）；编辑器提交不查', () => {
  const submit = (first: Record<string, unknown>, options = {}) => checkTranslations([
    { clauseId: '1001001a', span: 2, renderings: allRendered, ...first },
    { clauseId: '1001001b', span: 0, text: '' },
  ], clausesByVerse, verses, new Map(), options).errors.flatMap((error) => error.messages).join();
  // 两行与 a、b 一一对应，顺序同原文
  const inOrder = { text: '创造了，\n神和大地' };
  assert.match(submit(inOrder), /要写 merge/);
  assert.match(submit({ ...inOrder, merge: 'reorder' }), /没有调换语序/);
  assert.match(submit({ ...inOrder, merge: 'constituent' }), /log 写明/);
  assert.equal(submit({ ...inOrder, merge: 'constituent', log: '切在动词与宾语之间' }), '');
  assert.equal(submit({ ...inOrder, merge: 'constituent', note: '切在动词与宾语之间' }), '');
  // b 的词挪到了第一行：确实调换了语序
  assert.equal(submit({ text: '神创造了\n大地', merge: 'reorder' }), '');
  assert.equal(submit(inOrder, { saved: true }), '');
});

test('∅ 须写 log（写 note 也收）；〚 〛 可用', () => {
  const messages = checkTranslations([
    { clauseId: '1001001a', span: 1, text: '[他]创造', renderings: [{ tokens: id(2), zh: '创造' }] },
    { clauseId: '1001001b', span: 1, text: '〚神大地〛', renderings: [{ tokens: id(3), zh: '神' }, { tokens: id(4), zh: '∅' }] },
  ], clausesByVerse, verses).errors[0].messages;
  assert.equal(messages.length, 1);
  assert.match(messages[0], /∅）时必须写 log/);
});

test('关联读法：分析只标一句时提示；成组的读法在译文里每句都要有同组的 alternative', () => {
  const lone = checkClauseAnalysis([
    clause('a', 1, 2, { status: 'ambiguous', alternatives: [{ summary: '吩咐对方', reading: 'R1' }] }),
    clause('b', 3, 4, { type: 'nominal', verbRange: null }),
  ], verses, []);
  assert.match(lone.readingWarnings.join(), /R1 在本章只出现在 1001001a/);
  const paired = checkClauseAnalysis([
    clause('a', 1, 2, { status: 'ambiguous', alternatives: [{ summary: '吩咐对方', reading: 'R1' }] }),
    clause('b', 3, 4, { type: 'nominal', verbRange: null, status: 'ambiguous', alternatives: [{ summary: '指日后新生的', reading: 'R1' }] }),
  ], verses, []);
  assert.deepEqual(paired.readingWarnings, []);

  const grouped = new Map([[BCV, entities.map((entity) => ({ ...entity, status: 'ambiguous' as const, alternatives: [{ summary: 'x', reading: 'R1' }] }))]]);
  const base = [
    { clauseId: '1001001a', span: 1, text: '创造', renderings: [{ tokens: id(2), zh: '创造' }], note: '主读法' },
    { clauseId: '1001001b', span: 1, text: '神大地', renderings: [{ tokens: id(3), zh: '神' }, { tokens: id(4), zh: '大地' }], note: '主读法' },
  ];
  const ungrouped = checkTranslations([
    { ...base[0], alternatives: [{ text: '你创造', kind: 'syntax', basis: 'b', reading: 'R1' }] },
    { ...base[1], alternatives: [{ text: '日后的大地', kind: 'syntax', basis: 'b' }] },
  ], grouped, verses);
  assert.match(ungrouped.errors[0].messages.join(), /1001001b: 子句分析的关联读法 R1 涉及 1001001a、1001001b/);
  const ok = checkTranslations([
    { ...base[0], alternatives: [{ text: '你创造', kind: 'syntax', basis: 'b', reading: 'R1' }] },
    { ...base[1], alternatives: [{ text: '日后的大地', kind: 'syntax', basis: 'b', reading: 'R1' }] },
  ], grouped, verses);
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.accepted[1].alternatives[0].reading, 'R1');
  // 译文里新起的组只标一句：提示，不拦
  const fresh = checkTranslations([
    { ...base[0], alternatives: [{ text: '你创造', kind: 'syntax', basis: 'b', reading: 'R1' }] },
    { ...base[1], alternatives: [{ text: '日后的大地', kind: 'syntax', basis: 'b', reading: 'R1' }, { text: '大地', kind: 'lexical', basis: 'b', reading: 'R2' }] },
  ], grouped, verses);
  assert.deepEqual(fresh.errors, []);
  assert.match(fresh.readingWarnings.join(), /R2 在本次提交里只出现在 1001001b/);
});

test('逻辑关系：target 要在本章找得到、首尾有序、不含本句；relation 只能取列表里的', () => {
  const run = (logic: unknown) => checkClauseAnalysis([
    clause('a', 1, 2),
    clause('b', 3, 4, { type: 'nominal', verbRange: null, parentId: '1001001a', logic }),
  ], verses, []);
  const ok = run({ relation: 'cause', target: '1001001a', note: '整段请求的理由' });
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.accepted[1].logic, { relation: 'cause', target: '1001001a', note: '整段请求的理由' });
  assert.equal(ok.accepted[0].logic, undefined);
  assert.match(run({ relation: 'cause', target: '1001001c' }).errors[0].messages.join(), /1001001c 在本章找不到/);
  assert.match(run({ relation: 'cause', target: '1001001b-1001001a' }).errors[0].messages.join(), /首尾颠倒/);
  assert.match(run({ relation: 'cause', target: '1001001a-1001001b' }).errors[0].messages.join(), /不能包含本句/);
  assert.throws(() => run({ relation: 'because', target: '1001001a' }), /logic\.relation 只能是/);
});

test('段首：节中分段（1b 起新段、带小标题）——前句要收住，标题可给可不给，非段首不给，span=0 不能作段首', () => {
  const rendered = (a: string, b: string) => [
    { clauseId: '1001001a', span: 1, text: a, renderings: [{ tokens: id(2), zh: '创造' }] },
    { clauseId: '1001001b', span: 1, text: b, renderings: [{ tokens: id(3), zh: '神' }, { tokens: id(4), zh: '大地' }], paraTitle: '神造大地' },
  ];
  const withHeading = new Map([['1001001b', { heading: 'God Makes the Earth', tokenId: id(3), exact: true }]]);
  const ok = checkTranslations(rendered('他创造了。', '神与大地'), clausesByVerse, verses, undefined, { paragraphs: withHeading });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.accepted[0].paraTitle, null);
  assert.equal(ok.accepted[1].paraTitle, JSON.stringify([{ text: '神造大地' }]));

  assert.match(checkTranslations(rendered('他创造了，', '神与大地'), clausesByVerse, verses, undefined, { paragraphs: withHeading }).errors[0].messages.join(), /收住句子/);
  const noTitle = rendered('他创造了。', '神与大地').map((item) => ({ ...item, paraTitle: null }));
  const untitledOk = checkTranslations(noTitle, clausesByVerse, verses, undefined, { paragraphs: withHeading });
  assert.deepEqual(untitledOk.errors, []);
  assert.equal(untitledOk.accepted[1].paraTitle, '[]');
  const titleOnA = [{ ...rendered('他创造了。', '神与大地')[0], paraTitle: '起初' }, rendered('他创造了。', '神与大地')[1]];
  assert.match(checkTranslations(titleOnA, clausesByVerse, verses, undefined, { paragraphs: withHeading }).errors[0].messages.join(), /不是段首/);

  // 分段数据里没有标题的段首：没给存 "[]"，给了照收
  const untitled = new Map([['1001001b', { heading: null, tokenId: id(3), exact: true }]]);
  const plain = rendered('他创造了。', '神与大地').map((item) => ({ ...item, paraTitle: null }));
  assert.equal(checkTranslations(plain, clausesByVerse, verses, undefined, { paragraphs: untitled }).accepted[1].paraTitle, '[]');
  assert.equal(checkTranslations(rendered('他创造了。', '神与大地'), clausesByVerse, verses, undefined, { paragraphs: untitled }).accepted[1].paraTitle, JSON.stringify([{ text: '神造大地' }]));

  // 合并跨过段首
  const merged = [
    { clauseId: '1001001a', span: 2, merge: 'reorder', text: '神创造了大地', renderings: allRendered },
    { clauseId: '1001001b', span: 0, text: '' },
  ];
  assert.match(checkTranslations(merged, clausesByVerse, verses, undefined, { paragraphs: untitled }).errors[0].messages.join(), /span=0/);
});

test('段首：没有分段数据时 paraTitle 照旧可选；只查通用规则', () => {
  const items = [
    { clauseId: '1001001a', span: 1, text: '他创造了。', renderings: [{ tokens: id(2), zh: '创造' }], paraTitle: '起初' },
    { clauseId: '1001001b', span: 1, text: '神与大地', renderings: [{ tokens: id(3), zh: '神' }, { tokens: id(4), zh: '大地' }] },
  ];
  const result = checkTranslations(items, clausesByVerse, verses);
  assert.deepEqual(result.errors, []);
  assert.equal(result.accepted[0].paraTitle, JSON.stringify([{ text: '起初' }]));
  assert.equal(result.accepted[1].paraTitle, null);
  const comma = [{ ...items[0], text: '他创造了，', paraTitle: null }, { ...items[1], paraTitle: '新段' }];
  assert.match(checkTranslations(comma, clausesByVerse, verses).errors[0].messages.join(), /收住句子/);
});

test('parentId / modifies 写成字符串 "null" 按 null 处理（尼 10:29 曾因此整批退回）', () => {
  const result = checkClauseAnalysis([clause('a', 1, 4, { subjectRange: id(3), parentId: 'null', modifies: 'None' })], verses, []);
  assert.deepEqual(result.errors, []);
  assert.equal(result.accepted[0].parentId, null);
  assert.equal(result.accepted[0].modifies, null);
});

test('主语检查：主语末尾的 אֲשֶׁר / 冠词按规则归入挂在本句下的从句，不算切走（尼 2:10、4:12、5:2）', () => {
  // 动词 名词 אֲשֶׁר 动词：Macula 主语是「名词 אֲשֶׁר」，אֲשֶׁר 归入后面的关系从句
  const words = [token(1, 'HVqp3ms', 'H1254A'), token(2, 'HNcmpa', 'H0430G'), token(3, 'HTr', 'H0834A'), token(4, 'HVqp3ms', 'H6213A')];
  const verse = new Map([[BCV, words]]);
  const w = (n: number) => words[n - 1].id;
  const seedOf = (subject: string[]): SeedClause => ({ seedId: 's', bcvFirst: BCV, bcvLast: BCV, parentSeedId: null, rule: null, role: null, attributive: false, predicateToken: w(1), subjectTokens: subject, tokens: words.map((t) => t.id) });
  const main = { id: `${BCV}a`, firstWordId: w(1), lastWordId: w(2), type: 'qatal', verbRange: w(1), subjectRange: w(2) };
  const relative = { id: `${BCV}b`, firstWordId: w(3), lastWordId: w(4), type: 'qatal', verbRange: w(4), parentId: `${BCV}a`, modifies: w(2) };
  const result = checkClauseAnalysis([main, relative], verse, [], [seedOf([w(2), w(3)])]);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.overrides, []);
  // 无先行词关系从句作主语：主语只有 אֲשֶׁר
  const headless = checkClauseAnalysis([{ ...main, subjectRange: null }, relative], verse, [], [seedOf([w(3)])]);
  assert.deepEqual(headless.errors, []);
  // 从句没挂在本句下：仍报切走
  const detached = checkClauseAnalysis([main, { ...relative, parentId: null, modifies: null }], verse, [], [seedOf([w(2), w(3)])]);
  assert.match(detached.errors.map((e) => e.messages.join()).join(), /切走/);
  // 切走的是实词：仍报
  const cut = checkClauseAnalysis([main, relative], verse, [], [seedOf([w(2), w(3), w(4)])]);
  assert.match(cut.errors.map((e) => e.messages.join()).join(), /切走/);
});

test('占位值试探：数组里不是对象时给出一条带示例的报错', () => {
  assert.throws(() => checkTranslations([true, false], new Map(), verses), /第 1 条译文是 true，不是对象.*clauseId.*不要用占位值试探/s);
  assert.throws(() => checkClauseAnalysis([16005001], verses, []), /第 1 条子句是 16005001，不是对象/);
});

test('同一义项：被动 / 使动前缀、只差一两个字的包含关系算同一译法；数词、系动词、既有 ∅ 不报', () => {
  assert.ok(sameRendering('被听见', '听见'));
  assert.ok(sameRendering('使起誓', '起誓'));
  assert.ok(sameRendering('天上', '天'));
  assert.ok(sameRendering('在旁边', '旁边'));
  assert.ok(!sameRendering('没有', '不是'));
  assert.ok(!sameRendering('进去', '进入'));
  assert.ok(!sameRendering('百分之一', '百'));
  const history = (strong: string, uses: string[]): [string, SenseHistory] => [`${strong}|S1`, { key: `${strong}|S1`, strong, lemma: '', glossEn: '', uses: uses.map((zh) => ({ zh, clauseKey: '1001002a' })) }];
  const noun = { ...tokens[3], strong: 'H8064', sense: 'S1' };
  const run = (tok: Token, memory: RenderingMemory, zh: string) => checkRenderings({ renderings: [{ tokens: tok.id, zh }] }, [tokens[0], tokens[1], tokens[2], tok], '尼希米记', [], memory);
  assert.deepEqual(run(noun, new Map([history('H8064', ['天'])]), '天上'), []);
  assert.equal(run(noun, new Map([history('H8064', ['不是'])]), '没有').length, 1);
  const numeral = { ...tokens[3], strong: 'H0505', morph: 'HAcmda', glossEn: 'two thousand', sense: 'S1' };
  // 本库把 נֶגֶד 也标成 HAc，照样查
  const before = { ...tokens[3], strong: 'H5048', morph: 'HAcmsc', glossEn: 'in front', sense: 'S1' };
  assert.equal(run(before, new Map([history('H5048', ['对面'])]), '前面').length, 1);
  assert.deepEqual(run(numeral, new Map([history('H0505', ['一千'])]), '二千'), []);
  const be = { ...tokens[3], strong: 'H1961', morph: 'HVqp1cp', sense: 'S1' };
  assert.deepEqual(run(be, new Map([history('H1961', ['∅', '∅', '在'])]), '成为'), []);
  const plain = { ...tokens[3], strong: 'H3820A', sense: 'S1' };
  assert.deepEqual(run(plain, new Map([history('H3820A', ['∅'])]), '心'), []);
});

test('撞名：真数词不算；本库标成 HAc 的副词、介词（בֵּין、נֶגֶד）照样算', () => {
  const thousand = { strong: 'H0505G', lemma: 'אֶלֶף', morph: 'HAcbda', glossEn: 'two thousand' };
  const between = { strong: 'H0996G', lemma: 'בַּיִן', morph: 'HAcmsc', glossEn: 'between' };
  const front = { strong: 'H5048', lemma: 'נֶגֶד', morph: 'HAcmsc', glossEn: 'in front' };
  const face = { strong: 'H6440', lemma: 'פָּנֶה', morph: 'HNcbpc', glossEn: 'face' };
  assert.ok(!isCollision(thousand, face));
  assert.ok(isCollision(front, face));
  assert.ok(isCollision(between, face));
});

test('希腊文复合词去掉介词前缀算同根；趋向补语「来 / 去」不改译法', () => {
  assert.ok(sameRoot('βάλλω', 'ἐπιβάλλω'));
  assert.ok(sameRoot('δέχομαι', 'παραδέχομαι'));
  assert.ok(sameRoot('ἐκβάλλω', 'ἐπιβάλλω'));
  assert.ok(sameRoot('συνάγω', 'ἐπισυνάγω'));
  assert.ok(!sameRoot('ὑπάρχω', 'ἔχω'));
  assert.ok(!sameRoot('διατάσσω', 'κελεύω'));
  assert.ok(!sameRoot('ἐντολή', 'τολμάω'));
  assert.ok(!sameRoot('ἄγω', 'φέρω'));
  assert.ok(sameRendering('赶出去', '赶出'));
  assert.ok(sameRendering('带进来', '带进'));
  assert.ok(!sameRendering('来', '去'));
});

test('短注 brief：存进整句与该词；太长、带括号的拒绝', () => {
  const submit = (brief: string, word?: string) => checkTranslations([
    { clauseId: '1001001a', span: 1, text: '[他]创造', brief, renderings: [{ tokens: id(2), zh: '创造', ...(word ? { brief: word } : {}) }] },
    { clauseId: '1001001b', span: 1, text: '神大地', renderings: [{ tokens: id(3), zh: '神' }, { tokens: id(4), zh: '大地' }] },
  ], clausesByVerse, verses);
  const ok = submit('指从无到有', '指造出');
  assert.deepEqual(ok.errors, []);
  assert.match(ok.accepted[0].formatted, /"brief":"指从无到有"/);
  assert.equal(ok.accepted[0].renderings[0].brief, '指造出');
  assert.match(submit('（指造出）').errors[0].messages.join(), /括号/);
  assert.match(submit('', '造'.repeat(16)).errors[0].messages.join(), /超过/);
});
