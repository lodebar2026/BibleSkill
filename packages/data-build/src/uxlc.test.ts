import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TokenRow, VariantRow } from './stepbible.js';
import { afterOf, applyUxlc, parseUxlcVerse, uxlcParagraphBreaks } from './uxlc.js';

let ord = 0;
function token(id: string, ref: string, surface: string, after: string, extra: Partial<TokenRow> = {}): TokenRow {
  return {
    id, ref, bcv: 1001001, ord: ord++, surface, after, translit: '', lemma: '', strong: 'H0001', morph: 'HNcmsa', glossEn: '',
    glossZh: null, sense: null, editions: null, textType: 'L', variantNote: null, significant: false, naBracket: false, qere: false, ketiv: null,
    speechStart: false, naSigns: null, altPunct: null, maculaBcv: 1001001, ...extra,
  };
}

function run(tokens: TokenRow[], text: string, reviewed = [] as Parameters<typeof applyUxlc>[4]) {
  const report: string[] = [];
  const variants: VariantRow[] = [];
  const xml = text.startsWith('<') ? text : text.split(' ').map((word) => `<w>${word}</w>`).join('');
  const verses = new Map([[1001001, parseUxlcVerse(xml)]]);
  const result = applyUxlc(tokens, verses, (kind, ref, detail) => report.push(`${kind} ${ref} ${detail}`), (row) => variants.push(row), reviewed);
  return { ...result, report: report.filter((line) => !line.startsWith('ot-uxlc ')), variants };
}

test('parseUxlcVerse：取 <w> 与读型 <q>，跳过写型 <k> 与注记，记下 פ / ס 的位置', () => {
  const verse = parseUxlcVerse(`
    <w>עַל־</w><w>פְּנֵ֥י</w>
    <k>אהלה<x>y</x></k><q>אָהֳלֽוֹ׃</q>
    <pe/>`);
  assert.equal(verse.text, 'עַל־פְּנֵ֥י אָהֳלֽוֹ׃');
  assert.deepEqual(verse.breaks, [{ kind: 'פ', letters: 9 }]);
  assert.deepEqual(verse.ketivQere, [{ from: 5, to: 9, ketiv: 'אהלה' }]);
  assert.deepEqual(uxlcParagraphBreaks(new Map([[1009021, verse]])), [{ book: 1, chapter: 9, verse: 21, letters: 9 }]);
});

test('afterOf：maqaf 不加空格，sof pasuq、段落标记后补空格', () => {
  assert.equal(afterOf(''), '');
  assert.equal(afterOf(' '), ' ');
  assert.equal(afterOf('־'), '־');
  assert.equal(afterOf('׃'), '׃ ');
  assert.equal(afterOf('׃ פ'), '׃ פ ');
  assert.equal(afterOf(' ס'), ' ס ');
});

test('辅音相同：词形换成 UXLC 的（元音、重音、语素切分照 TAHOT 的切点）', () => {
  const tokens = [
    token('o010020080051', 'Gen.2.8#05=L', 'בְ', ''),
    token('o010020080052', 'Gen.2.8#05=L', 'עֵ֖דֶן', '׃ '),
  ];
  const { tokens: out, report } = run(tokens, 'בְּעֵ֖דֶן׃');
  assert.deepEqual(out.map((row) => [row.surface, row.after]), [['בְּ', ''], ['עֵ֖דֶן', '׃ ']]);
  assert.deepEqual(report, []);
});

test('分词不同：UXLC 连写的两个词前一个 after 为空，节末补空格', () => {
  const tokens = [
    token('o040120090011', 'Num.12.9#01=L', 'וַ', ''),
    token('o040120090012', 'Num.12.9#01=L', 'יִּֽחַר', ' '),
    token('o040120090021', 'Num.12.9#02=L', 'אַ֧ף', ' '),
  ];
  const { tokens: out } = run(tokens, 'וַיִּֽחַרְאַ֧ף');
  assert.deepEqual(out.map((row) => [row.surface, row.after]), [['וַ', ''], ['יִּֽחַרְ', ''], ['אַ֧ף', ' ']]);
});

test('TAHOT 写进 after 的后半个词也对上（创 14:17）', () => {
  const tokens = [token('o010140170091', 'Gen.14.17#09=L', 'כְּדָרְ', '־לָעֹ֔מֶר ')];
  const { tokens: out, report } = run(tokens, 'כְּדָר־לָעֹ֔מֶר');
  assert.deepEqual(out.map((row) => [row.surface, row.after]), [['כְּדָר־לָעֹ֔מֶר', ' ']]);
  assert.deepEqual(report, []);
});

test('辅音不同：不在清单里的保留 TAHOT 并记 report；在清单里的照 UXLC，TAHOT 记进 variantNote', () => {
  const make = () => [
    token('o010090210071', 'Gen.9.21#07=L', 'אָהֳלֽ', ''),
    token('o010090210072', 'Gen.9.21#07=L', 'וֹ', '׃ '),
  ];
  const kept = run(make(), 'אָהֳלֹֽה׃');
  assert.deepEqual(kept.tokens.map((row) => row.surface), ['אָהֳלֽ', 'וֹ']);
  assert.match(kept.report[0], /^ot-uxlc-unreviewed Gen\.9\.21#07 辅音不同：UXLC אהלה \/ TAHOT אהלו/u);

  const changed = run(make(), 'אָהֳלֹֽה׃', [{ word: 'Gen.9.21#07', uxlc: 'אהלה', tahot: 'אהלו' }]);
  assert.deepEqual(changed.tokens.map((row) => [row.surface, row.after]), [['אָהֳלֹֽ', ''], ['ה', '׃ ']]);
  assert.equal(changed.tokens[1].variantNote, 'TAHOT 作 אָהֳלֽוֹ');
  assert.deepEqual(changed.report, []);
});

test('清单：去掉语素、改 Strong、整词移进异文表', () => {
  const tokens = [
    token('o070190130031', 'Jdg.19.13#03=L', 'לְכָ֥', ''),
    token('o070190130032', 'Jdg.19.13#03=L', 'ה', ' '),
    token('o070190130041', 'Jdg.19.13#04=L', 'אִם', '־'),
    token('o070190130051', 'Jdg.19.13#05=L', 'בְּ', ''),
    token('o070190130052', 'Jdg.19.13#05=L', 'בֹ֨א', ' '),
  ];
  const { tokens: out, variants, report } = run(tokens, 'לְךָ֥ כְּבֹ֨א', [
    { word: 'Jdg.19.13#03', uxlc: 'לך', tahot: 'לכה', drop: [2] },
    { word: 'Jdg.19.13#04', uxlc: '', tahot: 'אם', drop: 'word', significant: true },
    { word: 'Jdg.19.13#05', uxlc: 'כבא', tahot: 'בבא', strong: { 1: 'H9004' }, lemma: { 1: 'כ' } },
  ]);
  assert.deepEqual(out.map((row) => [row.id, row.surface, row.after, row.strong]), [
    ['o070190130031', 'לְךָ֥', ' ', 'H0001'],
    ['o070190130051', 'כְּ', '', 'H9004'],
    ['o070190130052', 'בֹ֨א', ' ', 'H0001'],
  ]);
  assert.equal(out[1].lemma, 'כ');
  assert.deepEqual(variants.map((row) => [row.surface, row.posId, row.significant, row.editions]), [['אִם', 'o070190130041', true, 'TAHOT']]);
  assert.deepEqual(report, []);
});

test('parseUxlcVerse：一个写型对两个读型、有读无写、有写无读', () => {
  const verse = parseUxlcVerse('<w>לֵאָ֖ה</w><k>בגד</k><q>בָּ֣א</q><q>גָ֑ד</q><w>אִ֔ישׁ</w><q>אִם</q><w>יָ֑ד</w><k>הוא</k><w>לֹא׃</w>');
  assert.deepEqual(verse.ketivQere, [
    { from: 3, to: 7, ketiv: 'בגד' },
    { from: 10, to: 12, ketiv: '' },
    { from: 14, to: 14, ketiv: 'הוא' },
  ]);
});

test('读型、写型：按 UXLC 标在词上，写型记在读型的末语素', () => {
  const tokens = [
    token('o010300110021', 'Gen.30.11#02=L', 'לֵאָ֖ה', ' '),
    token('o010300110031', 'Gen.30.11#03=Q(K)', 'בָּ֣א', '', { qere: true }),
    token('o010300110032', 'Gen.30.11#03=Q(K)', 'גָ֑ד', ' ', { qere: true, ketiv: 'בְּגָד' }),
    token('o010300110041', 'Gen.30.11#04=L', 'יָ֑ד', ' ', { qere: true }),
  ];
  const { tokens: out } = run(tokens, '<w>לֵאָ֖ה</w><k>בגד</k><q>בָּ֣א</q><q>גָ֑ד</q><w>יָ֑ד׃</w><k>הוא</k>');
  assert.deepEqual(out.map((row) => [row.qere, row.ketiv]), [[false, null], [true, null], [true, 'בגד'], [false, 'הוא']]);
});
