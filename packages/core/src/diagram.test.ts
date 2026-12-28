import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SyntaxNode, Token, TokenSyntax } from './db.js';
import { PAUSE_COORD, PAUSE_EMBED, PAUSE_FORCED, PAUSE_JOINED, buildDiagram, chipPauses, cognateInfinitive, greekMorph, hebrewStem, hebrewVerb, logicOf, rangeLabel, readableIds } from './diagram.js';
import { parseScriptureRange } from './ref.js';
import type { ClauseEntity, ClauseText } from './schemas.js';

const ALL = 'NA28+NA27+Tyn+SBL+WH+Treg+TR+Byz';

function token(word: number, surface: string, morph: string, extra: Partial<Token> = {}): Token {
  return {
    id: `n44007018${String(word).padStart(3, '0')}`, ref: '', bcv: 44007018, ord: word - 1, surface, after: ' ', translit: '',
    lemma: surface, strong: 'G0001', morph, glossEn: surface, glossZh: null, sense: null, editions: ALL, textType: 'NKO',
    variantNote: null, significant: false, naBracket: false, qere: false, ketiv: null, speechStart: false, ...extra,
  };
}

// 徒 7:18：ἄχρι οὗ ἀνέστη βασιλεὺς ἕτερος ἐπ᾽ Αἴγυπτον, ὃς οὐκ ᾔδει τὸν Ἰωσήφ.
const TOKENS = [
  token(1, 'ἄχρι', 'PREP'), token(2, 'οὗ', 'R-GSM'), token(3, 'ἀνέστη', 'V-2AAI-3S'), token(4, 'βασιλεὺς', 'N-NSM'),
  token(5, 'ἕτερος', 'A-NSM'), token(6, 'ἐπ', 'PREP', { editions: 'NA28+NA27+Tyn+SBL+WH+Treg' }), token(7, 'Αἴγυπτον', 'N-ASF-L', { after: ', ' }),
  token(8, 'ὃς', 'R-NSM'), token(9, 'οὐκ', 'PRT-N'), token(10, 'ᾔδει', 'V-2LAI-3S'), token(11, 'τὸν', 'T-ASM'),
  token(12, 'Ἰωσήφ', 'N-ASM-P', { after: '. ', significant: false, variantNote: 'Tyn: Ἰωσήφ ;' }),
];

function clause(id: string, first: number, last: number, extra: Partial<ClauseEntity> = {}): ClauseEntity {
  const word = (n: number) => `n44007018${String(n).padStart(3, '0')}`;
  return {
    id, type: '', parentId: null, modifies: null, firstWordId: word(first), lastWordId: word(last), verbRange: null, verbPerson: null,
    verbStem: null, subjectRange: null, br: null, alone: false, status: 'accepted', alternatives: [], seedDiff: null, sources: ['ai'],
    note: '', version: 0, ...extra,
  };
}

const CLAUSES = [
  clause('44007018a', 1, 7, { verbRange: 'n44007018003', subjectRange: 'n44007018004-n44007018005' }),
  clause('44007018b', 8, 12, { parentId: '44007018a', modifies: 'n44007018004', verbRange: 'n44007018010', subjectRange: 'n44007018008', status: 'ambiguous',
    alternatives: [{ summary: 'ᾔδει 作“顾念”', basis: '出 1:8' }] }),
];

const TEXTS: ClauseText[] = [
  { bcv: 44007018, sub: 'a', translationSpan: 1, formatted: JSON.stringify([{ text: '直到另一个王\n兴起治理埃及，', note: '取状语' }]), paraTitle: null,
    renderings: [{ tokens: 'n44007018004', zh: '王' }], alternatives: [], sources: ['ai'], version: 0 },
  { bcv: 44007018, sub: 'b', translationSpan: 1, formatted: JSON.stringify([{ text: '他', styleName: 'added', note: '补出主语' }, { text: '不认识约瑟。' }]), paraTitle: null,
    renderings: [], alternatives: [{ text: '他不顾念约瑟。', kind: 'lexical', basis: 'οἶδα 的顾念义' }], sources: ['ai'], version: 0 },
];

/** 节译文片段去掉出处（row、at），只比文字与标注。 */
const bare = <T extends { row?: string; at?: number }>(parts: T[]) => parts.map(({ row: _row, at: _at, ...rest }) => rest);

function build() {
  return buildDiagram({ title: '使徒行传 7:18', isOT: false, clauses: CLAUSES, texts: TEXTS, tokens: TOKENS, morphExpansion: () => null });
}

test('成分块：主语、谓语取自分析，句首“介词 + 关系代名词”算连词，其余相邻的词合成一块', () => {
  const [main, relative] = build().clauses;
  const show = (chips: typeof main.chips) => chips.map((chip) => `${chip.role ?? '-'}:${chip.wordIds.map((id) => Number(id.slice(-3))).join(',')}`);
  // 18b ὃς 指 βασιλεὺς，与它隔着 ἐπ᾽ Αἴγυπτον：母句末尾放占位符（只含占位符的块）
  assert.deepEqual(show(main.chips), ['conj:1,2', 'v:3', 's:4,5', '-:6,7', '-:']);
  assert.deepEqual(main.chips.flatMap((chip) => chip.slots ?? []).map((slot) => slot.clauseIds), [['44007018b']]);
  assert.deepEqual(show(relative.chips), ['s:8', '-:9', 'v:10', '-:11,12']);
});

test('挂接：连线从首词指到母句里被修饰的词；修饰名词的连线上标「定语」，大意取译文（补词带标记与说明）', () => {
  const data = build();
  const [main, relative] = data.clauses;
  assert.equal(main.parentId, null);
  assert.equal(main.label, '主句');
  // 有词级对照的中文单独成段，带所译原文词的 id（w）
  assert.deepEqual(main.gist, [{ text: '直到另一个' }, { text: '王', w: 'n44007018004' }, { text: '兴起治理埃及，' }]);
  assert.deepEqual(relative.gist, [{ text: '他', added: true, note: '补出主语' }, { text: '不认识约瑟。' }]);
  assert.equal(relative.parentId, '44007018a');
  assert.equal(relative.targetWordId, 'n44007018004');
  assert.equal(relative.label, '从句');
  assert.equal(relative.wireLabel, '定语');
  assert.equal(main.wireLabel, null);
  assert.equal(relative.link, '修饰“王”');
  assert.deepEqual(relative.records.map((record) => record.tag), ['另一种分析', '补词', '其他译法·词义']);
  assert.equal(relative.records[1].text, '[他]：补出主语');
  // 页首段落：整句的说明在句末标点前放注标
  // 片段记着出自哪一行、行内从哪起（句末标点从注标后接着算）
  assert.deepEqual(data.verses[0].translation.map((part) => [part.row, part.at]), [
    ['44007018a', 0], ['44007018a', 5], ['44007018a', 6], [undefined, undefined], ['44007018a', 12], ['44007018b', 0], ['44007018b', 1],
  ]);
  assert.deepEqual(data.verses.map((verse) => bare(verse.translation)), [[
    { text: '直到另一个' }, { text: '王', w: 'n44007018004' }, { text: '兴起治理埃及' }, { text: '', marker: true, note: '取状语' }, { text: '，' },
    { text: '他', added: true, note: '补出主语' }, { text: '不认识约瑟。' }]]);
});

test('译注：实词译法的 note 进词（词卡）与所在子句的记录（详情），补词的说明也列进记录', () => {
  const texts: ClauseText[] = [
    { ...TEXTS[0], renderings: [{ tokens: 'n44007018004-n44007018005', zh: '另一个王', note: '照 NA28' }, { tokens: 'n44007018007', zh: '埃及' }] },
    TEXTS[1],
  ];
  const data = buildDiagram({ title: '使徒行传 7:18', isOT: false, clauses: CLAUSES, texts, tokens: TOKENS, morphExpansion: () => null });
  assert.equal(data.words.n44007018004.renderingNote, '照 NA28');
  assert.equal(data.words.n44007018005.renderingNote, '照 NA28');
  assert.equal(data.words.n44007018007.renderingNote, undefined);
  // 两个词合译成一个译法：记同一个首词 id，图上只写一次；单个词的不记
  assert.equal(data.words.n44007018004.phrase, 'n44007018004');
  assert.equal(data.words.n44007018005.phrase, 'n44007018004');
  assert.equal(data.words.n44007018007.phrase, undefined);
  const [main] = data.clauses;
  assert.deepEqual(main.records.slice(0, 2), [{ tag: '译注', text: '取状语' }, { tag: '用词', text: 'βασιλεὺς ἕτερος“另一个王”：照 NA28' }]);
});

test('页首段落的译注：有说明的译法按 at 标在文字上（跨补词段分开标），定位不到的（∅）并进句末注标', () => {
  const texts: ClauseText[] = [
    { ...TEXTS[0], formatted: JSON.stringify([{ text: '直到另一个王\n兴起治理埃及，' }]),
      renderings: [{ tokens: 'n44007018004-n44007018005', zh: '另一个王', note: '照 NA28', at: 2 }, { tokens: 'n44007018001', zh: '∅', note: '并入“直到”' }] },
    { ...TEXTS[1], formatted: JSON.stringify([{ text: '他', styleName: 'added', note: '补出主语' }, { text: '不认识约瑟。' }]),
      renderings: [{ tokens: 'n44007018012', zh: '他不认识', note: '演示跨段', at: 0 }] },
  ];
  const data = buildDiagram({ title: '使徒行传 7:18', isOT: false, clauses: CLAUSES, texts, tokens: TOKENS, morphExpansion: () => null });
  assert.deepEqual(bare(data.verses[0].translation), [
    { text: '直到' }, { text: '另一个王', wordNote: '照 NA28', wordSource: 'βασιλεὺς ἕτερος', w: 'n44007018004 n44007018005' }, { text: '兴起治理埃及' },
    { text: '', marker: true, note: 'ἄχρι（不译）：并入“直到”' }, { text: '，' },
    { text: '他', added: true, note: '补出主语', wordNote: '演示跨段', wordSource: 'Ἰωσήφ', w: 'n44007018012' },
    { text: '不认识', wordNote: '演示跨段', wordSource: 'Ἰωσήφ', w: 'n44007018012' }, { text: '约瑟。' },
  ]);
  // 框头的大意不带译注（框头另有「注 N」）
  assert.deepEqual(data.clauses[0].gist, [{ text: '直到' }, { text: '另一个王', w: 'n44007018004 n44007018005' }, { text: '兴起治理埃及，' }]);
});

test('备注里的子句 id 写成「章:节+字母」，词 id 写成原文；普通数字、带连字符的范围不动', () => {
  const tokens = new Map([['o010390060171', { surface: 'וַיְהִי' }], ['n44007018004', { surface: 'βασιλεὺς' }]]);
  assert.equal(readableIds('嵌入子句 1039003d 译成前置定语', tokens), '嵌入子句 39:3d 译成前置定语');
  assert.equal(readableIds('39:6f（o010390060171）另起新段；44007018b 修饰 n44007018004', tokens), '39:6f（וַיְהִי）另起新段；7:18b 修饰 βασιλεὺς');
  assert.equal(readableIds('Macula 0050；1039003 节；H0644|000588001002000', tokens), 'Macula 0050；1039003 节；H0644|000588001002000');
});

test('合并说明：几句合译时整句的 note 是合并理由，详情里列为「合并说明」，不算译注、页首译文不标注；有其他译法时照常是译注', () => {
  const merged: ClauseText[] = [
    { ...TEXTS[0], translationSpan: 2, formatted: JSON.stringify([{ text: '直到另一个王兴起治理埃及，他不认识约瑟。', note: '嵌入子句 44007018b 译作前置定语' }]),
      renderings: [] },
    { ...TEXTS[1], translationSpan: 0, formatted: '[]', renderings: [], alternatives: [] },
  ];
  const data = buildDiagram({ title: '', isOT: false, clauses: CLAUSES, texts: merged, tokens: TOKENS, morphExpansion: () => null });
  assert.deepEqual(data.clauses[0].records.filter((record) => record.tag !== '异文'), [{ tag: '合并说明', text: '嵌入子句 7:18b 译作前置定语' }]);
  assert.deepEqual(bare(data.verses[0].translation), [{ text: '直到另一个王兴起治理埃及，他不认识约瑟。' }]);
  const chosen = [{ ...merged[0], alternatives: [{ text: '他不顾念约瑟。', kind: 'lexical' as const, basis: '顾念义' }] }, merged[1]];
  const withAlt = buildDiagram({ title: '', isOT: false, clauses: CLAUSES, texts: chosen, tokens: TOKENS, morphExpansion: () => null });
  assert.equal(withAlt.clauses[0].records[0].tag, '译注');
});

test('翻译记录（log）只列在详情，不进词的译注、不在页首译文标注；合并理由写在 log 时 note 照常是译注', () => {
  const texts: ClauseText[] = [
    { ...TEXTS[0], translationSpan: 2, renderings: [{ tokens: 'n44007018004', zh: '王', at: 5, log: '与 7:10 同译' }],
      formatted: JSON.stringify([{ text: '直到另一个王兴起，' }, { text: '他', styleName: 'added', log: '指代不清' }, { text: '不认识约瑟。', note: '指不顾念约瑟的功劳', log: '嵌入子句 44007018b 前置' }]) },
    { ...TEXTS[1], translationSpan: 0, formatted: '[]', renderings: [], alternatives: [] },
  ];
  const data = buildDiagram({ title: '', isOT: false, clauses: CLAUSES, texts, tokens: TOKENS, morphExpansion: () => null });
  assert.equal(data.words.n44007018004.renderingNote, undefined);
  assert.deepEqual(data.clauses[0].records.filter((record) => record.tag !== '异文'), [
    { tag: '译注', text: '指不顾念约瑟的功劳' }, { tag: '翻译记录', text: '嵌入子句 7:18b 前置' },
    { tag: '翻译记录', text: '[他]：指代不清' }, { tag: '翻译记录', text: 'βασιλεὺς“王”：与 7:10 同译' },
  ]);
  const shown = JSON.stringify(data.verses);
  assert.match(shown, /不顾念约瑟/);
  assert.doesNotMatch(shown, /同译|指代不清|前置/);
});

test('主句与从句合译：译文显示在主句框头，首句（从句）框头留空；几句并列合译时照旧在首句', () => {
  // 18a 改作挂在 18b 之下的从句（从句在前、主句在后）
  const clauses = [{ ...CLAUSES[0], parentId: '44007018b' }, { ...CLAUSES[1], parentId: null }];
  const merged: ClauseText[] = [
    { ...TEXTS[0], translationSpan: 2, formatted: JSON.stringify([{ text: '另一个王不认识约瑟。', note: '合并理由' }]), renderings: [] },
    { ...TEXTS[1], translationSpan: 0, formatted: '[]', renderings: [], alternatives: [] },
  ];
  const gists = (input: ClauseEntity[]) => buildDiagram({ title: '', isOT: false, clauses: input, texts: merged, tokens: TOKENS, morphExpansion: () => null })
    .clauses.map((item) => item.gist.map((part) => part.text).join(''));
  const data = buildDiagram({ title: '', isOT: false, clauses, texts: merged, tokens: TOKENS, morphExpansion: () => null });
  assert.deepEqual(gists(clauses), ['', '另一个王不认识约瑟。（合译）']);
  assert.deepEqual(data.clauses[0].records.filter((record) => record.tag === '合并说明'), []);
  assert.deepEqual(data.clauses[1].records.filter((record) => record.tag === '合并说明'), [{ tag: '合并说明', text: '合并理由' }]);
  assert.deepEqual(gists(CLAUSES), ['另一个王不认识约瑟。（合译）', '']);
  assert.deepEqual(gists([CLAUSES[0], { ...CLAUSES[1], parentId: null }]), ['另一个王不认识约瑟。（合译）', '']);
});

test('合译跨节：后一节整节并进前一节（徒 15:17c–18a）时，前一节记下译到哪一节（through），阅读时标「17-18」；后一节另有译文时不记', () => {
  const next = (n: number) => `n44007019${String(n).padStart(3, '0')}`;
  const tokens = TOKENS.map((item, i) => (i < 7 ? item : { ...item, id: next(i + 1), bcv: 44007019 }));
  const clauses = [
    clause('44007018a', 1, 7, { verbRange: 'n44007018003' }),
    { ...clause('44007019a', 8, 12), firstWordId: next(8), lastWordId: next(12), verbRange: next(10) },
  ];
  const texts = (span: number, second: Partial<ClauseText>): ClauseText[] => [
    { ...TEXTS[0], translationSpan: span, formatted: JSON.stringify([{ text: '直到另一个王兴起治理埃及，他不认识约瑟。' }]), renderings: [] },
    { ...TEXTS[1], bcv: 44007019, sub: 'a', renderings: [], alternatives: [], ...second },
  ];
  const merged = buildDiagram({ title: '', isOT: false, clauses, tokens, morphExpansion: () => null,
    texts: texts(2, { translationSpan: 0, formatted: '[]' }) });
  assert.deepEqual(merged.verses.map((verse) => [verse.verse, verse.through, verse.translation.length > 0]), [[18, 44007019, true], [19, undefined, false]]);
  const apart = buildDiagram({ title: '', isOT: false, clauses, tokens, morphExpansion: () => null, texts: texts(1, {}) });
  assert.deepEqual(apart.verses.map((verse) => verse.through), [undefined, undefined]);
});

test('常规说明：过渡用的 וַיְהִי 译作 ∅ 的说明只列在详情（用词（常规）），不进词的译注、不在页首译文标注', () => {
  const hebrew = (n: number, surface: string, morph: string, strong: string): Token => ({
    ...token(n, surface, morph), id: `o0103800${String(n).padStart(4, '0')}1`, bcv: 1038001, strong,
  });
  const tokens = [hebrew(1, 'וַ', 'HC', 'H9001'), hebrew(2, 'יְהִי', 'HVqw3ms', 'H1961G'), hebrew(3, 'בָּעֵת', 'HNcfsa', 'H6256')];
  const clauses = [clause('1038001a', 1, 3, { firstWordId: tokens[0].id, lastWordId: tokens[2].id, verbRange: tokens[1].id })];
  const texts: ClauseText[] = [{ bcv: 1038001, sub: 'a', translationSpan: 1, formatted: JSON.stringify([{ text: '在那时候，' }]), paraTitle: null,
    renderings: [{ tokens: tokens[1].id, zh: '∅', note: 'וַיְהִי 作时间标记，不单译' }, { tokens: tokens[2].id, zh: '时候', note: '指那段时期', at: 2 }],
    alternatives: [], sources: ['ai'], version: 0 }];
  const data = buildDiagram({ title: '', isOT: true, clauses, texts, tokens, morphExpansion: () => null });
  assert.equal(data.words[tokens[1].id].renderingNote, undefined);
  assert.deepEqual(data.clauses[0].records.map((record) => record.tag).filter((tag) => tag !== '异文'), ['用词（常规）', '用词']);
  assert.deepEqual(bare(data.verses[0].translation), [{ text: '在那' }, { text: '时候', wordNote: '指那段时期', wordSource: 'בָּעֵת', w: 'o010380000031' }, { text: '，' }]);
});

test('常见说明：同一个词同样译法，本图里写了 3 处以上说明、或全卷常见（commonNotes）的，只列详情，不标', () => {
  const texts: ClauseText[] = [
    { ...TEXTS[0], formatted: JSON.stringify([{ text: '直到另一个王兴起治理埃及，' }]),
      renderings: [{ tokens: 'n44007018004', zh: '王', note: '一', at: 5 }, { tokens: 'n44007018007', zh: '埃及', note: '地名', at: 11 }] },
    TEXTS[1],
  ];
  const base = { title: '', isOT: false, clauses: CLAUSES, tokens: TOKENS, morphExpansion: () => null };
  const plain = buildDiagram({ ...base, texts });
  assert.equal(plain.words.n44007018007.renderingNote, '地名');
  const common = buildDiagram({ ...base, texts, commonNotes: new Set(['G0001|埃及']) });
  assert.equal(common.words.n44007018007.renderingNote, undefined);
  assert.ok(common.clauses[0].records.some((record) => record.tag === '用词（常规）' && record.text.endsWith('地名')));
  // 本图里同一个词同样译法写了三处说明
  const thrice = [{ ...texts[0], renderings: [0, 1, 2].map(() => ({ tokens: 'n44007018004', zh: '王', note: '同上' })) }, TEXTS[1]];
  assert.equal(buildDiagram({ ...base, texts: thrice }).words.n44007018004.renderingNote, undefined);
});

test('挂接：modifies 是一段（并列的先行词）时，全段都是被修饰的词，连线指向首词', () => {
  const data = buildDiagram({
    title: '测试', isOT: false, texts: TEXTS, tokens: TOKENS, morphExpansion: () => null,
    clauses: [CLAUSES[0], { ...CLAUSES[1], modifies: 'n44007018004-n44007018005' }],
  });
  const relative = data.clauses[1];
  assert.equal(relative.targetWordId, 'n44007018004');
  assert.deepEqual(relative.targetWordIds, ['n44007018004', 'n44007018005']);
  assert.equal(relative.link, '修饰“王ἕτερος”');
});

test('范围简写', () => {
  assert.equal(rangeLabel(parseScriptureRange('徒 7:17-18')), '7:17-18');
  assert.equal(rangeLabel(parseScriptureRange('徒 7')), '7');
  assert.equal(rangeLabel(parseScriptureRange('徒 7:17')), '7:17');
});

test('切行停顿：旧约按停顿重音分强弱（远分强于近分），词缀相连处不能断，br 必断；新约按标点', () => {
  const hw = (n: number, surface: string, after = ' ') => ({ id: `o0100103200${n}1`, surface, after });
  // 创 30:32b：כָּל־ 与下词相连；טָל֗וּא 带 revia，בַּכְּשָׂבִ֔ים 带 zaqef，בָּעִזִּ֑ים 带 atnach
  const words = [hw(1, 'כָּל־', ''), hw(2, 'שֶׂ֣ה'), hw(3, 'טָל֗וּא'), hw(4, 'בַּכְּשָׂבִ֔ים'), hw(5, 'בָּעִזִּ֑ים')];
  assert.deepEqual(chipPauses(words, true), [PAUSE_JOINED, 0, 2.5, 3.5, 4]);
  assert.deepEqual(chipPauses(words, true, new Set([words[1].id])), [PAUSE_JOINED, PAUSE_FORCED, 2.5, 3.5, 4]);
  // tipcha（atnach 前的近分）低于 zaqef，pashta（zaqef 前的近分）低于 revia
  assert.deepEqual(chipPauses([hw(1, 'ח֖וּם'), hw(2, 'הָעִזִּים֙'), hw(3, 'x')], true), [3, 2, 0]);
  // 重音按整个单位算：בּ֔ + וֹ 的 zaqef 记在 וֹ 后；maqqef 后不断
  assert.deepEqual(chipPauses([hw(1, 'בּ֔', ''), hw(2, 'וֹ'), hw(3, 'וְ', ''), hw(4, 'כָל', '־'), hw(5, 'ח֖וּם'), hw(6, 'x')], true),
    [PAUSE_JOINED, 3.5, PAUSE_JOINED, PAUSE_JOINED, 3, 0]);
  const gw = (n: number, after = ' ') => ({ id: `n4400701800${n}`, surface: `w${n}`, after });
  assert.deepEqual(chipPauses([gw(1), gw(2, ', '), gw(3, '. ')], false), [0, 5, 6]);
});

test('逻辑关系：结构图给出关系名与关联子句，一段时列出范围内的子句', () => {
  const logic = { relation: 'cause' as const, target: '44007018a', note: '理由' };
  const data = buildDiagram({ title: '使徒行传 7:18', isOT: false, clauses: [CLAUSES[0], { ...CLAUSES[1], logic }], texts: TEXTS, tokens: TOKENS, morphExpansion: () => null });
  assert.deepEqual(data.clauses[1].logic, { relation: 'cause', label: '原因', targetIds: ['44007018a'], targetText: '18a', note: '理由', line: true });
  assert.equal(data.clauses[0].logic, null);
});

test('逻辑关系：关联一大段（超过 12 句，如徒 13:38a οὖν 总结 32a–37b）时不画虚线，框头仍写关系', () => {
  const ids = ['32a', '32b', '33a', '33b', '33c', '34a', '34b', '34c', '34d', '35a', '35b', '36a', '36b', '37a', '37b', '38a'].map((sub) => `440130${sub}`);
  const all = ids.map((id) => ({ ...CLAUSES[0], id }));
  const wide = logicOf({ ...all.at(-1)!, logic: { relation: 'result', target: '44013032a-44013037b' } }, all)!;
  assert.equal(wide.targetIds.length, 15);
  assert.equal(wide.targetText, '32a–37b');
  assert.equal(wide.line, false);
  const near = logicOf({ ...all.at(-1)!, logic: { relation: 'result', target: '44013036a-44013037b' } }, all)!;
  assert.equal(near.line, true);
});

test('Robinson 词法：格、时态、语气', () => {
  assert.deepEqual(greekMorph('N-DSF'), { gcase: 'dat', tense: null, mood: null, voice: null });
  assert.deepEqual(greekMorph('P-1GP'), { gcase: 'gen', tense: null, mood: null, voice: null });
  assert.deepEqual(greekMorph('S-1SGSN'), { gcase: 'gen', tense: null, mood: null, voice: null });
  assert.deepEqual(greekMorph('N-NSM-P'), { gcase: 'nom', tense: null, mood: null, voice: null });
  assert.deepEqual(greekMorph('A-NUI'), { gcase: null, tense: null, mood: null, voice: null });
  assert.deepEqual(greekMorph('V-2AAP-NSM'), { gcase: 'nom', tense: 'aor', mood: 'ptcp', voice: null });
  assert.deepEqual(greekMorph('V-2AAI-3S'), { gcase: null, tense: 'aor', mood: 'ind', voice: null });
  assert.deepEqual(greekMorph('V-2ADI-3S'), { gcase: null, tense: 'aor', mood: 'ind', voice: 'mid' });
  assert.deepEqual(greekMorph('V-APP-NSM'), { gcase: 'nom', tense: 'aor', mood: 'ptcp', voice: 'pass' });
  assert.deepEqual(greekMorph('V-PEI-3S'), { gcase: null, tense: 'pres', mood: 'ind', voice: 'midpass' });
  assert.deepEqual(greekMorph('V-2LAI-3S'), { gcase: null, tense: 'plpf', mood: 'ind', voice: null });
  assert.deepEqual(greekMorph('V-AAM-2S'), { gcase: null, tense: 'aor', mood: 'impv', voice: null });
  assert.deepEqual(greekMorph('V-PAN'), { gcase: null, tense: 'pres', mood: 'inf', voice: null });
  // 两个词合写：κἀκείνους（徒 18:19b）、κἀγώ、κατακύψας、κἀκεῖ
  assert.equal(greekMorph('CONJ + D-APM').gcase, 'acc');
  assert.equal(greekMorph('P-1NS + CONJ').gcase, 'nom');
  assert.deepEqual(greekMorph('PREP + V-AAP-NSM'), { gcase: 'nom', tense: 'aor', mood: 'ptcp', voice: null });
  assert.equal(greekMorph('CONJ + ADV').gcase, null);
});

/** 手写的短语树：nodes 按从根到叶给出，词挂在最后一个结点下。 */
function syntaxOf(entries: Array<[number, string | null, SyntaxNode[]]>): Map<string, TokenSyntax> {
  return new Map(entries.map(([word, role, path]) => [`n44007018${String(word).padStart(3, '0')}`, { role, path }]));
}
const node = (id: number, cls: string | null, role: string | null = null, rule: string | null = null): SyntaxNode => ({ id, cls, role, rule, clauseType: null });

test('成分分块：新约按 Macula 短语树分出间接宾语、宾语，主语谓语仍以分析为准', () => {
  // 徒 7:40 ποίησον ἡμῖν θεοὺς
  const tokens = [token(1, 'ποίησον', 'V-AAM-2S'), token(2, 'ἡμῖν', 'P-1DP'), token(3, 'θεοὺς', 'N-APM', { after: '. ' })];
  const c = node(1, 'cl', null, 'V-IO-O');
  const syntax = syntaxOf([[1, 'v', [c]], [2, 'io', [c]], [3, null, [c, node(2, 'np', 'o')]]]);
  const data = buildDiagram({ title: '', isOT: false, clauses: [clause('44007018a', 1, 3, { verbRange: 'n44007018001' })], texts: [], tokens,
    morphExpansion: () => null, syntax, narrative: true });
  assert.deepEqual(data.clauses[0].chips.map((chip) => chip.role), ['v', 'io', 'o']);
  assert.equal(data.clauses[0].ntForm, 'aor-impv');
  assert.equal(data.narrative, true);
  assert.equal(data.words.n44007018003.gcase, 'acc');
});

test('成分分块：短语树里没有的宾格冠词（[τὰ] περί…）把介词短语名词化，标宾语；没有冠词的照旧是状语', () => {
  const build = (withArticle: boolean) => {
    // 徒 19:8c πείθων [τὰ] περὶ τῆς βασιλείας
    const tokens = [token(1, 'πείθων', 'V-PAP-NSM'), token(2, withArticle ? 'τὰ' : 'νῦν', withArticle ? 'T-APN' : 'ADV'), token(3, 'περὶ', 'PREP'), token(4, 'τῆς', 'T-GSF'), token(5, 'βασιλείας', 'N-GSF')];
    const cl: SyntaxNode = { id: 1, role: null, rule: 'V-ADV', cls: 'cl', clauseType: null };
    const pp: SyntaxNode = { id: 2, role: 'adv', rule: 'PrepNp', cls: 'pp', clauseType: null };
    const syntax = new Map<string, TokenSyntax>([[tokens[0].id, { role: 'v', path: [cl] }], ...tokens.slice(2).map((item): [string, TokenSyntax] => [item.id, { role: null, path: [cl, pp] }])]);
    const data = buildDiagram({ title: '', isOT: false, clauses: [clause('44007018a', 1, 5, { verbRange: 'n44007018001' })], texts: [], tokens, syntax, morphExpansion: () => null });
    return data.clauses[0].chips.map((chip) => `${chip.role ?? '-'}:${chip.wordIds.map((id) => Number(id.slice(-3))).join(',')}`);
  };
  assert.deepEqual(build(true), ['v:1', 'o:2,3,4,5']);
  assert.equal(build(false).at(-1), 'adv:3,4,5');
});

test('成分分块：短语树（SBL）里没有的词按词法归属，不一律并进前一个成分', () => {
  // 每项：[词, 词法, 成分结点（0 = 不在树上）]；结点的角色在 roles 里
  const build = (items: Array<[string, string, number]>, roles: Record<number, string>) => {
    const tokens = items.map(([surface, morph], index) => token(index + 1, surface, morph));
    const cl: SyntaxNode = { id: 1, role: null, rule: 'V-O', cls: 'cl', clauseType: null };
    const syntax = new Map<string, TokenSyntax>(items.flatMap(([, , node], index): Array<[string, TokenSyntax]> => (node === 0 ? []
      : [[tokens[index].id, node === 1 ? { role: 'v', path: [cl] } : { role: null, path: [cl, { id: node, role: roles[node], rule: 'Np', cls: 'np', clauseType: null }] }]])));
    const verb = items.findIndex(([, , node]) => node === 1) + 1;
    const data = buildDiagram({ title: '', isOT: false, clauses: [clause('44007018a', 1, items.length, { verbRange: `n44007018${String(verb).padStart(3, '0')}` })], texts: [], tokens, syntax, morphExpansion: () => null });
    return data.clauses[0].chips.map((chip) => `${chip.role ?? '-'}:${chip.wordIds.map((id) => Number(id.slice(-3))).join(',')}`);
  };
  // 提后 3:15 ἀπὸ βρέφους [τὰ] ἱερὰ γράμματα οἶδας
  assert.deepEqual(build([['ἀπὸ', 'PREP', 2], ['βρέφους', 'N-GSN', 2], ['τὰ', 'T-APN', 0], ['ἱερὰ', 'A-APN', 3], ['γράμματα', 'N-APN', 3], ['οἶδας', 'V-RAI-2S', 1]], { 2: 'adv', 3: 'o' }), ['adv:1,2', 'o:3,4,5', 'v:6']);
  // 约 6:39 ἀναστήσω αὐτὸ [ἐν] τῇ ἐσχάτῃ ἡμέρᾳ：树上只有与格，标作间接宾语
  assert.deepEqual(build([['ἀναστήσω', 'V-FAI-1S', 1], ['αὐτὸ', 'P-ASN', 2], ['ἐν', 'PREP', 0], ['τῇ', 'T-DSF', 3], ['ἡμέρᾳ', 'N-DSF', 3]], { 2: 'o', 3: 'io' }), ['v:1', 'o:2', 'adv:3,4,5']);
  // 约 2:24 ἐπίστευεν [αὐτὸν] αὐτοῖς
  assert.deepEqual(build([['ἐπίστευεν', 'V-IAI-3S', 1], ['αὐτὸν', 'P-ASM', 0], ['αὐτοῖς', 'P-DPM', 2]], { 2: 'io' }), ['v:1', 'o:2', 'io:3']);
  // 路 9:62 εἶπεν [πρὸς αὐτὸν] ὁ Ἰησοῦς：介词短语整个不在树上
  assert.deepEqual(build([['εἶπεν', 'V-2AAI-3S', 1], ['πρὸς', 'PREP', 0], ['αὐτὸν', 'P-ASM', 0], ['με', 'P-1AS', 2]], { 2: 'o' }), ['v:1', 'adv:2,3', 'o:4']);
  // 属格照旧随前一个（徒 7:43 τοῦ θεοῦ [ὑμῶν]）
  assert.deepEqual(build([['ἀνελάβετε', 'V-2AAI-2P', 1], ['τὸ', 'T-ASN', 2], ['ἄστρον', 'N-ASN', 2], ['ὑμῶν', 'P-2GP', 0]], { 2: 'o' }), ['v:1', 'o:2,3,4']);
});

test('块内按短语树折行：嵌入的分词短语连同冠词自成一行并缩进，并列的 καί 另起一行', () => {
  // 徒 7:38 γενόμενος μετὰ τοῦ ἀγγέλου τοῦ λαλοῦντος αὐτῷ καὶ τῶν πατέρων
  const words = ['γενόμενος', 'μετὰ', 'τοῦ', 'ἀγγέλου', 'τοῦ', 'λαλοῦντος', 'αὐτῷ', 'καὶ', 'τῶν', 'πατέρων'];
  const morphs = ['V-2ADP-NSM', 'PREP', 'T-GSM', 'N-GSM', 'T-GSM', 'V-PAP-GSM', 'P-DSM', 'CONJ', 'T-GPM', 'N-GPM'];
  const tokens = words.map((surface, i) => token(i + 1, surface, morphs[i]));
  const c = node(1, 'cl');
  const pp = node(2, 'pp', 'p', 'PrepNp');
  const both = node(3, 'np', null, 'NpaNp');
  const appos = node(4, 'np', null, 'Np-Appos');
  const angel = node(5, 'np', null, 'DetNP');
  const detcl = node(6, 'np', null, 'DetCL');
  const speaking = node(7, 'cl', null, 'V-IO');
  const coord = node(8, null);
  const fathers = node(9, 'np', null, 'DetNP');
  const syntax = syntaxOf([
    [1, 'vc', [c]], [2, null, [c, pp]], [3, null, [c, pp, both, appos, angel]], [4, null, [c, pp, both, appos, angel]],
    [5, null, [c, pp, both, appos, detcl]], [6, 'v', [c, pp, both, appos, detcl, speaking]], [7, 'io', [c, pp, both, appos, detcl, speaking]],
    [8, null, [c, pp, both, coord]], [9, null, [c, pp, both, coord, fathers]], [10, null, [c, pp, both, coord, fathers]],
  ]);
  const data = buildDiagram({ title: '', isOT: false, clauses: [clause('44007018a', 1, 10, { verbRange: 'n44007018001' })], texts: [], tokens,
    morphExpansion: () => null, syntax });
  const [verb, predicate] = data.clauses[0].chips;
  assert.equal(verb.role, 'v');
  assert.equal(predicate.role, 'p');
  // 优先断点（断在这些词之后）：嵌入短语之前（PAUSE_EMBED）、之后也就是 καί 之前（PAUSE_COORD）；没有必断处
  const cuts = predicate.pauses!.flatMap((pause, i) => (pause >= PAUSE_EMBED ? [`${words[i + 1]}:${pause}`] : []));
  assert.deepEqual(cuts, [`ἀγγέλου:${PAUSE_EMBED}`, `αὐτῷ:${PAUSE_COORD}`]);
  assert.ok(predicate.pauses!.every((pause) => pause < PAUSE_FORCED));
  assert.deepEqual(predicate.indents, [0, 0, 0, 1, 1, 1, 0, 0, 0]);
  // 介词、冠词之后不断
  assert.deepEqual([0, 1, 3, 7].map((i) => predicate.pauses![i]), [PAUSE_JOINED, PAUSE_JOINED, PAUSE_JOINED, PAUSE_JOINED]);
});

test('块内折行：非强调人称代词跟着前一个词；整块就是一个嵌入短语时续行不缩进', () => {
  // 徒 13:31a ὤφθη … τοῖς συναναβᾶσιν αὐτῷ ἀπὸ τῆς Γαλιλαίας εἰς Ἰερουσαλήμ
  const words = ['ὤφθη', 'τοῖς', 'συναναβᾶσιν', 'αὐτῷ', 'ἀπὸ', 'τῆς', 'Γαλιλαίας', 'εἰς', 'Ἰερουσαλήμ'];
  const morphs = ['V-API-3S', 'T-DPM', 'V-2AAP-DPM', 'P-DSM', 'PREP', 'T-GSF', 'N-GSF-L', 'PREP', 'N-ASF-L'];
  const tokens = words.map((surface, i) => token(i + 1, surface, morphs[i]));
  const c = node(1, 'cl');
  const detcl = node(2, 'np', 'io', 'DetCL');
  const went = node(3, 'cl', null, 'V-IO-ADV-ADV');
  const from = node(4, 'pp', 'adv');
  const galilee = node(5, 'np', null, 'DetNP');
  const to = node(6, 'pp', 'adv');
  const syntax = syntaxOf([
    [1, 'v', [c]], [2, null, [c, detcl]], [3, 'v', [c, detcl, went]], [4, 'io', [c, detcl, went]],
    [5, null, [c, detcl, went, from]], [6, null, [c, detcl, went, from, galilee]], [7, null, [c, detcl, went, from, galilee]],
    [8, null, [c, detcl, went, to]], [9, null, [c, detcl, went, to]],
  ]);
  const data = buildDiagram({ title: '', isOT: false, clauses: [clause('44007018a', 1, 9, { verbRange: 'n44007018001' })], texts: [], tokens,
    morphExpansion: () => null, syntax });
  const chip = data.clauses[0].chips.find((item) => item.wordIds.length === 8)!;
  assert.equal(chip.pauses![1], PAUSE_JOINED);
  assert.ok(chip.pauses![2] > 0);
  assert.equal(chip.indents, undefined);
});

test('旧约也按短语树分成分块（介词短语按状语），但块内折行只看停顿重音、不缩进', () => {
  // 创 30:32 הָסֵר מִשָּׁם כָּל־שֶׂה נָקֹד וְטָלוּא וְכָל־שֶׂה חוּם（简化）
  const ot = (word: number, surface: string, morph: string, after = ' '): Token => ({
    ...token(word, surface, morph), id: `o01030032${String(word).padStart(3, '0')}1`, bcv: 1030032, after,
  });
  const words = [ot(1, 'הָסֵר', 'HVhaa'), ot(2, 'מִ', 'HR', ''), ot(3, 'שָּׁם', 'HD'), ot(4, 'כָּל', 'HNcmsc', '־'), ot(5, 'שֶׂה', 'HNcbsa'),
    ot(6, 'נָקֹד', 'HAamsa'), ot(7, 'וְ', 'HC', ''), ot(8, 'טָלוּא', 'HVqsmsa'), ot(9, 'וְ', 'HC', ''), ot(10, 'כָל', 'HNcmsc', '־'), ot(11, 'שֶׂה', 'HNcbsa'), ot(12, 'חוּם', 'HAamsa')];
  const c = node(1, 'cl');
  const pp = node(2, 'pp', 'pp');
  const obj = node(3, 'np', 'o');
  const spotted = node(4, 'np');
  const brown = node(5, 'np');
  const paths: SyntaxNode[][] = [[c], [c, pp], [c, pp], [c, obj, spotted], [c, obj, spotted], [c, obj, spotted], [c, obj, spotted], [c, obj, spotted], [c, obj], [c, obj, brown], [c, obj, brown], [c, obj, brown]];
  const syntax = new Map(words.map((word, i) => [word.id, { role: i === 0 ? 'v' : null, path: paths[i] }]));
  const entity = { ...clause('1030032b', 1, 12), firstWordId: words[0].id, lastWordId: words.at(-1)!.id, verbRange: words[0].id };
  const data = buildDiagram({ title: '', isOT: true, clauses: [entity], texts: [], tokens: words, morphExpansion: () => null, syntax });
  const [verb, place, object] = data.clauses[0].chips;
  assert.deepEqual([verb.role, place.role, object.role], ['v', 'adv', 'o']);
  // 并列的 וְ 前不另加强度：与只按重音算的结果相同
  assert.deepEqual(object.pauses, chipPauses(object.wordIds.map((wordId) => words.find((word) => word.id === wordId)!), true));
  assert.equal(object.indents, undefined);
});

test('嵌入：母句只含自身的词，嵌入处放占位符（同一块就放在块内，否则随被修饰词），连线仍指被修饰词', () => {
  const nested = (subjectRange: string) => buildDiagram({
    title: '测试', isOT: false, texts: [], tokens: TOKENS, morphExpansion: () => null,
    clauses: [
      clause('44007018a', 1, 12, { verbRange: 'n44007018003', subjectRange }),
      clause('44007018b', 8, 10, { parentId: '44007018a', modifies: 'n44007018004', verbRange: 'n44007018010' }),
    ],
  });
  const show = (chips: ReturnType<typeof nested>['clauses'][number]['chips']) => chips.map((chip) =>
    `${chip.role ?? '-'}:${chip.wordIds.map((id) => Number(id.slice(-3))).join(',')}${(chip.slots ?? []).map((slot) => `[${slot.at}:${slot.clauseIds}]`).join('')}`);
  const loose = nested('n44007018004');
  assert.deepEqual(show(loose.clauses[0].chips), ['conj:1,2', 'v:3', 's:4', '-:5,6,7,11,12[3:44007018b]']);
  assert.equal(loose.clauses[1].targetSlot, '44007018a@7');
  assert.equal(loose.clauses[1].targetWordId, 'n44007018004');
  const split = nested('n44007018004-n44007018007');
  assert.deepEqual(show(split.clauses[0].chips), ['conj:1,2', 'v:3', 's:4,5,6,7[4:44007018b]', '-:11,12']);
  assert.equal(split.clauses[0].chips[2].pauses?.at(-1), PAUSE_JOINED);
});

test('嵌入：紧跟在所修饰的词后面、只嵌一句的不放占位符（徒 10:18b Σίμων 后的 18c）', () => {
  const data = buildDiagram({
    title: '测试', isOT: false, texts: [], tokens: TOKENS, morphExpansion: () => null,
    clauses: [
      clause('44007018a', 1, 12, { verbRange: 'n44007018003', subjectRange: 'n44007018004' }),
      clause('44007018b', 8, 10, { parentId: '44007018a', modifies: 'n44007018007', verbRange: 'n44007018010' }),
    ],
  });
  assert.deepEqual(data.clauses[0].chips.flatMap((chip) => chip.slots ?? []), []);
  assert.equal(data.clauses[1].targetWordId, 'n44007018007');
});

test('嵌入：修饰母句谓语的状语子句也放占位符（连同它下面的从句），连线直接指到动词', () => {
  const data = buildDiagram({
    title: '测试', isOT: false, texts: [], tokens: TOKENS, morphExpansion: () => null,
    clauses: [
      clause('44007018a', 1, 12, { verbRange: 'n44007018003', subjectRange: 'n44007018004' }),
      clause('44007018b', 8, 8, { parentId: '44007018a', modifies: 'n44007018003', verbRange: 'n44007018008' }),
      clause('44007018c', 9, 10, { parentId: '44007018b', modifies: 'n44007018008', verbRange: 'n44007018010' }),
    ],
  });
  const slots = data.clauses[0].chips.flatMap((chip) => chip.slots ?? []);
  assert.deepEqual(slots.map((slot) => slot.clauseIds), [['44007018b', '44007018c']]);
  assert.equal(data.clauses[1].targetSlot, null);
  assert.equal(data.clauses[1].targetWordId, 'n44007018003');
});

test('嵌入：紧挨在所修饰动词前面的分词句不放占位符，排在母句上方', () => {
  const tokens = TOKENS.map((item) => (item.id === 'n44007018002' ? { ...item, morph: 'V-PAP-NSM' } : item));
  const data = buildDiagram({
    title: '测试', isOT: false, texts: [], tokens, morphExpansion: () => null,
    clauses: [
      clause('44007018a', 1, 7, { verbRange: 'n44007018003', subjectRange: 'n44007018001' }),
      clause('44007018b', 2, 2, { parentId: '44007018a', modifies: 'n44007018003', verbRange: 'n44007018002' }),
    ],
  });
  assert.equal(data.clauses[0].chips.some((chip) => chip.slots?.length), false);
  assert.equal(data.clauses[1].above, '44007018a');
  assert.equal(data.clauses[0].above, null);
});

test('独立属格修饰整个母句：不指某个词，连线标「修饰全句」；主格分词仍指动词', () => {
  const build = (morph: string) => buildDiagram({
    title: '测试', isOT: false, texts: [], morphExpansion: () => null,
    tokens: TOKENS.map((item) => (item.id === 'n44007018002' ? { ...item, morph } : item)),
    clauses: [
      clause('44007018a', 3, 7, { verbRange: 'n44007018003', subjectRange: 'n44007018004' }),
      clause('44007018b', 1, 2, { parentId: '44007018a', modifies: 'n44007018003', verbRange: 'n44007018002' }),
    ],
  }).clauses[1];
  const absolute = build('V-PAP-GSM');
  assert.equal(absolute.wholeClause, true);
  assert.equal(absolute.targetWordId, null);
  assert.equal(absolute.link, '修饰全句');
  const participle = build('V-PAP-NSM');
  assert.equal(participle.wholeClause, false);
  assert.equal(participle.targetWordId, 'n44007018003');
});

test('时间、条件从句也修饰全句：按引导连词的义项判定；比较的 ὡς、间接问句的 εἰ、ἕως 仍指动词', () => {
  const build = (strong: string, sense: string | null) => buildDiagram({
    title: '测试', isOT: false, texts: [], morphExpansion: () => null,
    tokens: TOKENS.map((item) => (item.id === 'n44007018001' ? { ...item, strong, sense } : item)),
    clauses: [
      clause('44007018a', 4, 7, { verbRange: 'n44007018005' }),
      clause('44007018b', 1, 3, { parentId: '44007018a', modifies: 'n44007018005', verbRange: 'n44007018003' }),
    ],
  }).clauses[1];
  assert.equal(build('G3753', null).link, '修饰全句'); // ὅτε（徒 12:6a，义项常缺）
  assert.equal(build('G5613', '67.45').wholeClause, true); // ὡς「当…时」（9:23a）
  assert.equal(build('G1487G', '89.65').wholeClause, true); // εἰ「若」（11:17a）
  assert.equal(build('G1437', '89.67').wholeClause, true); // ἐάν「若」
  assert.equal(build('G5613', '64.12').wholeClause, false); // ὡς 比较（8:32c）
  assert.equal(build('G1487G', '90.26').wholeClause, false); // εἰ「是否」（10:18b）
  assert.equal(build('G2193', '67.119').targetWordId, 'n44007018005'); // ἕως
});

test('占位符：排在母句前后、指向词的从句，与那个词紧挨着才不放（同指那个词、汇成一条主干的几句算一个分支）；指向全句的（独立属格）在母句开头、结尾都不放', () => {
  const slotsOf = (morph: string, clauses: ClauseEntity[]) => buildDiagram({
    title: '测试', isOT: false, texts: [], morphExpansion: () => null,
    tokens: TOKENS.map((item) => (item.id === 'n44007018002' || item.id === 'n44007018010' ? { ...item, morph } : item)),
    clauses,
  }).clauses[0].chips.flatMap((chip) => chip.slots ?? []).map((slot) => `${slot.id.endsWith('@0') ? '首' : '尾'}:${slot.clauseIds.join(',')}`);
  const main = (first: number, last: number) => clause('44007018a', first, last, { verbRange: 'n44007018003', subjectRange: 'n44007018004' });
  // 后接的从句指母句末词（关系从句紧跟先行词）：不放；指中间的词（徒 10:4e εἶπεν δὲ αὐτῷ· 后的引语）：末尾放
  const after = (modifies: string) => [main(1, 7), clause('44007018b', 8, 12, { parentId: '44007018a', modifies, verbRange: 'n44007018010' })];
  assert.deepEqual(slotsOf('V-2LAI-3S', after('n44007018007')), []);
  assert.deepEqual(slotsOf('V-2LAI-3S', after('n44007018003')), ['尾:44007018b']);
  // 后接几句都指母句末词、汇成一条主干（并列连词开头；徒 10:34a εἶπεν 后接整篇讲话是同一段引语；
  // 不带连词但相邻、修饰关系相同，如徒 14:15f、16a、17a 都修饰 θεόν）：不放；
  // 不汇成一条（10:34b καταλαμβάνομαι 后的 34c ὅτι… 作宾语、35a ἀλλ᾽… 是修饰）或其中有一句指别的词：末尾放
  const sayings = (modifies: string, conj: boolean) => buildDiagram({
    title: '测试', isOT: false, texts: [], morphExpansion: () => null,
    tokens: TOKENS.map((item) => (conj && item.id === 'n44007018010' ? { ...item, surface: 'καὶ', morph: 'CONJ', strong: 'G2532' } : item)),
    clauses: [main(1, 7), clause('44007018b', 8, 9, { parentId: '44007018a', modifies: 'n44007018007', verbRange: 'n44007018009' }),
      clause('44007018c', 10, 12, { parentId: '44007018a', modifies, verbRange: 'n44007018011' })],
  }).clauses[0].chips.flatMap((chip) => chip.slots ?? []).map((slot) => slot.clauseIds.join(','));
  assert.deepEqual(sayings('n44007018007', true), []);
  assert.deepEqual(sayings('n44007018007', false), []);
  assert.deepEqual(sayings('n44007018003', true), ['44007018b,44007018c']);
  // 前置的从句指母句首词：不放；指后面的词（10:15b ἃ ὁ θεὸς ἐκαθάρισεν 与 κοίνου 隔着 σὺ μή）：开头放
  const before = (modifies: string) => [main(3, 7), clause('44007018b', 1, 2, { parentId: '44007018a', modifies, verbRange: 'n44007018002' })];
  assert.deepEqual(slotsOf('V-PAP-NSM', before('n44007018003')), []);
  assert.deepEqual(slotsOf('V-PAP-NSM', before('n44007018005')), ['首:44007018b']);
  // 独立属格修饰全句：在开头、结尾都不放，不论动词在哪（这里母句动词 ἕτερος 不在开头）
  assert.deepEqual(slotsOf('V-PAP-GSM', [clause('44007018a', 3, 7, { verbRange: 'n44007018005' }),
    clause('44007018b', 1, 2, { parentId: '44007018a', modifies: 'n44007018005', verbRange: 'n44007018002' })]), []);
  assert.deepEqual(slotsOf('V-PAP-GSM', after('n44007018003')), []);
});

test('嵌入：母句中间已有嵌入子句时，紧接在母句后面的从句在母句末尾也放占位符', () => {
  const data = buildDiagram({
    title: '测试', isOT: false, texts: [], tokens: TOKENS, morphExpansion: () => null,
    clauses: [
      clause('44007018a', 1, 7, { verbRange: 'n44007018003', subjectRange: 'n44007018004' }),
      clause('44007018b', 2, 2, { parentId: '44007018a', modifies: 'n44007018003', verbRange: 'n44007018002' }),
      clause('44007018c', 8, 9, { parentId: '44007018a', modifies: 'n44007018003', verbRange: 'n44007018009' }),
      clause('44007018d', 10, 12, { parentId: '44007018c', modifies: 'n44007018009', verbRange: 'n44007018010' }),
    ],
  });
  const slots = data.clauses[0].chips.flatMap((chip) => chip.slots ?? []);
  assert.deepEqual(slots.map((slot) => slot.clauseIds), [['44007018b'], ['44007018c', '44007018d']]);
  assert.equal(data.clauses[2].targetSlot, null);
});

test('旧约词干：qal 主动不标，其余按词干类归并，被动另记', () => {
  assert.equal(hebrewStem('HVqp3ms'), null);
  assert.deepEqual(hebrewStem('HVpp3ms'), { name: 'piel', family: 'piel', passive: false });
  assert.deepEqual(hebrewStem('HVPp3ms'), { name: 'pual', family: 'piel', passive: true });
  assert.deepEqual(hebrewStem('HVhi3ms'), { name: 'hiphil', family: 'hiphil', passive: false });
  assert.deepEqual(hebrewStem('HVHp3ms'), { name: 'hophal', family: 'hiphil', passive: true });
  assert.deepEqual(hebrewStem('HVNp3ms'), { name: 'niphal', family: 'niphal', passive: false });
  assert.deepEqual(hebrewStem('HVtp3ms'), { name: 'hithpael', family: 'hithpael', passive: false });
  assert.deepEqual(hebrewStem('AVpp3ms'), { name: 'piel', family: 'piel', passive: false });
  assert.equal(hebrewStem('HNcmsa'), null);
  assert.equal(hebrewStem('V-AAI-3S'), null);
});

test('旧约动词形式与语气：与新约共用 tense、mood', () => {
  assert.deepEqual(hebrewVerb('HVqw3ms'), { tense: 'wayyiqtol', mood: 'ind' });
  assert.deepEqual(hebrewVerb('HVqp3ms'), { tense: 'qatal', mood: 'ind' });
  assert.deepEqual(hebrewVerb('HVqq3ms'), { tense: 'weqatal', mood: 'ind' });
  assert.deepEqual(hebrewVerb('HVqi1cs'), { tense: 'yiqtol', mood: 'ind' });
  assert.deepEqual(hebrewVerb('HVqu3ms'), { tense: 'yiqtol', mood: 'ind' });
  assert.deepEqual(hebrewVerb('HVqv2ms'), { tense: 'yiqtol', mood: 'impv' });
  assert.deepEqual(hebrewVerb('HVqj3ms'), { tense: 'yiqtol', mood: 'opt' });
  assert.deepEqual(hebrewVerb('HVqh1cs'), { tense: 'yiqtol', mood: 'opt' });
  assert.deepEqual(hebrewVerb('HVqsmsa'), { tense: 'ptcp', mood: 'ptcp' });
  assert.deepEqual(hebrewVerb('HVqc1cs'), { tense: 'yiqtol', mood: 'opt' });
  assert.deepEqual(hebrewVerb('HVpc1cp'), { tense: 'yiqtol', mood: 'opt' });
  assert.deepEqual(hebrewVerb('HVqcc'), { tense: 'inf', mood: 'inf' });
  assert.deepEqual(hebrewVerb('AVpp3ms'), { tense: 'qatal', mood: 'ind' });
  assert.deepEqual(hebrewVerb('HNcmsa'), { tense: null, mood: null });
});

test('旧约前置：限定动词句里谓语前含名词性词的成分块标出；连词、否定词、疑问代词、分词句不算；新约不标', () => {
  const ot = (word: number, surface: string, morph: string, after = ' '): Token => ({
    ...token(word, surface, morph), id: `o01001001${String(word).padStart(3, '0')}1`, bcv: 1001001, after,
  });
  const id = (n: number) => `o01001001${String(n).padStart(3, '0')}1`;
  // וְ אֶת־הָאָרֶץ לֹא נָתַן אֱלֹהִים
  const words = [ot(1, 'וְ', 'HC', ''), ot(2, 'אֶת', 'HTo', '־'), ot(3, 'הָ', 'HTd', ''), ot(4, 'אָרֶץ', 'HNcbsa'), ot(5, 'לֹא', 'HTn'),
    ot(6, 'נָתַן', 'HVqp3ms'), ot(7, 'אֱלֹהִים', 'HNcmpa')];
  const base = { ...clause('1001001a', 1, 7), firstWordId: id(1), lastWordId: id(7), verbRange: id(6), subjectRange: id(7) };
  const run = (entity: ClauseEntity, isOT = true) => buildDiagram({ title: '', isOT, clauses: [entity], texts: [], tokens: words, morphExpansion: () => null })
    .clauses[0].chips.map((chip) => `${chip.role ?? '-'}:${chip.wordIds.map((wordId) => Number(wordId.slice(-4, -1))).join(',')}${chip.fronted ? '!' : ''}`);
  assert.deepEqual(run({ ...base, type: 'QtlX' }), ['conj:1', '-:2,3,4,5!', 'v:6', 's:7']);
  // 否定词单独成块时不算前置
  assert.deepEqual(run({ ...base, firstWordId: id(5), type: 'QtlX' }).slice(0, 1), ['-:5']);
  // 分词句：成分在前是常序
  assert.ok(run({ ...base, type: 'Ptcp' }).every((chip) => !chip.endsWith('!')));
  // 疑问代词居首不算
  const what = [ot(1, 'וְ', 'HC', ''), ot(2, 'מָה', 'HPi'), ot(3, 'נָתַן', 'HVqp3ms'), ot(4, 'אֱלֹהִים', 'HNcmpa')];
  const asked = buildDiagram({ title: '', isOT: true, clauses: [{ ...base, type: 'QtlX', firstWordId: id(1), lastWordId: id(4), verbRange: id(3), subjectRange: id(4) }],
    texts: [], tokens: what, morphExpansion: () => null });
  assert.ok(asked.clauses[0].chips.every((chip) => !chip.fronted));
  assert.ok(run({ ...base, type: '' }, false).every((chip) => !chip.endsWith('!')));
});

test('旧约同根不定式强调：不定式独立形与同根限定动词，前后都算；不定式附属形、不同词根不算', () => {
  const w = (id: string, strong: string, morph: string) => ({ id, strong, morph });
  // 创 2:17 מ֥וֹת תָּמֽוּת
  assert.deepEqual(cognateInfinitive([w('a', 'H4191', 'HVqaa'), w('b', 'H4191', 'HVqi2ms')]), ['a', 'b']);
  // 撒上 1:10 וַתִּבְכֶּה בָכֹה：wayyiqtol 在前
  assert.deepEqual(cognateInfinitive([w('a', 'H9001', 'HC'), w('b', 'H1058', 'HVqw3fs'), w('c', 'H1058', 'HVqaa')]), ['b', 'c']);
  assert.deepEqual(cognateInfinitive([w('a', 'H0398', 'HVqcc'), w('b', 'H0398', 'HVqi2ms')]), []);
  assert.deepEqual(cognateInfinitive([w('a', 'H0398', 'HVqaa'), w('b', 'H0398', 'HVqc1cs')]), ['a', 'b']);
  assert.deepEqual(cognateInfinitive([w('a', 'H4191', 'HVqaa'), w('b', 'H1058', 'HVqi3fs')]), []);
});

test('徒 8:28a 迂说结构：ἦν τε ὑποστρέφων καὶ καθήμενος ἐπὶ τοῦ ἅρματος αὐτοῦ 整个是一个谓语块，介词短语跟着 καθήμενος，只在 καί 前折行', () => {
  // 短语树照抄 Macula（syntax_node 390727…390752）；改分块、折行逻辑时这一句的展示不能变
  const surfaces: Array<[string, string, string]> = [
    ['ἦν', 'V-IAI-3S', 'εἰμί'], ['τε', 'CONJ', 'τε'], ['ὑποστρέφων', 'V-PAP-NSM', 'ὑποστρέφω'], ['καὶ', 'CONJ', 'καί'],
    ['καθήμενος', 'V-PNP-NSM', 'κάθημαι'], ['ἐπὶ', 'PREP', 'ἐπί'], ['τοῦ', 'T-GSN', 'ὁ'], ['ἅρματος', 'N-GSN', 'ἅρμα'], ['αὐτοῦ', 'P-GSM', 'αὐτός'],
  ];
  const tokens = surfaces.map(([surface, morph, lemma], i) => token(i + 1, surface, morph, { lemma }));
  const top = [node(1, 'cl', null, 'Conj-CL'), node(2, 'cl', null, 'ClCl2'), node(3, 'cl', null, 'S-V')];
  const beVerb = [...top, node(4, 'vp', 'v', 'BeVerb')];
  const either = [...beVerb, node(5, 'vp', null, 'EitherOrVp')];
  const first = [...either, node(6, null)];
  const second = [...either, node(7, null)];
  const sitting = [...second, node(8, 'cl', null, 'V-ADV')];
  const pp = [...sitting, node(9, 'pp', 'adv', 'PrepNp')];
  const det = [...pp, node(10, 'np', null, 'DetNP')];
  const ofNp = [...det, node(11, 'np', null, 'NPofNP')];
  const syntax = syntaxOf([
    [1, null, beVerb], [2, null, first], [3, null, first], [4, null, second], [5, 'v', sitting],
    [6, null, pp], [7, null, det], [8, null, ofNp], [9, null, ofNp],
  ]);
  const data = buildDiagram({ title: '', isOT: false, tokens, morphExpansion: () => null, syntax, texts: [],
    clauses: [clause('44007018a', 1, 9, { verbRange: 'n44007018001-n44007018005' })] });
  const chips = data.clauses[0].chips;
  assert.deepEqual(chips.map((chip) => `${chip.role}:${chip.wordIds.map((id) => Number(id.slice(-3))).join(',')}`), ['v:1,2,3,4,5,6,7,8,9']);
  // 块太宽要折行时，最强的断点只有 καί 之前一处：ἦν τε ὑποστρέφων ｜ καὶ καθήμενος ἐπὶ τοῦ ἅρματος αὐτοῦ（后置的 τε 前不断）
  const pauses = chips[0].pauses!;
  const strongest = Math.max(...pauses.slice(0, -1));
  assert.deepEqual(pauses.slice(0, -1).flatMap((pause, i) => (pause === strongest ? [surfaces[i + 1][0]] : [])), ['καὶ']);
  assert.ok(pauses.every((pause) => pause < PAUSE_FORCED));
  // καθήμενος 与它的介词短语之间不是断点，介词、冠词之后不断
  assert.ok(pauses[4] < pauses[2] && pauses[5] === PAUSE_JOINED && pauses[6] === PAUSE_JOINED);
});

test('论元子句：徒 8:30b αὐτοῦ ἀναγινώσκοντος … 是 30a ἤκουσεν 的宾语，连线上标「宾语」；以上点引出的直接引语标「引语」；框头仍是「从句」', () => {
  // 徒 8:30 προσδραμὼν δὲ ὁ Φίλιππος ἤκουσεν αὐτοῦ ἀναγινώσκοντος Ἠσαΐαν … καὶ εἶπεν· ἆρά γε γινώσκεις…（短语树照抄 Macula，略去无关成分）
  const surfaces: Array<[string, string]> = [
    ['ἤκουσεν', 'V-AAI-3S'], ['αὐτοῦ', 'P-GSM'], ['ἀναγινώσκοντος', 'V-PAP-GSM'], ['καὶ', 'CONJ'], ['εἶπεν·', 'V-2AAI-3S'], ['γινώσκεις', 'V-PAI-2S'],
  ];
  const tokens = surfaces.map(([surface, morph], i) => token(i + 1, surface, morph));
  const heard = node(1, 'cl', null, 'ADV-S-V-O');
  const reading = node(2, 'cl', 'o', 'S-V-O');
  const said = node(3, 'cl', null, 'ClCl');
  const question = node(4, 'cl', 'o', 'V-O');
  const syntax = syntaxOf([[1, 'v', [heard]], [2, 's', [heard, reading]], [3, 'v', [heard, reading]], [4, null, []], [5, 'v', [said]], [6, 'v', [said, question]]]);
  const texts: ClauseText[] = [{ bcv: 44007018, sub: 'a', translationSpan: 1, formatted: JSON.stringify([{ text: '听见' }]), paraTitle: null,
    renderings: [{ tokens: 'n44007018001', zh: '听见' }, { tokens: 'n44007018005', zh: '说' }], alternatives: [], sources: ['ai'], version: 0 }];
  const data = buildDiagram({ title: '', isOT: false, tokens, morphExpansion: () => null, syntax, texts, clauses: [
    clause('44007018a', 1, 1, { verbRange: 'n44007018001' }),
    clause('44007018b', 2, 3, { parentId: '44007018a', modifies: 'n44007018001', verbRange: 'n44007018003', subjectRange: 'n44007018002' }),
    clause('44007018c', 4, 5, { verbRange: 'n44007018005' }),
    clause('44007018d', 6, 6, { parentId: '44007018c', modifies: 'n44007018005', verbRange: 'n44007018006' }),
  ] });
  // 框头标签|说明行|连线上的标签
  const show = (id: string) => { const c = data.clauses.find((item) => item.id === id)!; return `${c.label}|${c.link}|${c.wireLabel}`; };
  assert.equal(show('44007018b'), '从句|作“听见”的宾语|宾语');
  assert.equal(show('44007018d'), '从句|“说”的内容|引语');
  assert.equal(data.clauses.find((item) => item.id === '44007018a')!.wireLabel, null);
});

test('论元子句：引导词另成一层（徒 16:19c ὅτι ἐξῆλθεν …，外层 that-VP 是 o、内层 V-S 没有角色），仍标「宾语」', () => {
  // ἰδόντες ὅτι ἐξῆλθεν ἡ ἐλπίς（短语树照抄 Macula，略去无关成分）
  const surfaces: Array<[string, string]> = [['ἰδόντες', 'V-2AAP-NPM'], ['ὅτι', 'CONJ'], ['ἐξῆλθεν', 'V-2AAI-3S'], ['ἡ', 'T-NSF'], ['ἐλπὶς', 'N-NSF']];
  const tokens = surfaces.map(([surface, morph], i) => token(i + 1, surface, morph));
  const seeing = node(1, 'cl', 'adv', 'ClCl');
  const that = node(2, 'cl', 'o', 'that-VP');
  const went = node(3, 'cl', null, 'V-S');
  const hope = node(4, 'np', 's', 'DetNP');
  const syntax = syntaxOf([[1, 'v', [seeing]], [2, null, [seeing, that]], [3, 'v', [seeing, that, went]], [4, null, [seeing, that, went, hope]], [5, null, [seeing, that, went, hope]]]);
  const texts: ClauseText[] = [{ bcv: 44007018, sub: 'a', translationSpan: 1, formatted: JSON.stringify([{ text: '看见' }]), paraTitle: null,
    renderings: [{ tokens: 'n44007018001', zh: '看见' }], alternatives: [], sources: ['ai'], version: 0 }];
  const data = buildDiagram({ title: '', isOT: false, tokens, morphExpansion: () => null, syntax, texts, clauses: [
    clause('44007018a', 1, 1, { verbRange: 'n44007018001' }),
    clause('44007018b', 2, 5, { parentId: '44007018a', modifies: 'n44007018001', verbRange: 'n44007018003', subjectRange: 'n44007018004-n44007018005' }),
  ] });
  const c = data.clauses.find((item) => item.id === '44007018b')!;
  assert.equal(`${c.link}|${c.wireLabel}`, '作“看见”的宾语|宾语');
  // 外层是 sub-CL（ὡς、εἰ 引出的状语从句，Macula 有时也标 o）：不取外层的角色
  const sub = node(2, 'cl', 'o', 'sub-CL');
  const adverbial = syntaxOf([[1, 'v', [seeing]], [2, null, [seeing, sub]], [3, 'v', [seeing, sub, went]], [4, null, [seeing, sub, went, hope]], [5, null, [seeing, sub, went, hope]]]);
  const other = buildDiagram({ title: '', isOT: false, tokens, morphExpansion: () => null, syntax: adverbial, texts, clauses: [
    clause('44007018a', 1, 1, { verbRange: 'n44007018001' }),
    clause('44007018b', 2, 5, { parentId: '44007018a', modifies: 'n44007018001', verbRange: 'n44007018003', subjectRange: 'n44007018004-n44007018005' }),
  ] }).clauses.find((item) => item.id === '44007018b')!;
  assert.equal(other.wireLabel, null);
});

test('定语与引文：徒 8:32b ἣν ἀνεγίνωσκεν 在名词短语里，标「定语」；αὕτη· 引出的经文 32c ὡς πρόβατον … ἤχθη 标「引语」，同一主干上的后续句（33b τὴν γενεὰν … διηγήσεται）也是引语，不算定语', () => {
  // 徒 8:32 ἡ δὲ περιοχὴ τῆς γραφῆς ἣν ἀνεγίνωσκεν ἦν αὕτη· ὡς πρόβατον … ἤχθη …；33b τὴν γενεὰν αὐτοῦ τίς διηγήσεται（短语树照抄 Macula，略去无关成分）
  const surfaces: Array<[string, string]> = [
    ['περιοχὴ', 'N-NSF'], ['γραφῆς', 'N-GSF'], ['ἣν', 'R-ASF'], ['ἀνεγίνωσκεν', 'V-IAI-3S'], ['ἦν', 'V-IAI-3S'], ['αὕτη·', 'D-NSF'],
    ['ὡς', 'ADV'], ['ἤχθη', 'V-API-3S'], ['τὴν', 'T-ASF'], ['γενεὰν', 'N-ASF'], ['διηγήσεται', 'V-FDI-3S'],
  ];
  const tokens = surfaces.map(([surface, morph], i) => token(i + 1, surface, morph));
  const top = node(1, 'cl', null, 'ClCl');
  const main = node(2, 'cl', 'adv', 'S-VC-P');
  const subject = node(3, 'np', 's', 'DetNP');
  const npCl = node(4, 'np', null, 'NP-CL');
  const relative = node(5, 'cl', null, 'O-V');
  const sheep = node(6, 'cl', null, 'sub-CL');
  const generation = node(7, 'cl', null, 'O-S-V');
  const syntax = syntaxOf([
    [1, null, [top, main, subject]], [2, null, [top, main, subject, npCl]], [3, 'o', [top, main, subject, npCl, relative]], [4, 'v', [top, main, subject, npCl, relative]],
    [5, 'vc', [top, main]], [6, 'p', [top, main]], [7, null, [top, sheep]], [8, 'v', [top, sheep]],
    [9, null, [generation]], [10, null, [generation]], [11, 'v', [generation]],
  ]);
  const data = buildDiagram({ title: '', isOT: false, tokens, morphExpansion: () => null, syntax, texts: [], clauses: [
    clause('44007018a', 1, 6, { verbRange: 'n44007018005' }),
    clause('44007018b', 3, 4, { parentId: '44007018a', modifies: 'n44007018002', verbRange: 'n44007018004' }),
    clause('44007018c', 7, 8, { parentId: '44007018a', modifies: 'n44007018006', verbRange: 'n44007018008' }),
    clause('44007018d', 9, 11, { parentId: '44007018a', modifies: 'n44007018006', verbRange: 'n44007018011' }),
  ] });
  const wire = (id: string) => data.clauses.find((item) => item.id === id)!.wireLabel;
  assert.equal(wire('44007018b'), '定语');
  assert.equal(wire('44007018c'), '引语');
  assert.equal(wire('44007018d'), '引语');
  assert.ok(data.clauses.every((item) => item.label === '主句' || item.label === '从句'));
});

test('引语：徒 9:5c ὁ δέ 省去说话动词换人说话，指向 ὁ 的 5d ἐγώ εἰμι Ἰησοῦς 与后续的 6a ἀλλὰ ἀνάστηθι 都标「引语」，没有上点也算；5e ὃν σὺ διώκεις 仍是定语', () => {
  const surfaces: Array<[string, string]> = [
    ['ὁ', 'T-NSM'], ['δέ', 'CONJ'], ['ἐγώ', 'P-1NS'], ['εἰμι', 'V-PAI-1S'], ['Ἰησοῦς', 'N-NSM-P'], ['ὃν', 'R-ASM'], ['σὺ', 'P-2NS'], ['διώκεις·', 'V-PAI-2S'],
    ['ἀλλὰ', 'CONJ'], ['ἀνάστηθι', 'V-2AAM-2S'],
  ];
  const tokens = surfaces.map(([surface, morph], i) => token(i + 1, surface, morph));
  const data = buildDiagram({ title: '', isOT: false, tokens, morphExpansion: () => null, texts: [], clauses: [
    clause('44007018a', 1, 2, { subjectRange: 'n44007018001' }),
    clause('44007018b', 3, 5, { parentId: '44007018a', modifies: 'n44007018001', verbRange: 'n44007018004' }),
    clause('44007018c', 6, 8, { parentId: '44007018b', modifies: 'n44007018005', verbRange: 'n44007018008' }),
    clause('44007018d', 9, 10, { parentId: '44007018a', modifies: 'n44007018001', verbRange: 'n44007018010' }),
  ] });
  const wire = (id: string) => data.clauses.find((item) => item.id === id)!.wireLabel;
  assert.equal(wire('44007018b'), '引语');
  assert.equal(wire('44007018c'), '定语');
  assert.equal(wire('44007018d'), '引语');
});

test('引语：徒 17:18d οἱ δέ 下，指 οἱ 的 18e 是引语；指 οἱ δέ 整句的 18f ὅτι… 是叙述者的说明，不算引语', () => {
  const surfaces: Array<[string, string]> = [
    ['οἱ', 'T-NPM'], ['δέ·', 'CONJ'], ['δοκεῖ', 'V-PAI-3S'], ['εἶναι,', 'V-PAN'], ['ὅτι', 'CONJ'], ['εὐηγγελίζετο', 'V-IMI-3S'],
  ];
  const tokens = surfaces.map(([surface, morph], i) => token(i + 1, surface, morph));
  const data = buildDiagram({ title: '', isOT: false, tokens, morphExpansion: () => null, texts: [], clauses: [
    clause('44007018a', 1, 2, { subjectRange: 'n44007018001' }),
    clause('44007018b', 3, 4, { parentId: '44007018a', modifies: 'n44007018001', verbRange: 'n44007018003' }),
    clause('44007018c', 5, 6, { parentId: '44007018a', modifies: 'n44007018001-n44007018002', verbRange: 'n44007018006' }),
  ] });
  const wire = (id: string) => data.clauses.find((item) => item.id === id)!.wireLabel;
  assert.equal(wire('44007018b'), '引语');
  assert.notEqual(wire('44007018c'), '引语');
  // 18f 修饰 18d 全部的词：修饰全句，连线指到母句框
  const f = data.clauses.find((item) => item.id === '44007018c')!;
  assert.equal(f.wholeClause, true);
  assert.equal(f.link, '修饰全句');
});

test('引语：徒 15:15b καθὼς γέγραπται 后是逗号，指向 γέγραπται 的经文 16a、16b 也标「引语」', () => {
  const surfaces: Array<[string, string, string]> = [
    ['συμφωνοῦσιν', 'V-PAI-3P', 'G4856'], ['καθὼς', 'CONJ', 'G2531'], ['γέγραπται,', 'V-RPI-3S', 'G1125'],
    ['μετὰ', 'PREP', 'G3326'], ['ταῦτα', 'D-APN', 'G3778'], ['ἀναστρέψω', 'V-FAI-1S', 'G0390'], ['καὶ', 'CONJ', 'G2532'], ['ἀνοικοδομήσω', 'V-FAI-1S', 'G0456'],
  ];
  const tokens = surfaces.map(([surface, morph, strong], i) => token(i + 1, surface, morph, { strong }));
  const data = buildDiagram({ title: '', isOT: false, tokens, morphExpansion: () => null, texts: [], clauses: [
    clause('44007018a', 1, 1, { verbRange: 'n44007018001' }),
    clause('44007018b', 2, 3, { parentId: '44007018a', modifies: 'n44007018001', verbRange: 'n44007018003' }),
    clause('44007018c', 4, 6, { parentId: '44007018b', modifies: 'n44007018003', verbRange: 'n44007018006' }),
    clause('44007018d', 7, 8, { parentId: '44007018b', modifies: 'n44007018003', verbRange: 'n44007018008' }),
  ] });
  const wire = (id: string) => data.clauses.find((item) => item.id === id)!.wireLabel;
  assert.equal(wire('44007018b'), null);
  assert.equal(wire('44007018c'), '引语');
  assert.equal(wire('44007018d'), '引语');
});

test('引语（旧约）：排在 אמר 之前的时间从句（撒上 17:55a וְכִרְאוֹת שָׁאוּל）不是引语，之后的 55d 才是', () => {
  const surfaces: Array<[string, string, string]> = [
    ['כִרְאוֹת', 'HVqcc', 'H7200G'], ['שָׁאוּל', 'HNpm', 'H7586'], ['אָמַר', 'HVqp3ms', 'H0559'], ['אַבְנֵר', 'HNpm', 'H0074'],
    ['בֶּן־', 'HNcmsc', 'H1121A'], ['מִי', 'HTi', 'H4310'],
  ];
  const tokens = surfaces.map(([surface, morph, strong], i) => token(i + 1, surface, morph, { strong }));
  const data = buildDiagram({ title: '', isOT: true, tokens, morphExpansion: () => null, texts: [], clauses: [
    clause('44007018a', 1, 2, { type: 'InfC', parentId: '44007018b', modifies: 'n44007018003', verbRange: 'n44007018001', subjectRange: 'n44007018002' }),
    clause('44007018b', 3, 4, { type: 'Qtl0', verbRange: 'n44007018003' }),
    clause('44007018c', 5, 6, { type: 'NmCl', parentId: '44007018b', modifies: 'n44007018003' }),
  ] });
  const show = (id: string) => { const c = data.clauses.find((item) => item.id === id)!; return `${c.wireLabel}|${c.link}`; };
  assert.equal(show('44007018a'), 'null|修饰“אָמַר”');
  assert.equal(show('44007018c'), '引语|“אָמַר”的内容');
});

test('引语：徒 18:27c ἔγραψαν 下的状语分词 27b、不定式 27d 不是引语，27d 是「宾语」', () => {
  const surfaces: Array<[string, string, string]> = [
    ['προτρεψάμενοι', 'V-AMP-NPM', 'G4389'], ['οἱ', 'T-NPM', 'G3588'], ['ἀδελφοὶ', 'N-NPM', 'G0080'], ['ἔγραψαν', 'V-2AAI-3P', 'G1125'],
    ['τοῖς', 'T-DPM', 'G3588'], ['μαθηταῖς', 'N-DPM', 'G3101'], ['ἀποδέξασθαι', 'V-ADN', 'G0588'], ['αὐτόν', 'P-ASM', 'G0846'],
  ];
  const tokens = surfaces.map(([surface, morph, strong], i) => token(i + 1, surface, morph, { strong }));
  const wrote = node(1, 'cl', null, 'ClCl');
  const welcome = node(2, 'cl', 'o', 'V-O');
  const syntax = syntaxOf([[1, 'v', [wrote]], [4, 'v', [wrote]], [7, 'v', [wrote, welcome]], [8, 'o', [wrote, welcome]]]);
  const data = buildDiagram({ title: '', isOT: false, tokens, morphExpansion: () => null, syntax, texts: [], clauses: [
    clause('44007018a', 1, 1, { parentId: '44007018b', modifies: 'n44007018004', verbRange: 'n44007018001' }),
    clause('44007018b', 2, 6, { verbRange: 'n44007018004', subjectRange: 'n44007018002-n44007018003' }),
    clause('44007018c', 7, 8, { parentId: '44007018b', modifies: 'n44007018004', verbRange: 'n44007018007' }),
  ] });
  const wire = (id: string) => data.clauses.find((item) => item.id === id)!.wireLabel;
  assert.equal(wire('44007018a'), null);
  assert.equal(wire('44007018c'), '宾语');
});

test('引语：徒 15:23a γράψαντες διὰ χειρὸς αὐτῶν· 后的书信有引语起点，23b 与同挂 γράψαντες 的 25a 都标「引语」', () => {
  const surfaces: Array<[string, string, string]> = [
    ['γράψαντες', 'V-AAP-NPM', 'G1125'], ['διὰ', 'PREP', 'G1223'], ['χειρὸς', 'N-GSF', 'G5495'], ['αὐτῶν', 'P-GPM', 'G0846'],
    ['οἱ', 'T-NPM', 'G3588'], ['ἀπόστολοι', 'N-NPM', 'G0652'], ['ἔδοξεν', 'V-AAI-3S', 'G1380'], ['ἡμῖν', 'P-1DP', 'G1473'],
  ];
  const tokens = surfaces.map(([surface, morph, strong], i) => token(i + 1, surface, morph, { strong, speechStart: i === 4 }));
  const data = buildDiagram({ title: '', isOT: false, tokens, morphExpansion: () => null, texts: [], clauses: [
    clause('44007018a', 1, 4, { verbRange: 'n44007018001' }),
    clause('44007018b', 5, 6, { parentId: '44007018a', modifies: 'n44007018001' }),
    clause('44007018c', 7, 8, { parentId: '44007018a', modifies: 'n44007018001', verbRange: 'n44007018007' }),
  ] });
  const wire = (id: string) => data.clauses.find((item) => item.id === id)!.wireLabel;
  assert.equal(wire('44007018b'), '引语');
  assert.equal(wire('44007018c'), '引语');
});

test('引语：徒 15:13c λέγων 后 THGNT 是逗号，校勘本标的引语起点（speechStart）照样引出引语，13d 与同挂 λέγων 的 14a 都标「引语」', () => {
  const surfaces: Array<[string, string, string]> = [
    ['ἀπεκρίθη', 'V-ADI-3S', 'G0611'], ['Ἰάκωβος', 'N-NSM-P', 'G2385'], ['λέγων,', 'V-PAP-NSM', 'G3004'],
    ['ἄνδρες', 'N-VPM', 'G0435'], ['ἀκούσατέ', 'V-AAM-2P', 'G0191'], ['Συμεὼν', 'N-NSM-P', 'G4826'], ['ἐξηγήσατο', 'V-ADI-3S', 'G1834'],
  ];
  const tokens = surfaces.map(([surface, morph, strong], i) => token(i + 1, surface, morph, { strong, speechStart: i === 3 }));
  const data = buildDiagram({ title: '', isOT: false, tokens, morphExpansion: () => null, texts: [], clauses: [
    clause('44007018a', 1, 2, { verbRange: 'n44007018001' }),
    clause('44007018b', 3, 3, { parentId: '44007018a', modifies: 'n44007018001', verbRange: 'n44007018003' }),
    clause('44007018c', 4, 5, { parentId: '44007018b', modifies: 'n44007018003', verbRange: 'n44007018005' }),
    clause('44007018d', 6, 7, { parentId: '44007018b', modifies: 'n44007018003', verbRange: 'n44007018007' }),
  ] });
  const wire = (id: string) => data.clauses.find((item) => item.id === id)!.wireLabel;
  assert.equal(wire('44007018c'), '引语');
  assert.equal(wire('44007018d'), '引语');
});

test('引语：徒 10:19b εἶπεν αὐτῷ τὸ πνεῦμα· 上点在说话人后面，指向说话动词的 19c ἰδοὺ… 与后续的 20a 都标「引语」', () => {
  const surfaces: Array<[string, string, string]> = [
    ['εἶπεν', 'V-2AAI-3S', 'G2036'], ['αὐτῷ', 'P-DSM', 'G0846'], ['τὸ', 'T-NSN', 'G3588'], ['πνεῦμα·', 'N-NSN', 'G4151'],
    ['ἰδοὺ', 'INJ', 'G2400'], ['ζητοῦντές', 'V-PAP-NPM', 'G2212'], ['ἀλλὰ', 'CONJ', 'G0235'], ['κατάβηθι', 'V-2AAM-2S', 'G2597'],
  ];
  const tokens = surfaces.map(([surface, morph, strong], i) => token(i + 1, surface, morph, { strong }));
  const data = buildDiagram({ title: '', isOT: false, tokens, morphExpansion: () => null, texts: [], clauses: [
    clause('44007018a', 1, 4, { verbRange: 'n44007018001', subjectRange: 'n44007018003-n44007018004' }),
    clause('44007018b', 5, 6, { parentId: '44007018a', modifies: 'n44007018001', verbRange: 'n44007018006' }),
    clause('44007018c', 7, 8, { parentId: '44007018a', modifies: 'n44007018001', verbRange: 'n44007018008' }),
  ] });
  const wire = (id: string) => data.clauses.find((item) => item.id === id)!.wireLabel;
  assert.equal(wire('44007018b'), '引语');
  assert.equal(wire('44007018c'), '引语');
});

test('引语：徒 13:40b τὸ εἰρημένον ἐν τοῖς προφήταις· 指向 εἰρημένον（ἐρέω）的 41a ἴδετε… 与后续的 41b 都标「引语」', () => {
  const surfaces: Array<[string, string, string]> = [
    ['ἐπέλθῃ', 'V-2AAS-3S', 'G1904'], ['τὸ', 'T-NSN', 'G3588'], ['εἰρημένον', 'V-RPP-NSN', 'G2046'], ['ἐν', 'PREP', 'G1722'], ['τοῖς', 'T-DPM', 'G3588'], ['προφήταις·', 'N-DPM', 'G4396'],
    ['ἴδετε', 'V-2AAM-2P', 'G3708'], ['οἱ', 'T-NPM', 'G3588'], ['καταφρονηταί', 'N-NPM', 'G2707'], ['θαυμάσατε', 'V-AAM-2P', 'G2296'],
  ];
  const tokens = surfaces.map(([surface, morph, strong], i) => token(i + 1, surface, morph, { strong }));
  const data = buildDiagram({ title: '', isOT: false, tokens, morphExpansion: () => null, texts: [], clauses: [
    clause('44007018a', 1, 6, { verbRange: 'n44007018001' }),
    clause('44007018b', 7, 9, { parentId: '44007018a', modifies: 'n44007018003', verbRange: 'n44007018007' }),
    clause('44007018c', 10, 10, { parentId: '44007018a', modifies: 'n44007018003', verbRange: 'n44007018010' }),
  ] });
  const wire = (id: string) => data.clauses.find((item) => item.id === id)!.wireLabel;
  assert.equal(wire('44007018b'), '引语');
  assert.equal(wire('44007018c'), '引语');
});

test('同位语：徒 8:38c 主语是 ἀμφότεροι，Macula 另标作主语的 ὅ τε Φίλιππος καὶ ὁ εὐνοῦχος 显示为同位语；与主语同一成分里没标进主语的词不算', () => {
  // κατέβησαν ἀμφότεροι εἰς τὸ ὕδωρ, ὅ τε Φίλιππος καὶ ὁ εὐνοῦχος（短语树照抄 Macula：ἀμφότεροι 是 adv，句末一串是 s）
  const surfaces: Array<[string, string]> = [
    ['κατέβησαν', 'V-2AAI-3P'], ['ἀμφότεροι', 'A-NPM'], ['εἰς', 'PREP'], ['τὸ', 'T-ASN'], ['ὕδωρ,', 'N-ASN'],
    ['ὅ', 'T-NSM'], ['τε', 'CONJ'], ['Φίλιππος', 'N-NSM-P'], ['καὶ', 'CONJ'], ['ὁ', 'T-NSM'], ['εὐνοῦχος', 'N-NSM'],
  ];
  const tokens = surfaces.map(([surface, morph], i) => token(i + 1, surface, morph));
  const c = node(1, 'cl', null, 'V-ADV-ADV-S');
  const pp = node(2, 'pp', 'adv', 'PrepNp');
  const both = node(3, 'np', 's', 'aNpaNp');
  const syntax = syntaxOf([[1, 'v', [c]], [2, 'adv', [c]], [3, null, [c, pp]], [4, null, [c, pp]], [5, null, [c, pp]],
    ...[6, 7, 8, 9, 10, 11].map((n): [number, string | null, SyntaxNode[]] => [n, null, [c, both]])]);
  const run = (subjectRange: string) => buildDiagram({ title: '', isOT: false, tokens, morphExpansion: () => null, syntax, texts: [],
    clauses: [clause('44007018a', 1, 11, { verbRange: 'n44007018001', subjectRange })] }).clauses[0].chips
    .map((chip) => `${chip.role}:${chip.wordIds.map((id) => Number(id.slice(-3))).join(',')}`);
  assert.deepEqual(run('n44007018002'), ['v:1', 's:2', 'adv:3,4,5', 'appos:6,7,8,9,10,11']);
  // 同位语配给主语块（结构图用双线连起来）
  const chips = buildDiagram({ title: '', isOT: false, tokens, morphExpansion: () => null, syntax, texts: [],
    clauses: [clause('44007018a', 1, 11, { verbRange: 'n44007018001', subjectRange: 'n44007018002' })] }).clauses[0].chips;
  assert.equal(chips[3].apposOf, 1);
  // 主语只标了 Φίλιππος 这类与 Macula 主语同一成分的情形：其余词不当同位语
  assert.ok(!run('n44007018008').some((chip) => chip.startsWith('appos')));
});

test('同位语：Macula 的主语成分是同位结构、两部分被谓语隔开（徒 9:17e ὁ κύριος ἀπέσταλκέν με, Ἰησοῦς），分析的主语之外那一部分是同位语，配给主语块', () => {
  const surfaces: Array<[string, string]> = [['ὁ', 'T-NSM'], ['κύριος', 'N-NSM'], ['ἀπέσταλκέν', 'V-RAI-3S'], ['με', 'P-1AS'], ['Ἰησοῦς', 'N-NSM-P']];
  const tokens = surfaces.map(([surface, morph], i) => token(i + 1, surface, morph));
  const c = node(1, 'cl', null, 'S-V-O');
  const subject = node(2, 'np', 's', 'Np-Appos');
  const lord = node(3, 'np', null, 'DetNP');
  const jesus = node(4, 'np', null, 'Np-Appos');
  const object = node(5, 'np', 'o', null);
  const syntax = syntaxOf([[1, null, [c, subject, lord]], [2, null, [c, subject, lord]], [3, 'v', [c]], [4, null, [c, object]], [5, null, [c, subject, jesus]]]);
  const chips = buildDiagram({ title: '', isOT: false, tokens, morphExpansion: () => null, syntax, texts: [],
    clauses: [clause('44007018a', 1, 5, { verbRange: 'n44007018003', subjectRange: 'n44007018001-n44007018002' })] }).clauses[0].chips;
  assert.deepEqual(chips.map((chip) => `${chip.role}:${chip.wordIds.map((id) => Number(id.slice(-3))).join(',')}`), ['s:1,2', 'v:3', 'o:4', 'appos:5']);
  assert.equal(chips[3].apposOf, 0);
});

test('同位语：一个成分整个是 Macula 的同位结构（Np-Appos）时拆开成对，徒 8:28 宾语 τὸν προφήτην ＝ Ἠσαΐαν；带冠词分词这类定语部分不拆', () => {
  const surfaces: Array<[string, string]> = [['ἀνεγίνωσκεν', 'V-IAI-3S'], ['τὸν', 'T-ASM'], ['προφήτην', 'N-ASM'], ['Ἠσαΐαν', 'N-ASM-P']];
  const tokens = surfaces.map(([surface, morph], i) => token(i + 1, surface, morph));
  const c = node(1, 'cl', null, 'V-O');
  const appos = node(2, 'np', 'o', 'Np-Appos');
  const prophet = node(3, 'np', null, 'DetNP');
  const run = (second: SyntaxNode) => buildDiagram({ title: '', isOT: false, tokens, morphExpansion: () => null, texts: [],
    syntax: syntaxOf([[1, 'v', [c]], [2, null, [c, appos, prophet]], [3, null, [c, appos, prophet]], [4, null, [c, appos, second]]]),
    clauses: [clause('44007018a', 1, 4, { verbRange: 'n44007018001' })] }).clauses[0].chips;
  const chips = run(node(4, 'np', null, 'NP'));
  assert.deepEqual(chips.map((chip) => `${chip.role}:${chip.wordIds.map((id) => Number(id.slice(-3))).join(',')}`), ['v:1', 'o:2,3', 'appos:4']);
  assert.equal(chips[2].apposOf, 1);
  assert.deepEqual(run(node(4, 'np', null, 'DetCL')).map((chip) => chip.role), ['v', 'o']);
});

test('同位语：第一部分以冠词开头、没有名词代词的不拆（徒 17:19e ἡ καινὴ αὕτη ἡ ὑπὸ σοῦ λαλουμένη διδαχή 是一个名词短语）', () => {
  const surfaces: Array<[string, string]> = [['τίς', 'I-NSF'], ['ἡ', 'T-NSF'], ['καινὴ', 'A-NSF'], ['αὕτη', 'D-NSF'],
    ['ἡ', 'T-NSF'], ['λαλουμένη', 'V-PPP-NSF'], ['διδαχή', 'N-NSF']];
  const tokens = surfaces.map(([surface, morph], i) => token(i + 1, surface, morph));
  const c = node(1, 'cl', null, 'P-S');
  const appos = node(2, 'np', 's', 'Np-Appos');
  const first = node(3, 'np', null, 'DetAdj');
  const second = node(4, 'np', null, 'DetNP');
  const syntax = syntaxOf([[1, 'p', [c]], [2, null, [c, appos, first]], [3, null, [c, appos, first]], [4, null, [c, appos, first]],
    [5, null, [c, appos, second]], [6, null, [c, appos, second]], [7, null, [c, appos, second]]]);
  const chips = buildDiagram({ title: '', isOT: false, tokens, morphExpansion: () => null, syntax, texts: [],
    clauses: [clause('44007018a', 1, 7, { subjectRange: 'n44007018002-n44007018007' })] }).clauses[0].chips;
  assert.ok(!chips.some((chip) => chip.role === 'appos'));
});

test('同位语：同位结构第一部分的中心词被谓语隔在前面的块里（徒 16:1b 主语 μαθητής τις ｜ ὀνόματι Τιμόθεος ＝ υἱὸς …），同位语配给主语块', () => {
  const surfaces: Array<[string, string]> = [['μαθητής', 'N-NSM'], ['τις', 'X-NSM'], ['ἦν', 'V-IAI-3S'], ['ἐκεῖ', 'ADV'],
    ['ὀνόματι', 'N-DSN'], ['Τιμόθεος', 'N-NSM-P'], ['υἱὸς', 'N-NSM'], ['γυναικὸς', 'N-GSF']];
  const tokens = surfaces.map(([surface, morph], i) => token(i + 1, surface, morph));
  const c = node(1, 'cl', null, 'ClCl2');
  const subject = node(2, 'np', 's', 'NP-CL');
  const appos = node(3, 'np', null, 'Np-Appos');
  const disciple = node(4, 'np', null, 'NpAdjp');
  const named = node(5, 'cl', null, 'ADV-P');
  const son = node(6, 'np', null, 'NPofNP');
  const syntax = syntaxOf([[1, null, [c, subject, appos, disciple]], [2, null, [c, subject, appos, disciple]], [3, 'vc', [c]], [4, 'p', [c]],
    [5, 'adv', [c, subject, appos, disciple, named]], [6, 'p', [c, subject, appos, disciple, named]], [7, null, [c, subject, appos, son]], [8, null, [c, subject, appos, son]]]);
  const chips = buildDiagram({ title: '', isOT: false, tokens, morphExpansion: () => null, syntax, texts: [],
    clauses: [clause('44007018a', 1, 8, { verbRange: 'n44007018003', subjectRange: 'n44007018001-n44007018002' })] }).clauses[0].chips;
  assert.deepEqual(chips.map((chip) => `${chip.role}:${chip.wordIds.map((id) => Number(id.slice(-3))).join(',')}`), ['s:1,2', 'v:3', 'p:4', 'null:5,6', 'appos:7,8']);
  assert.equal(chips[4].apposOf, 0);
});

test('同位语：旧约也按 Np-Appos 拆（创 7:16a 主语 הַבָּאִים ｜ 同位语 זָכָר וּנְקֵבָה מִכָּל־בָּשָׂר）；直属部分都是单词的 יְהוָה אֱלֹהִים 不拆', () => {
  const ot = (word: number, surface: string, morph: string, after = ' '): Token => ({
    ...token(word, surface, morph), id: `o01007016${String(word).padStart(3, '0')}1`, bcv: 1007016, after,
  });
  const words = [ot(1, 'הַ', 'HTd', ''), ot(2, 'בָּאִים', 'HVqrmpa'), ot(3, 'זָכָר', 'HNcmsa'), ot(4, 'וּ', 'HC', ''), ot(5, 'נְקֵבָה', 'HNcfsa'),
    ot(6, 'מִ', 'HR', ''), ot(7, 'כָּל', 'HNcmsc', '־'), ot(8, 'בָּשָׂר', 'HNcmsa'), ot(9, 'בָּאוּ', 'HVqp3cp')];
  const c = node(1, 'cl', null, 'S-V');
  const appos = node(2, 'np', null, 'Np-Appos');
  const entered = node(3, 'np', null, 'DetNP');
  const kinds = node(4, 'np', null, 'NpPp');
  const paths: SyntaxNode[][] = [[c, appos, entered], [c, appos, entered], ...[3, 4, 5, 6, 7, 8].map(() => [c, appos, kinds]), [c]];
  const syntax = new Map(words.map((word, i) => [word.id, { role: i === 8 ? 'v' : null, path: paths[i] }]));
  const entity = { ...clause('1007016a', 1, 9), firstWordId: words[0].id, lastWordId: words[8].id, verbRange: words[8].id, subjectRange: `${words[0].id}-${words[7].id}` };
  const chips = buildDiagram({ title: '', isOT: true, clauses: [entity], texts: [], tokens: words, morphExpansion: () => null, syntax }).clauses[0].chips;
  assert.deepEqual(chips.map((chip) => `${chip.role}:${chip.wordIds.map((id) => Number(id.slice(-4, -1))).join(',')}`), ['s:1,2', 'appos:3,4,5,6,7,8', 'v:9']);
  assert.equal(chips[1].apposOf, 0);
  // 两个词直接挂在 Np-Appos 下、不分层：不拆
  const flat = new Map(words.map((word, i) => [word.id, { role: i === 8 ? 'v' : null, path: i === 8 ? [c] : [c, appos] }]));
  const whole = buildDiagram({ title: '', isOT: true, clauses: [entity], texts: [], tokens: words, morphExpansion: () => null, syntax: flat }).clauses[0].chips;
  assert.deepEqual(whole.map((chip) => chip.role), ['s', 'v']);
});

test('名词句没有谓语时以主语定子句结点：创 30:33c כֹּל אֲשֶׁר אֵינֶ נּוּ נָקֹד וְטָלוּא 分出先行词、否定（状语）、主语、表语，不再连成一块', () => {
  const ot = (word: number, surface: string, morph: string, after = ' '): Token => ({
    ...token(word, surface, morph), id: `o01030033${String(word).padStart(3, '0')}1`, bcv: 1030033, after,
  });
  const words = [ot(1, 'כֹּל', 'HNcmsa'), ot(2, 'אֲשֶׁר', 'HTr'), ot(3, 'אֵינֶ', 'HNcmsc', ''), ot(4, 'נּוּ', 'HSp3ms'), ot(5, 'נָקֹד', 'HAamsa'), ot(6, 'וְ', 'HC', ''), ot(7, 'טָלוּא', 'HVqsmsa')];
  const relp = node(1, 'np', null, 'NpRelp');
  const rel = node(2, 'cl', null, 'relCL');
  const nominal = node(3, 'cl', null, 'ADV-S-P');
  const predicate = node(4, 'np', 'p', 'NpaNp');
  const roles: Array<string | null> = [null, null, 'adv', 's', null, null, null];
  const paths: SyntaxNode[][] = [[relp], [relp, rel], [relp, rel, nominal], [relp, rel, nominal], ...[5, 6, 7].map(() => [relp, rel, nominal, predicate])];
  const syntax = new Map(words.map((word, i) => [word.id, { role: roles[i], path: paths[i] }]));
  const entity = { ...clause('1030033c', 1, 7), firstWordId: words[0].id, lastWordId: words[6].id, type: 'NmCl', verbRange: null, subjectRange: words[3].id };
  const chips = buildDiagram({ title: '', isOT: true, clauses: [entity], texts: [], tokens: words, morphExpansion: () => null, syntax }).clauses[0].chips;
  assert.deepEqual(chips.map((chip) => `${chip.role}:${chip.wordIds.map((id) => Number(id.slice(-4, -1))).join(',')}`), ['null:1,2', 'adv:3', 's:4', 'p:5,6,7']);
});

test('没有动词、没有主语的关系从句：关系词不算在内，取从句自己的子句结点，介词短语是表语，不沿用先行词在母句里的成分（撒上 30:4b אֲשֶׁר־אִתּוֹ）', () => {
  const ot = (word: number, surface: string, morph: string, after = ' '): Token => ({
    ...token(word, surface, morph), id: `o09030004${String(word).padStart(3, '0')}1`, bcv: 9030004, after,
  });
  const words = [ot(1, 'וַיִּשָּׂא', 'HVqw3ms'), ot(2, 'הָעָם', 'HNcmsa'), ot(3, 'אֲשֶׁר', 'HTr', '־'), ot(4, 'אִתּ', 'HR', ''), ot(5, 'וֹ', 'HSp3ms')];
  const main = node(1, 'cl', null, 'V-S-O');
  const people = node(2, 'np', 's', 'NpRelp');
  const rel = node(3, 'relp', null, 'relCL');
  const nominal = node(4, 'cl', null, 'P2CL');
  const phrase = node(5, 'pp', 'p', 'PrepNp');
  const paths: SyntaxNode[][] = [[main], [main, people], [main, people, rel], ...[4, 5].map(() => [main, people, rel, nominal, phrase])];
  const syntax = new Map(words.map((word, i) => [word.id, { role: i === 0 ? 'v' : null, path: paths[i] }]));
  const parent = { ...clause('9030004a', 1, 2), firstWordId: words[0].id, lastWordId: words[1].id, type: 'wayyiqtol', verbRange: words[0].id, subjectRange: words[1].id };
  const relative = { ...clause('9030004b', 3, 5), firstWordId: words[2].id, lastWordId: words[4].id, type: 'NmCl', parentId: parent.id, modifies: words[1].id, verbRange: null, subjectRange: null };
  const chips = buildDiagram({ title: '', isOT: true, clauses: [parent, relative], texts: [], tokens: words, morphExpansion: () => null, syntax }).clauses[1].chips;
  assert.deepEqual(chips.map((chip) => `${chip.role}:${chip.wordIds.map((id) => Number(id.slice(-4, -1))).join(',')}`), ['conj:3', 'p:4,5']);
});

test('wayyiqtol、weqatal 的 וַ / וְ 与动词同块，不单列连词；其他句型句首的 וְ 照旧单列', () => {
  const ot = (word: number, surface: string, morph: string, after = ' '): Token => ({
    ...token(word, surface, morph), id: `o01030033${String(word).padStart(3, '0')}1`, bcv: 1030033, after,
  });
  // 创 30:33a וְעָנְתָה בִּי צִדְקָתִי
  const words = [ot(1, 'וְ', 'Hc', ''), ot(2, 'עָנְתָה', 'HVqq3fs'), ot(3, 'בִּי', 'HRd'), ot(4, 'צִדְקָתִי', 'HNcfsc')];
  const run = (type: string) => buildDiagram({ title: '', isOT: true, texts: [], tokens: words, morphExpansion: () => null,
    clauses: [{ ...clause('1030033a', 1, 4), firstWordId: words[0].id, lastWordId: words[3].id, type, verbRange: words[1].id, subjectRange: words[3].id }] })
    .clauses[0].chips.map((chip) => `${chip.role}:${chip.wordIds.map((id) => Number(id.slice(-4, -1))).join(',')}`);
  assert.deepEqual(run('WQtl').slice(0, 1), ['v:1,2']);
  assert.deepEqual(run('Way0').slice(0, 1), ['v:1,2']);
  assert.deepEqual(run('XQtl').slice(0, 2), ['conj:1', 'v:2']);
});

test('同位语：重复冠词带属格、没有自己中心词的部分是定语，不拆（徒 11:23 τὴν χάριν [τὴν] τοῦ θεοῦ）', () => {
  const surfaces: Array<[string, string]> = [['ἰδὼν', 'V-2AAP-NSM'], ['τὴν', 'T-ASF'], ['χάριν', 'N-ASF'], ['τὴν', 'T-ASF'], ['τοῦ', 'T-GSM'], ['θεοῦ', 'N-GSM-T']];
  const tokens = surfaces.map(([surface, morph], i) => token(i + 1, surface, morph));
  const c = node(1, 'cl', null, 'V-O');
  const appos = node(2, 'np', 'o', 'Np-Appos');
  const grace = node(3, 'np', null, 'DetNP');
  const of = node(4, 'np', null, 'NPofNP');
  const god = node(5, 'np', null, 'DetNP');
  const chips = buildDiagram({ title: '', isOT: false, tokens, morphExpansion: () => null, texts: [],
    syntax: syntaxOf([[1, 'v', [c]], [2, null, [c, appos, grace]], [3, null, [c, appos, grace]], [4, null, [c, appos, of]], [5, null, [c, appos, of, god]], [6, null, [c, appos, of, god]]]),
    clauses: [clause('44007018a', 1, 6, { verbRange: 'n44007018001' })] }).clauses[0].chips;
  assert.deepEqual(chips.map((chip) => chip.role), ['v', 'o']);
});

test('段落：节中段首（18b 起新段、带标题）——子句带 paragraph，页首原文从段首词断开、译文从对应的段断开', () => {
  const texts: ClauseText[] = [
    { ...TEXTS[0], paraTitle: '[]' },
    { ...TEXTS[1], paraTitle: JSON.stringify([{ text: '新王' }]) },
  ];
  const data = buildDiagram({ title: '使徒行传 7:18', isOT: false, clauses: CLAUSES, texts, tokens: TOKENS, morphExpansion: () => null });
  assert.deepEqual(data.clauses.map((item) => item.paragraph), [{ title: null }, { title: '新王' }]);
  assert.deepEqual(data.verses[0].paragraphs, [
    { title: null, wordId: 'n44007018001', at: 0 },
    { title: '新王', wordId: 'n44007018008', at: 5 }, // 18a 译文按词级对照切开、带句末注标，占五段
  ]);
  // 原文有自己的分段数据时按它，不跟译文的段首走；没有时不给 sourceStarts
  assert.equal(data.verses[0].sourceStarts, undefined);
  const own = buildDiagram({ title: '使徒行传 7:18', isOT: false, clauses: CLAUSES, texts, tokens: TOKENS, morphExpansion: () => null, sourceStarts: ['n44007018001'] });
  assert.deepEqual(own.verses[0].sourceStarts, ['n44007018001']);
  assert.deepEqual(own.verses[0].paragraphs, data.verses[0].paragraphs);
  assert.deepEqual(build().verses[0].paragraphs, []);
  assert.equal(build().clauses[0].paragraph, null);
});

test('占位符：提前成分排在母句前、挂在母句下级子句上时，母句开头放占位符（徒 11:29a 在 29b 前，挂 29b 下的 29c πέμψαι）', () => {
  const surfaces: Array<[string, string]> = [['τῶν', 'T-GPM'], ['μαθητῶν', 'N-GPM'], ['καθὼς', 'CONJ'], ['εὐπορεῖτό', 'V-IMI-3S'], ['τις', 'X-NSM'],
    ['ὥρισαν', 'V-AAI-3P'], ['ἕκαστος', 'A-NSM'], ['αὐτῶν', 'P-GPM'], ['πέμψαι', 'V-AAN'], ['ἀδελφοῖς', 'N-DPM']];
  const tokens = surfaces.map(([surface, morph], i) => token(i + 1, surface, morph));
  const data = buildDiagram({ title: '', isOT: false, tokens, morphExpansion: () => null, texts: [], clauses: [
    clause('44007018a', 1, 5, { parentId: '44007018c', modifies: 'n44007018009', verbRange: 'n44007018004' }),
    clause('44007018b', 6, 8, { verbRange: 'n44007018006', subjectRange: 'n44007018007-n44007018008' }),
    clause('44007018c', 9, 10, { parentId: '44007018b', modifies: 'n44007018006', verbRange: 'n44007018009' }),
  ] });
  const slots = data.clauses[1].chips.flatMap((chip) => chip.slots ?? []).map((slot) => slot.clauseIds);
  assert.deepEqual(slots[0], ['44007018a']);
});

test('待复核：review 带模型的理由与推翻的检查（框头悬停显示），详情列出；复核通过后 review 为 null，详情仍留记录', () => {
  const flagged = { seedDiff: '前置状语分词单列', reviewReasons: ['Macula 以 ἀνέστη 为谓词的主语是 βασιλεὺς ἕτερος，有词落在本句之外'] };
  const run = (extra: Partial<ClauseEntity>) => buildDiagram({ title: '使徒行传 7:18', isOT: false, clauses: [{ ...CLAUSES[0], ...flagged, ...extra }, CLAUSES[1]],
    texts: TEXTS, tokens: TOKENS, morphExpansion: () => null }).clauses[0];
  const pending = run({ status: 'needs-review' });
  assert.deepEqual(pending.review, { seedDiff: '前置状语分词单列', reasons: flagged.reviewReasons });
  assert.deepEqual(pending.records.slice(0, 2), [{ tag: '不同于 Macula', text: '前置状语分词单列' }, { tag: '推翻的检查', text: flagged.reviewReasons[0] }]);
  const reviewed = run({ status: 'accepted', sources: ['ai', 'human'] });
  assert.equal(reviewed.review, null);
  assert.equal(reviewed.records[0].tag, '不同于 Macula');
});

test('承前省略动词的并列句：徒 16:11b εὐθυδρομήσαμεν εἰς Σαμοθρᾴκην, 11c τῇ δὲ ἐπιούσῃ εἰς Νέαν πόλιν，11c 的时态随 11b、成分按它自己的子句结点；前句是分词时不算', () => {
  const surfaces: Array<[string, string]> = [['εὐθυδρομήσαμεν', 'V-AAI-1P'], ['εἰς', 'PREP'], ['Σαμοθρᾴκην,', 'N-ASF-L'],
    ['τῇ', 'T-DSF'], ['δὲ', 'CONJ'], ['ἐπιούσῃ', 'V-PAP-DSF'], ['εἰς', 'PREP'], ['Νέαν', 'A-ASF'], ['πόλιν', 'N-ASF']];
  const tokens = surfaces.map(([surface, morph], i) => token(i + 1, surface, morph));
  // 短语树照抄 Macula：CLaCL 下 11b 是 ADV-V-ADV，δέ 挂在无类结点上，11c 是 ADV-ADV
  const top = node(1, 'cl', null, 'CLaCL');
  const first = node(2, 'cl', null, 'ADV-V-ADV');
  const pp1 = node(3, 'pp', 'adv', 'PrepNp');
  const rest = node(4, null, null, null);
  const gapped = node(5, 'cl', null, 'ADV-ADV');
  const day = node(6, 'cl', 'adv', 'DetCL');
  const pp2 = node(7, 'pp', 'adv', 'PrepNp');
  const syntax = syntaxOf([[1, 'v', [top, first]], [2, null, [top, first, pp1]], [3, null, [top, first, pp1]],
    [4, null, [top, rest, gapped, day]], [5, null, [top, rest]], [6, 'v', [top, rest, gapped, day]],
    [7, null, [top, rest, gapped, pp2]], [8, null, [top, rest, gapped, pp2]], [9, null, [top, rest, gapped, pp2]]]);
  const run = (morph: string) => buildDiagram({ title: '', isOT: false, morphExpansion: () => null, syntax, texts: [],
    tokens: tokens.map((item, i) => (i === 0 ? { ...item, morph } : item)),
    clauses: [clause('44007018a', 1, 3, { verbRange: 'n44007018001' }), clause('44007018b', 4, 9)] }).clauses[1];
  const gap = run('V-AAI-1P');
  assert.equal(gap.gapFrom, '44007018a');
  assert.equal(gap.ntForm, 'aor-ind');
  assert.deepEqual(gap.chips.map((chip) => `${chip.role}:${chip.wordIds.map((id) => Number(id.slice(-3))).join(',')}`), ['adv:4,5,6', 'adv:7,8,9']);
  const participle = run('V-AAP-NPM');
  assert.equal(participle.gapFrom, null);
  assert.equal(participle.ntForm, null);
});

test('不在树上的词：前一个成分是谓语、这个词不是动词时随后一个成分（徒 16:12b ἐστὶν πρώτη μερίδος：NA28 的 πρώτη SBL 作 πρώτης，属表语）；连词仍随前一个', () => {
  const surfaces: Array<[string, string]> = [['ἥτις', 'R-NSF'], ['ἐστὶν', 'V-PAI-3S'], ['πρώτη', 'A-NSF'], ['μερίδος', 'N-GSF'], ['πόλις', 'N-NSF']];
  const tokens = surfaces.map(([surface, morph], i) => token(i + 1, surface, morph));
  const c = node(1, 'cl', null, 'S-VC-P');
  const p = node(2, 'np', 'p', 'NPofNP');
  const syntax = syntaxOf([[1, 's', [c]], [2, 'vc', [c]], [4, null, [c, p]], [5, null, [c, p]]]);
  const run = (morph: string) => buildDiagram({ title: '', isOT: false, morphExpansion: () => null, syntax, texts: [],
    tokens: tokens.map((item, i) => (i === 2 ? { ...item, morph } : item)),
    clauses: [clause('44007018a', 1, 5, { verbRange: 'n44007018002', subjectRange: 'n44007018001' })] }).clauses[0].chips
    .map((chip) => `${chip.role}:${chip.wordIds.map((id) => Number(id.slice(-3))).join(',')}`);
  assert.deepEqual(run('A-NSF'), ['s:1', 'v:2', 'p:3,4,5']);
  assert.deepEqual(run('CONJ'), ['s:1', 'v:2,3', 'p:4,5']);
});

test('块内折行：嵌入短语一头有逗号、一头没有时，逗号那头的停顿更强，只断那一处', () => {
  // 徒 16:14a Καὶ τις γυνὴ ὀνόματι Λυδία, πορφυρόπωλις πόλεως Θυατείρων … ἤκουεν
  const words = ['Καὶ', 'τις', 'γυνὴ', 'ὀνόματι', 'Λυδία', 'πορφυρόπωλις', 'πόλεως', 'Θυατείρων', 'ἤκουεν'];
  const morphs = ['CONJ', 'X-NSF', 'N-NSF', 'N-DSN', 'N-NSF', 'N-NSF', 'N-GSF', 'N-GPN', 'V-IAI-3S'];
  const tokens = words.map((surface, i) => token(i + 1, surface, morphs[i], i === 4 ? { after: ', ' } : {}));
  const c = node(1, 'cl');
  const subject = node(2, 'np', 's', 'NpNp');
  const woman = node(3, 'np', null, 'DetNP');
  const named = node(4, 'cl', null, 'ADV-S');
  const seller = node(5, 'np', null, 'NpNp');
  const syntax = syntaxOf([
    [1, null, [c]], [2, null, [c, subject, woman]], [3, null, [c, subject, woman]], [4, 'adv', [c, subject, woman, named]],
    [5, 's', [c, subject, woman, named]], [6, null, [c, subject, seller]], [7, null, [c, subject, seller]], [8, null, [c, subject, seller]],
    [9, 'v', [c]],
  ]);
  const data = buildDiagram({ title: '', isOT: false, clauses: [clause('44016014a', 1, 9, { verbRange: 'n44007018009', subjectRange: 'n44007018002-n44007018008' })],
    texts: [], tokens, morphExpansion: () => null, syntax });
  const chip = data.clauses[0].chips.find((item) => item.role === 's')!;
  const at = (surface: string) => chip.pauses![chip.wordIds.indexOf(tokens[words.indexOf(surface)].id)];
  assert.ok(at('γυνὴ') >= PAUSE_EMBED);
  assert.ok(at('Λυδία') > at('γυνὴ'));
  assert.ok(at('Λυδία') < PAUSE_COORD);
});

test('多段谓语：两个 wayyiqtol 共用后置主语合成一句时，两个动词（连同 וַ）都是谓语，后半句按自己的子句结点分成分', () => {
  // 创 30:7 וַתַּהַר עוֹד וַתֵּלֶד בִּלְהָה שִׁפְחַת רָחֵל בֵּן שֵׁנִי לְיַעֲקֹב（Macula 分成两个子句）
  const ot = (word: number, surface: string, morph: string, after = ' '): Token => ({
    ...token(word, surface, morph), id: `o01030007${String(word).padStart(3, '0')}1`, bcv: 1030007, after,
  });
  const words = [ot(1, 'וַ', 'HC', ''), ot(2, 'תַּהַר', 'HVqw3fs'), ot(3, 'עוֹד', 'HD'), ot(4, 'וַ', 'HC', ''), ot(5, 'תֵּלֶד', 'HVqw3fs'),
    ot(6, 'בִּלְהָה', 'HNpf'), ot(7, 'שִׁפְחַת', 'HNcfsc'), ot(8, 'רָחֵל', 'HNpf'), ot(9, 'בֵּן', 'HNcmsa'), ot(10, 'שֵׁנִי', 'HAomsa'),
    ot(11, 'לְ', 'HR', ''), ot(12, 'יַעֲקֹב', 'HNpm')];
  const top = node(1, null);
  const c1 = node(2, 'cl');
  const c2 = node(3, 'cl');
  const adv = node(4, 'adv', 'adv');
  const subj = node(5, 'np', 's');
  const obj = node(6, 'np', 'o');
  const pp = node(7, 'pp', 'pp');
  const paths: SyntaxNode[][] = [[top, c1], [top, c1], [top, c1, adv], [top, c2], [top, c2], [top, c2, subj], [top, c2, subj], [top, c2, subj],
    [top, c2, obj], [top, c2, obj], [top, c2, pp], [top, c2, pp]];
  const roles = [null, 'v', null, null, 'v', null, null, null, null, null, null, null];
  const syntax = new Map(words.map((word, i) => [word.id, { role: roles[i], path: paths[i] }]));
  const entity = { ...clause('1030007a', 1, 12), type: 'WayX', firstWordId: words[0].id, lastWordId: words.at(-1)!.id,
    verbRange: `${words[1].id},${words[4].id}`, subjectRange: `${words[5].id}-${words[7].id}` };
  const data = buildDiagram({ title: '', isOT: true, clauses: [entity], texts: [], tokens: words, morphExpansion: () => null, syntax });
  const show = data.clauses[0].chips.map((chip) => `${chip.role ?? '-'}:${chip.wordIds.map((id) => Number(id.slice(-4, -1))).join(',')}`);
  assert.deepEqual(show, ['v:1,2', 'adv:3', 'v:4,5', 's:6,7,8', 'o:9,10', 'adv:11,12']);
});

test('短注是译文里 text 为空的部件：不改译文字数，补词、对齐照旧；详情也列出，框头不带', () => {
  const texts: ClauseText[] = [
    { ...TEXTS[0], translationSpan: 2, renderings: [{ tokens: 'n44007018004', zh: '王', at: 5, brief: '指法老' }],
      formatted: JSON.stringify([{ text: '直到另一个王兴起，' }, { text: '他', styleName: 'added' }, { text: '不认识约瑟。', brief: '指不顾念' }]) },
    { ...TEXTS[1], translationSpan: 0, formatted: '[]', renderings: [], alternatives: [] },
  ];
  const data = buildDiagram({ title: '', isOT: false, clauses: CLAUSES, texts, tokens: TOKENS, morphExpansion: () => null });
  const parts = data.verses[0].translation;
  assert.equal(parts.map((part) => part.text).join(''), '直到另一个王兴起，他不认识约瑟。');
  assert.equal(parts.map((part) => (part.brief ? `（${part.brief}）` : part.text)).join(''), '直到另一个王（指法老）兴起，他不认识约瑟（指不顾念）。');
  assert.deepEqual(data.clauses[0].records.filter((record) => record.tag === '短注').map((record) => record.text), ['指不顾念', 'βασιλεὺς“王”：指法老']);
  assert.doesNotMatch(JSON.stringify(data.clauses.map((item) => item.gist)), /指法老|指不顾念/);
});

test('动词与隔开的介词合译：译法写在动词下，介词记 phraseRest；记录里原文用「…」连接', () => {
  const texts: ClauseText[] = [
    { ...TEXTS[0], renderings: [{ tokens: 'n44007018001,n44007018004', zh: '另一个王', note: '演示' }] }, TEXTS[1],
  ];
  const data = buildDiagram({ title: '使徒行传 7:18', isOT: false, clauses: CLAUSES, texts, tokens: TOKENS, morphExpansion: () => null });
  assert.equal(data.words.n44007018001.phraseRest, true);
  assert.equal(data.words.n44007018004.phraseRest, undefined);
  assert.equal(data.words.n44007018005.rendering, null);
  assert.ok(data.clauses[0].records.some((record) => record.text === 'ἄχρι … βασιλεὺς“另一个王”：演示'));
});
