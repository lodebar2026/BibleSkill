import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GlossaryEntrySchema, verbStem, type GlossaryEntry, type Token } from '@bs/core';
import { addUses, buildConsistencyReport, checkRenderings, glossaryFor, takenRenderings, textUses, usageKey, type RenderingMemory } from './consistency.js';

// 创 30:38–41 יָחַם：38 节 Qal、41 节 Piel
function token(bcv: number, word: number, morph: string, strong = 'H3179', sense: string | null = null): Token {
  return {
    id: `o0${bcv}${String(word).padStart(3, '0')}1`, ref: `Gen.${bcv}#${word}`, bcv, ord: word - 1,
    surface: `w${word}`, after: ' ', translit: '', lemma: 'יחם', strong, morph, glossEn: 'be in heat',
    glossZh: null, sense, editions: null, textType: 'L', variantNote: null, significant: false, naBracket: false, qere: false, ketiv: null, speechStart: false,
  };
}

const qal = token(1030038, 5, 'HVqi3fp');
const piel = token(1030041, 5, 'HVpc');
const hophal = token(1030041, 6, 'HVHp3ms', 'H7725');
const hiphil = token(1030039, 6, 'HVhcc', 'H7725');

function memoryOf(...uses: Array<[Token, string, string?]>): RenderingMemory {
  return addUses(new Map(), uses.map(([tok, zh, note]) => ({ token: tok, use: { zh, clauseKey: `${tok.bcv}a`, note } })));
}

const check = (tok: Token, zh: string, memory: RenderingMemory, glossary: GlossaryEntry[] = [], note?: string) =>
  checkRenderings({ renderings: [{ tokens: tok.id, zh, note }] }, [tok], '创世记', glossary, memory);

const entry = (fields: Partial<GlossaryEntry>): GlossaryEntry => GlossaryEntrySchema.parse({
  strong: 'H3179', senseKey: null, lemma: '', zh: '交配', level: 'preferred', note: '', scope: 'all', version: 0, ...fields,
});

test('词干：希伯来、亚兰文各按自己的代码', () => {
  assert.equal(verbStem('HVpi3ms'), 'piel');
  assert.equal(verbStem('HVHp3ms'), 'hophal');
  assert.equal(verbStem('AVhp3ms'), 'haphel');
  assert.equal(verbStem('AVep3ms'), 'shaphel');
  assert.equal(verbStem('HNcmsa'), null);
  assert.equal(usageKey(piel), 'H3179@piel');
  assert.equal(usageKey(token(1030041, 7, 'HNcmsa', 'H1234', 'S1')), 'H1234|S1');
});

test('一致性按词干分组：Piel 不和 Qal 的既有译法比', () => {
  const memory = memoryOf([token(1029001, 1, 'HVqi3fp'), '交配']);
  // 不在附近，Piel 没有自己的既有译法，“使…交配”不报一词多译
  assert.deepEqual(check(piel, '使交配', memory), []);
  // Piel 自己有既有译法时照查
  const withPiel = memoryOf([token(1029001, 2, 'HVpc'), '使交配']);
  assert.equal(check(piel, '受孕', withPiel).length, 1);
});

test('同根异词干同译：附近几节同译报 warning；note、被动配对、术语表词干条目、远处的都不报', () => {
  const memory = memoryOf([qal, '交配']);
  const issues = check(piel, '交配', memory);
  assert.equal(issues.length, 1);
  assert.match(issues[0].message, /piel.*qal/);
  // 「使…交配」与「交配」算不同
  assert.deepEqual(check(piel, '使交配', memory), []);
  assert.deepEqual(check(piel, '交配', memory, [], '词典两词干同义'), []);
  assert.deepEqual(check(piel, '交配', memory, [entry({ stem: 'piel' })]), []);
  assert.deepEqual(check(piel, '交配', memoryOf([token(1030020, 5, 'HVqi3fp'), '交配'])), []);
  // 一主动一被动不报：Hiphil / Hophal「归还」，Piel / Qal 被动分词「祝福」；两个都是被动的照查
  assert.deepEqual(check(hophal, '归还', memoryOf([hiphil, '归还'])), []);
  assert.deepEqual(check(token(1024035, 1, 'HVpp3ms', 'H1288'), '祝福', memoryOf([token(1024031, 1, 'HVqsmsa', 'H1288'), '祝福'])), []);
  assert.equal(check(token(1030042, 1, 'HVqsmpa', 'H7194'), '健壮', memoryOf([token(1030041, 1, 'HVPrfpa', 'H7194'), '健壮'])).length, 1);
  // 本库 חוה 时标 Hithpael 时标 Hishtaphel，算同一词干
  assert.deepEqual(check(token(1037009, 1, 'HVtrmpa', 'H7812'), '下拜', memoryOf([token(1037007, 1, 'HVvi3fp', 'H7812'), '下拜'])), []);
});

test('同根异词干同译：同批提交的别的子句也算', () => {
  const batch = addUses(new Map(), textUses([{ bcv: qal.bcv, sub: 'a', renderings: [{ tokens: qal.id, zh: '交配' }] }], () => [qal]));
  const issues = checkRenderings({ renderings: [{ tokens: piel.id, zh: '交配' }] }, [piel], '创世记', [], new Map(), undefined, batch);
  assert.equal(issues.length, 1);
});

test('术语表词干条目：只对该词干生效，且优先于普通条目', () => {
  const glossary = [entry({}), entry({ stem: 'piel', zh: '使…交配' })];
  assert.equal(glossaryFor(piel, '创世记', glossary)?.zh, '使…交配');
  assert.equal(glossaryFor(qal, '创世记', glossary)?.zh, '交配');
  assert.equal(glossaryFor(qal, '创世记', [entry({ stem: 'piel' })]), undefined);
  assert.throws(() => entry({ stem: 'pi' }));
});

test('一致性报告：同一词不同词干分列', () => {
  const report = buildConsistencyReport(memoryOf([qal, '交配'], [token(1030039, 5, 'HVqi3fp'), '配合'], [piel, '使交配']));
  assert.equal(report.oneToMany.length, 1);
  assert.equal(report.oneToMany[0].stem, 'qal');
});

test('预先提醒撞名：与提交时的检查一致，自己用过的译法不提', () => {
  const city = { ...token(1030041, 8, 'HNcfsa', 'H5892'), lemma: 'עיר' };
  const town = { ...token(1030038, 8, 'HNcfsa', 'H7151'), lemma: 'קריה' };
  const memory = memoryOf([town, '城']);
  assert.equal(takenRenderings(memory)(city, ['城', '城镇']), '城＝קריה');
  assert.equal(check(city, '城', memory).length, 1);
  assert.equal(takenRenderings(memory)(town, ['城']), undefined);
  assert.equal(takenRenderings(memoryOf([town, '城'], [city, '城']))(city, ['城']), undefined);
});
