import assert from 'node:assert/strict';
import { test } from 'node:test';
import { morphInfo } from './align-morph.js';
import { coverCuts, wordCover, type WordCell } from './diagram-align.js';

const tokens = ['o1', 'o2', 'o3', 'o4'].map((id) => ({ id }));
const lex = (cells: WordCell[]) => cells.map((cell) => cell.w);
/** 按对照切开写成「[词义=id]{语法<id}其余」，便于看。 */
function show(plain: string, cells: WordCell[]): string {
  const cuts = coverCuts(cells, 0, plain.length);
  return cuts.slice(0, -1).map((from, i) => {
    const text = plain.slice(from, cuts[i + 1]);
    const { w, g } = cells[from];
    return w ? `[${text}=${w}]` : g ? `{${text}<${g}}` : text;
  }).join('');
}

test('词级对照：区间展开成各词，被隔开的译法各段都算，∅ 与没有对照的字为空', () => {
  const plain = '他受了多少苦';
  const cover = wordCover({
    renderings: [
      { tokens: 'o1-o2', zh: '受…苦' },
      { tokens: 'o3', zh: '多少' },
      { tokens: 'o4', zh: '∅' },
    ],
  }, plain, tokens);
  assert.deepEqual(lex(cover), ['', 'o1 o2', '', 'o3', 'o3', 'o1 o2']);
  assert.deepEqual(coverCuts(cover, 0, plain.length), [0, 1, 2, 3, 5, 6]);
  assert.deepEqual(coverCuts(cover, 3, 5), [3, 5]);
});

test('词级对照：at 过期时重新定位；几个词合译成同一个中文词时都记上', () => {
  const cover = wordCover({ renderings: [{ tokens: 'o2', zh: '天地', at: 5 }, { tokens: 'o1', zh: '天地' }] }, '创造天地', tokens);
  assert.deepEqual(lex(cover), ['', '', 'o1 o2', 'o1 o2']);
});

test('词法要点：两约的词类、人称数、属格 / 连写形、体、被动、意愿式', () => {
  assert.deepEqual(morphInfo({ id: 'o1', morph: 'HVqp3ms' }), { testament: 'ot', cls: 'verb', aspect: 'perfective', person: '3', plural: false });
  assert.equal(morphInfo({ id: 'o1', morph: 'HVqj3ms' }).volitive, true);
  assert.equal(morphInfo({ id: 'o1', morph: 'HVNi3ms' }).passive, true);
  assert.equal(morphInfo({ id: 'o1', morph: 'HNcfsc' }).construct, true);
  assert.deepEqual(morphInfo({ id: 'o1', morph: 'HSp3mp' }), { testament: 'ot', cls: 'suffix', person: '3', plural: true, genitive: true });
  assert.deepEqual(morphInfo({ id: 'n1', morph: 'P-1GP' }), { testament: 'nt', cls: 'pron', person: '1', genitive: true, plural: true });
  assert.equal(morphInfo({ id: 'n1', morph: 'V-2AAI-1S' }).aspect, 'perfective');
  assert.equal(morphInfo({ id: 'n1', morph: 'V-APP-GSM' }).passive, true);
  assert.equal(morphInfo({ id: 'n1', morph: 'ADV' }).cls, 'other');
  assert.equal(morphInfo({ id: 'n1', morph: 'PRT-N' }).cls, 'neg');
});

const word = (id: string, morph: string, strong: string, glossZh: string | null = null) => ({ id, morph, strong, glossZh });

test('补全：没有 rendering 的虚词按 glossZh、虚词表就近对上；连写形带出的「的」、完成体的「了」记为语法', () => {
  // 创 1:2c 神的灵正在水面上盘旋（רוּחַ 连写形，מְרַחֶפֶת 分词）
  const row = [
    word('o0', 'HC', 'H9002'), word('o1', 'HNcfsc', 'H7307G'), word('o2', 'HNcmpa', 'H0430G'), word('o3', 'HVprfsa', 'H7363B'),
    word('o4', 'HR', 'H5921A', '在~上'), word('o5', 'HNcmpc', 'H6440J'), word('o6', 'HTd', 'H9009'), word('o7', 'HNcmpa', 'H4325G'),
  ];
  const plain = '神的灵正在水面上盘旋。';
  const renderings = [{ tokens: 'o1', zh: '灵' }, { tokens: 'o2', zh: '神' }, { tokens: 'o3', zh: '盘旋' }, { tokens: 'o5', zh: '面' }, { tokens: 'o7', zh: '水' }];
  assert.equal(show(plain, wordCover({ renderings }, plain, row, row)), '[神=o2]{的<o1}[灵=o1]{正<o3}[在=o4][水=o7][面=o5][上=o4][盘旋=o3]。');
  // 创 1:3c 就有了光（wayyiqtol 的 וַ 对「就」，「了」由 wayyiqtol 带出）
  const row2 = [word('o1', 'Hc', 'H9001'), word('o2', 'HVqw3ms', 'H1961'), word('o3', 'HNcfsa', 'H0216')];
  assert.equal(show('就有了光。', wordCover({ renderings: [{ tokens: 'o2', zh: '有' }, { tokens: 'o3', zh: '光' }] }, '就有了光。', row2, row2)),
    '[就=o1][有=o2]{了<o2}[光=o3]。');
});

test('补全：代词按人称数对上，复数的「们」、属格的「的」、动词人称带出的主语记为语法', () => {
  // 徒 7:34b 也听见了他们的叹息（αὐτῶν 没有 glossZh）；7:34c 于是我下来
  const row = [
    word('n1', 'CONJ', 'G2532', '也'), word('n2', 'T-GSM', 'G3588'), word('n3', 'N-GSM', 'G4726', '呻吟'), word('n4', 'P-GPM', 'G0846'),
    word('n5', 'V-AAI-1S', 'G0191', '听见'),
  ];
  const plain = '也听见了他们的叹息，';
  const renderings = [{ tokens: 'n3', zh: '叹息' }, { tokens: 'n5', zh: '听见' }];
  assert.equal(show(plain, wordCover({ renderings }, plain, row, row)), '[也=n1][听见=n5]{了<n5}[他=n4]{们<n4}{的<n4}[叹息=n3]，');
  const row2 = [word('n1', 'CONJ', 'G2532', '于是'), word('n2', 'V-2AAI-1S', 'G2597', '下来')];
  assert.equal(show('于是我下来，', wordCover({ renderings: [{ tokens: 'n2', zh: '下来' }] }, '于是我下来，', row2, row2)), '[于是=n1]{我<n2}[下来=n2]，');
});

test('补全：译法里带着的语法字也分出来；∅ 的词不再对；冠词可隔一两个字，再远不对', () => {
  // rendering 写「他们」：「们」是复数带出的；ἐγένετο 译作 ∅ 不再去找；「那」隔一个字仍对上冠词
  const row = [word('n1', 'V-2ADI-3S', 'G1096'), word('n2', 'P-NPM', 'G0846'), word('n3', 'T-NSM', 'G3588'), word('n4', 'N-NSM', 'G3056', '话')];
  const renderings = [{ tokens: 'n1', zh: '∅' }, { tokens: 'n2', zh: '他们' }, { tokens: 'n4', zh: '话' }];
  assert.equal(show('他们和那的话', wordCover({ renderings }, '他们和那的话', row, row)), '[他=n2]{们<n2}和[那=n3]的[话=n4]');
  assert.equal(show('那他们说的话', wordCover({ renderings }, '那他们说的话', row, row)), '那[他=n2]{们<n2}说的[话=n4]');
});

test('补全：句首叹词取长候选（看哪），疑问的 הֲ 对句末「吗」，关系词的「的」接在先行词前', () => {
  const row = [word('o1', 'HTj', 'H2009', '看'), word('o2', 'HVqp1cs', 'H5414G', '赐给'), word('o3', 'HSp2mp', 'H9036')];
  assert.equal(show('“看哪，我赐给你们', wordCover({ renderings: [{ tokens: 'o2', zh: '赐给' }] }, '“看哪，我赐给你们', row, row)),
    '“[看哪=o1]，{我<o2}[赐给=o2][你=o3]{们<o3}');
  const row2 = [word('o1', 'HTi', 'H9008'), word('o2', 'HVqp2ms', 'H3045'), word('o3', 'HNcmsa', 'H1697')];
  assert.equal(show('你知道这事吗？', wordCover({ renderings: [{ tokens: 'o2', zh: '知道' }, { tokens: 'o3', zh: '事' }] }, '你知道这事吗？', row2, row2)),
    '{你<o2}[知道=o2]这[事=o3][吗=o1]？');
  // 创 1:7b 穹苍以下的水：אֲשֶׁר 的「的」接在先行词「水」前
  const row3 = [word('o1', 'HNcmpa', 'H4325G'), word('o2', 'HTr', 'H0834A'), word('o3', 'HR', 'H8478', '以下'), word('o4', 'HNcmsa', 'H7549')];
  const renderings = [{ tokens: 'o1', zh: '水' }, { tokens: 'o4', zh: '穹苍' }];
  assert.equal(show('穹苍以下的水', wordCover({ renderings }, '穹苍以下的水', row3, row3)), '[穹苍=o4][以下=o3][的=o2][水=o1]');
});

test('补全：处所介词宾语后的方位词归介词；数词后的量词、意愿式隔开的「让」记为语法', () => {
  // ἐν τῇ ἐρήμῳ → 在旷野里
  const row = [word('n1', 'PREP', 'G1722', '在'), word('n2', 'T-DSF', 'G3588'), word('n3', 'N-DSF', 'G2048', '旷野')];
  assert.equal(show('在旷野里', wordCover({ renderings: [{ tokens: 'n3', zh: '旷野' }] }, '在旷野里', row, row)), '[在=n1][旷野=n3][里=n1]');
  // 创 1:9b 聚集到一个地方；1:11b 让地长出青草（jussive，「让」隔着主语）
  const row2 = [word('o1', 'HAcmsa', 'H0259', '一'), word('o2', 'HNcmsa', 'H4725')];
  assert.equal(show('一个地方', wordCover({ renderings: [{ tokens: 'o1', zh: '一' }, { tokens: 'o2', zh: '地方' }] }, '一个地方', row2, row2)), '[一=o1]{个<o1}[地方=o2]');
  const row3 = [word('o1', 'HVhj3fs', 'H1876'), word('o2', 'HNcfsa', 'H0776G'), word('o3', 'HNcmsa', 'H1877')];
  const renderings = [{ tokens: 'o1', zh: '长出' }, { tokens: 'o2', zh: '地' }, { tokens: 'o3', zh: '青草' }];
  assert.equal(show('让地长出青草', wordCover({ renderings }, '让地长出青草', row3, row3)), '{让<o1}[地=o2][长出=o1][青草=o3]');
});

test('补全：多轮匹配与同义换字（אִתּוֹ「与他在一起」），中心语前的「的」，「都」，「在那里」；语法字记下来源', () => {
  // 创 8:18 与他在一起的：介词 glossZh「和~在一起」换字成「与…在一起」，下一轮词尾「他」才有挂靠
  const row = [word('o1', 'HR', 'H0854', '和~在一起'), word('o2', 'HSp3ms', 'H9023'), word('o3', 'HVqp3cp', 'H3318', '出来')];
  const cells = wordCover({ renderings: [{ tokens: 'o3', zh: '出来' }] }, '与他在一起的都出来了', row, row);
  assert.equal(show('与他在一起的都出来了', cells), '[与=o1][他=o2][在一起=o1]的都[出来=o3]{了<o3}');
  assert.equal(cells[9].k, '完成体');
  // 创 14:11 他们所有的粮食：「的」接在中心语「粮食」前，记在它的代词词尾上；「都」记在 כֹּל 上
  const row2 = [word('o1', 'HNcmsc', 'H3605', '所有'), word('o2', 'HNcmsc', 'H0400'), word('o3', 'HSp3mp', 'H9038'), word('o4', 'HVqp3cp', 'H3947')];
  const renderings = [{ tokens: 'o1', zh: '所有' }, { tokens: 'o2', zh: '粮食' }, { tokens: 'o3', zh: '他们' }, { tokens: 'o4', zh: '掳走' }];
  const cells2 = wordCover({ renderings }, '他们所有的粮食都掳走', row2, row2);
  assert.equal(show('他们所有的粮食都掳走', cells2), '[他=o3]{们<o3}[所有=o1]{的<o2}[粮食=o2]{都<o1}[掳走=o4]');
  assert.deepEqual([cells2[1].k, cells2[4].k, cells2[7].k], ['复数', '连写形', '全称']);
  // שָׁם「那里」前的「在」并进来
  const row3 = [word('o1', 'HD', 'H8033', '那里'), word('o2', 'HVqi3ms', 'H3427')];
  assert.equal(show('他在那里住', wordCover({ renderings: [{ tokens: 'o1', zh: '那里' }, { tokens: 'o2', zh: '住' }] }, '他在那里住', row3, row3)),
    '{他<o2}[在那里=o1][住=o2]');
});
