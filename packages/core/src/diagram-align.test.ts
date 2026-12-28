import assert from 'node:assert/strict';
import { test } from 'node:test';
import { morphInfo } from './align-morph.js';
import { coverCuts, rowWords, wordCover, type WordCell } from './diagram-align.js';
import type { ClauseEntity, ClauseText } from './schemas.js';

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

test('词法要点：两约的词类、人称数、属格 / 附属形、体、被动、意愿式', () => {
  assert.deepEqual(morphInfo({ id: 'o1', morph: 'HVqp3ms' }), { testament: 'ot', cls: 'verb', aspect: 'perfective', person: '3', plural: false });
  assert.equal(morphInfo({ id: 'o1', morph: 'HVqj3ms' }).volitive, true);
  assert.equal(morphInfo({ id: 'o1', morph: 'HVNi3ms' }).passive, true);
  assert.equal(morphInfo({ id: 'o1', morph: 'HNcfsc' }).construct, true);
  assert.deepEqual(morphInfo({ id: 'o1', morph: 'HSp3mp' }), { testament: 'ot', cls: 'suffix', person: '3', plural: true, gender: 'm', genitive: true });
  assert.deepEqual(morphInfo({ id: 'n1', morph: 'P-1GP' }), { testament: 'nt', cls: 'pron', person: '1', genitive: true, nounCase: 'G', plural: true });
  assert.equal(morphInfo({ id: 'n1', morph: 'V-2AAI-1S' }).aspect, 'perfective');
  assert.equal(morphInfo({ id: 'n1', morph: 'V-APP-GSM' }).passive, true);
  assert.equal(morphInfo({ id: 'n1', morph: 'ADV' }).cls, 'other');
  assert.equal(morphInfo({ id: 'n1', morph: 'PRT-N' }).cls, 'neg');
  assert.equal(morphInfo({ id: 'o1', morph: 'HVqc' }).infinitive, true);
  assert.equal(morphInfo({ id: 'n1', morph: 'V-AAN' }).infinitive, true);
  assert.equal(morphInfo({ id: 'o1', morph: 'HSd' }).cls, 'dir');
  assert.equal(morphInfo({ id: 'o1', morph: 'HSh' }).cls, 'para');
  assert.equal(morphInfo({ id: 'o1', morph: 'HVqu3fs' }).conjunctive, true);
});

const word = (id: string, morph: string, strong: string, glossZh: string | null = null) => ({ id, morph, strong, glossZh });

test('补全：没有 rendering 的虚词按 glossZh、虚词表就近对上；附属形带出的「的」、完成体的「了」记为语法', () => {
  // 创 1:2c 神的灵正在水面上盘旋（רוּחַ 附属形，מְרַחֶפֶת 分词）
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

test('补全：形容词后面、接着本句名词的「的」是定语标记，不归前面的关系词（徒 13:7a「聪明的省长」）', () => {
  const row = [
    { id: 'n1', morph: 'R-NSM', strong: 'G3739', glossZh: '他' },
    { id: 'n2', morph: 'V-IAI-3S', strong: 'G1510', glossZh: '在' },
    { id: 'n3', morph: 'PREP', strong: 'G4862', glossZh: '和~在一起' },
    { id: 'n5', morph: 'N-DSM', strong: 'G0446', glossZh: '省长' },
    { id: 'n9', morph: 'A-DSM', strong: 'G4908', glossZh: '聪明的' },
  ];
  const plain = '他常和聪明的省长在一起。';
  const cover = wordCover({ renderings: [{ tokens: 'n2', zh: '在' }, { tokens: 'n5', zh: '省长' }, { tokens: 'n9', zh: '聪明' }] }, plain, row, row);
  const at = plain.indexOf('的');
  assert.deepEqual([cover[at].w, cover[at].g, cover[at].k], ['', 'n9', '定语']);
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
  assert.deepEqual([cells2[1].k, cells2[4].k, cells2[7].k], ['复数', '附属形', '全称']);
  // שָׁם「那里」前的「在」并进来
  const row3 = [word('o1', 'HD', 'H8033', '那里'), word('o2', 'HVqi3ms', 'H3427')];
  assert.equal(show('他在那里住', wordCover({ renderings: [{ tokens: 'o1', zh: '那里' }, { tokens: 'o2', zh: '住' }] }, '他在那里住', row3, row3)),
    '{他<o2}[在那里=o1][住=o2]');
});

test('补全：与格的「向」、「把」提出宾格、名词化的「的人」、「已经」、长的「难道…吗」、叹词对两处', () => {
  // 徒 9:17 向你显现：σοι 与格；徒 9:41 把手伸给她：χεῖρα 宾格
  const row = [word('n1', 'P-2DS', 'G4771'), word('n2', 'V-APP-NSM', 'G3708', '显现')];
  assert.equal(show('向你显现', wordCover({ renderings: [{ tokens: 'n1', zh: '你' }, { tokens: 'n2', zh: '显现' }] }, '向你显现', row, row)),
    '{向<n1}[你=n1][显现=n2]');
  const row2 = [word('n1', 'V-2AAP-NSM', 'G1325', '伸给'), word('n2', 'N-ASF', 'G5495', '手'), word('n3', 'P-DSF', 'G0846')];
  assert.equal(show('把手伸给她', wordCover({ renderings: [{ tokens: 'n1', zh: '伸给' }, { tokens: 'n2', zh: '手' }] }, '把手伸给她', row2, row2)),
    '{把<n2}[手=n2][伸给=n1][她=n3]');
  // 徒 9:14 求告你名的人：τοὺς ἐπικαλουμένους，「的人」记在冠词上；徒 14:19 他已经死了
  const row3 = [word('n1', 'T-APM', 'G3588'), word('n2', 'V-PMP-APM', 'G1941', '求告'), word('n3', 'T-ASN', 'G3588'), word('n4', 'N-ASN', 'G3686', '名'), word('n5', 'P-2GS', 'G4771')];
  const renderings3 = [{ tokens: 'n2', zh: '求告' }, { tokens: 'n4', zh: '名' }, { tokens: 'n5', zh: '你' }];
  assert.equal(show('求告你名的人', wordCover({ renderings: renderings3 }, '求告你名的人', row3, row3)), '[求告=n2][你=n5][名=n4]{的人<n1}');
  const row4 = [word('n1', 'P-ASM', 'G0846'), word('n2', 'V-RAN', 'G2348', '死')];
  assert.equal(show('他已经死了', wordCover({ renderings: [{ tokens: 'n1', zh: '他' }, { tokens: 'n2', zh: '死' }] }, '他已经死了', row4, row4)),
    '[他=n1]{已经<n2}[死=n2]{了<n2}');
  // 创 30:2 难道我能代替那扣留你腹中果子的神吗（跨了二十多个字）
  const row5 = [word('o1', 'HTi', 'H9008', '吗'), word('o2', 'HTr', 'H8478', '代替'), word('o3', 'HNcmpa', 'H0430G', '神')];
  const plain5 = '难道我能代替那扣留你腹中果子的神吗？';
  assert.equal(show(plain5, wordCover({ renderings: [{ tokens: 'o2', zh: '代替' }, { tokens: 'o3', zh: '神' }] }, plain5, row5, row5)),
    '[难道=o1]我能[代替=o2]那扣留你腹中果子的[神=o3][吗=o1]？');
  // 创 30:3 看哪，我女仆辟拉在这里：הִנֵּה 对「看哪」与「在这里」两处
  const row6 = [word('o1', 'HTj', 'H2009', '这里'), word('o2', 'HNcfsc', 'H0519', '使女'), word('o3', 'HSp1bs', 'H9020', '我'), word('o4', 'HNpf', 'H1090A', '辟拉')];
  const plain6 = '“看哪，我女仆辟拉在这里，';
  assert.equal(show(plain6, wordCover({ renderings: [{ tokens: 'o2', zh: '女仆' }, { tokens: 'o4', zh: '辟拉' }] }, plain6, row6, row6)),
    '“[看哪=o1]，[我=o3][女仆=o2][辟拉=o4][在这里=o1]，');
});

test('补全：代词按性对「他、她」「你、妳」', () => {
  // 一行里「他」「她」都有时，各对性相同的词尾；阴性第二人称的动词带出「妳」
  const row = [word('o1', 'HVqp3ms', 'H5414', '给'), word('o2', 'HSp3fs', 'H9034'), word('o3', 'HR', 'H9005', '给'), word('o4', 'HSp3ms', 'H9033')];
  assert.equal(show('交她他', wordCover({ renderings: [{ tokens: 'o1', zh: '交' }] }, '交她他', row, row)), '[交=o1][她=o2][他=o4]');
  const row2 = [word('o1', 'HVqi2fs', 'H1980', '去')];
  assert.equal(show('妳去', wordCover({ renderings: [{ tokens: 'o1', zh: '去' }] }, '妳去', row2, row2)), '{妳<o1}[去=o1]');
});

test('补全：表方向的 ה、לְ 加不定式、方位词前的「在」、属格后的方位词、不定指、分词的「以后」、与格的「和」「在…身上」、整行没有挂靠词', () => {
  const check = (plain: string, row: ReturnType<typeof word>[], renderings: Array<[string, string]>, expected: string) =>
    assert.equal(show(plain, wordCover({ renderings: renderings.map(([tokens, zh]) => ({ tokens, zh })) }, plain, row, row)), expected);
  // 创 37:28 带到埃及去：表方向的 ה 对「到…去」
  check('带到埃及去了。', [word('o1', 'HVhw3mp', 'H0935'), word('o2', 'HNpl', 'H4714'), word('o3', 'HSd', 'H9011')], [['o1', '带'], ['o2', '埃及']],
    '[带=o1][到=o3][埃及=o2][去=o3]了。');
  check('要看', [word('o1', 'HR', 'H9005'), word('o2', 'HVqc', 'H7200')], [['o2', '看']], '[要=o1][看=o2]');
  // 创 9:28 在洪水之后：אַחַר 译「之后」，宾语前的「在」并进来
  check('在洪水之后', [word('o1', 'HR', 'H0310', '之后'), word('o2', 'HTd', 'H9009'), word('o3', 'HNcmsa', 'H3999')], [['o3', '洪水']],
    '[在=o1][洪水=o3][之后=o1]');
  check('城里的显要', [word('n1', 'N-GSF', 'G4172'), word('n2', 'N-APM', 'G4413')], [['n1', '城'], ['n2', '显要']], '[城=n1]{里的<n1}[显要=n2]');
  check('我正行一件事', [word('n1', 'V-PNI-1S', 'G2038'), word('n2', 'N-ASN', 'G2041')], [['n1', '行'], ['n2', '事']], '{我<n1}{正<n1}[行=n1]{一件<n2}[事=n2]');
  check('受洗以后，', [word('n1', 'V-APP-NSM', 'G0907')], [['n1', '受洗']], '[受洗=n1]{以后<n1}，');
  // 徒 16:27 状语分词前补出的「因为」记在分词上；原文有 γάρ 时归 γάρ
  check('因为他以为', [word('n1', 'V-PAP-NSM', 'G3543')], [['n1', '以为']], '{因为<n1}{他<n1}[以为=n1]');
  check('因为他以为', [word('n1', 'V-PAP-NSM', 'G3543'), word('n2', 'CONJ', 'G1063', '因为')], [['n1', '以为']], '[因为=n2]{他<n1}[以为=n1]');
  check('和他们同去', [word('n1', 'P-DPM', 'G0846'), word('n2', 'V-2AAI-3S', 'G4905')], [['n2', '同去']], '{和<n1}[他=n1]{们<n1}[同去=n2]');
  check('按手在他身上', [word('n1', 'V-AAP-NSM', 'G2007'), word('n2', 'N-APF', 'G5495'), word('n3', 'P-DSM', 'G0846')], [['n2', '手'], ['n1', '按']],
    '[按=n1][手=n2]{在<n3}[他=n3]{身上<n3}');
  // 宾语后面的「们」跨过去，方位词「那里」归介词
  check('到长老们那里', [word('n1', 'PREP', 'G4314', '到'), word('n2', 'T-APM', 'G3588'), word('n3', 'A-APM', 'G4245')], [['n3', '长老']],
    '[到=n1][长老=n3]{们<n3}[那里=n1]');
  // 创 26:24 一个词都没有 rendering：整行都找
  check('因为我与你同在', [word('o1', 'HTc', 'H3588'), word('o2', 'HR', 'H0854'), word('o3', 'HSp2ms', 'H9033'), word('o4', 'HPp1bs', 'H0595')], [],
    '[因为=o1][我=o4][与=o2][你=o3][同在=o2]');
});

test('补全：旧约名词化的「的人」（数词、יֵשׁ 不算），行首副词 אוּלַי 对到句首', () => {
  // 创 18:24 有五十个公义的人
  const row = [word('o1', 'HAcbsa', 'H3426'), word('o2', 'HAcmpa', 'H2572'), word('o3', 'HAampa', 'H6662')];
  const plain = '有五十个公义的人，';
  assert.equal(show(plain, wordCover({ renderings: [{ tokens: 'o1', zh: '有' }, { tokens: 'o2', zh: '五十' }, { tokens: 'o3', zh: '公义' }] }, plain, row, row)),
    '[有=o1][五十=o2]{个<o2}[公义=o3]{的人<o3}，');
  // 创 18:29 假如在那里有四十个被找到呢
  const row2 = [word('o1', 'HD', 'H0194', '假如'), word('o2', 'HVNi3mp', 'H4672'), word('o3', 'HD', 'H8033')];
  const plain2 = '假如在那里有四十个被找到呢？';
  assert.ok(show(plain2, wordCover({ renderings: [{ tokens: 'o2', zh: '找到' }, { tokens: 'o3', zh: '在那里' }] }, plain2, row2, row2)).startsWith('[假如=o1]'));
});

test('补全：连接未完成式前的「好让」记为意愿式（创 30:3）', () => {
  const row = [word('o1', 'HC', 'H9002'), word('o2', 'HVqu3fs', 'H3205', '生')];
  const plain = '好让她生在我膝上，';
  assert.equal(show(plain, wordCover({ renderings: [{ tokens: 'o2', zh: '生' }] }, plain, row, row)), '{好让<o2}{她<o2}[生=o2]在我膝上，');
});

test('补全：名词只记了半截的合成词，剩下的字并进来（徒 18:15「话语、名称」）；方位词不并', () => {
  const row = [word('n1', 'N-GSM', 'G3056'), word('n2', 'CONJ', 'G2532'), word('n3', 'N-GPN', 'G3686')];
  const plain = '关于话语、名称的问题，';
  assert.equal(show(plain, wordCover({ renderings: [{ tokens: 'n1', zh: '话' }, { tokens: 'n3', zh: '名' }] }, plain, row, row)).slice(0, 26), '关于[话语=n1]、[名称=n3]的问题，');
  const row2 = [word('n1', 'N-GSF', 'G1093')];
  assert.equal(show('地上', wordCover({ renderings: [{ tokens: 'n1', zh: '地' }] }, '地上', row2, row2)), '[地=n1]上');
  // 创 38:4「起名叫」的「叫」不归「名」；创 42:35「一包包」整个是 צְרֹרוֹת
  const row3 = [word('o1', 'HNcmsc', 'H8034')];
  assert.equal(show('名叫', wordCover({ renderings: [{ tokens: 'o1', zh: '名' }] }, '名叫', row3, row3)), '[名=o1]叫');
  const row4 = [word('o1', 'HNcfpc', 'H6872A')];
  assert.equal(show('看见一包包', wordCover({ renderings: [{ tokens: 'o1', zh: '包' }] }, '看见一包包', row4, row4)), '看见[一包包=o1]');
});

test('补全：重叠的词 rendering 只写一遍，另一半并进来（徒 18:6「抖抖」、创 17:7「世世代代」）；碰巧相邻的同字不并', () => {
  const row = [word('n1', 'V-AMP-NSM', 'G1621'), word('n2', 'N-APN', 'G2440')];
  const plain = '他就抖抖衣服，';
  assert.equal(show(plain, wordCover({ renderings: [{ tokens: 'n1', zh: '抖' }, { tokens: 'n2', zh: '衣服' }] }, plain, row, row)), '{他<n1}就[抖抖=n1][衣服=n2]，');
  const row2 = [word('o1', 'HNcmpc', 'H1755')];
  assert.equal(show('直到世世代代', wordCover({ renderings: [{ tokens: 'o1', zh: '世代' }] }, '直到世世代代', row2, row2)), '直到[世世代代=o1]');
  const row3 = [word('o1', 'HNcmsc', 'H3605'), word('o2', 'HNcfsa', 'H3671')];
  assert.equal(show('所有有翅膀的', wordCover({ renderings: [{ tokens: 'o1', zh: '所有' }, { tokens: 'o2', zh: '翅膀' }] }, '所有有翅膀的', row3, row3)).slice(0, 9), '[所有=o1]有[');
});

test('补全：第二人称将来时表命令的「吧」（徒 18:15 ὄψεσθε）', () => {
  const row = [word('n1', 'V-FDI-2P', 'G3700G'), word('n2', 'P-NPM', 'G0846')];
  const plain = '你们自己看着办吧；';
  assert.equal(show(plain, wordCover({ renderings: [{ tokens: 'n1', zh: '看着办' }] }, plain, row, row)), '{你们<n1}[自己=n2][看着办=n1]{吧<n1}；');
});

test('补全：副词没有 rendering，两个字以上的说法整行找；只剩一个副词、一段空字时两者对上（徒 18:2b προσφάτως「不久前」），补词与 גַּם 不算', () => {
  const row = [word('n1', 'ADV', 'G4373', '新近'), word('n2', 'V-2RAP-ASM', 'G2064', '来'), word('n3', 'PREP', 'G0575', '从'), word('n4', 'N-GSF-L', 'G2482', '意大利')];
  const renderings = [{ tokens: 'n2', zh: '来' }, { tokens: 'n4', zh: '意大利' }];
  const plain = '不久前从意大利来，';
  assert.equal(show(plain, wordCover({ renderings }, plain, row, row)), '[不久前=n1][从=n3][意大利=n4][来=n2]，');
  const formatted = JSON.stringify([{ text: '不久前', styleName: 'added' }, { text: '从意大利来，' }]);
  assert.equal(show(plain, wordCover({ renderings, formatted }, plain, row, row)), '不久前[从=n3][意大利=n4][来=n2]，');
  // 创 3:22 的「果子」是补出来的，不是 גַּם
  const row2 = [word('o1', 'HD', 'H1571', '又'), word('o2', 'HVqq3ms', 'H3947')];
  assert.equal(show('摘下果子', wordCover({ renderings: [{ tokens: 'o2', zh: '摘下' }] }, '摘下果子', row2, row2)), '[摘下=o2]果子');
  // 徒 9:18 εὐθέως「立刻」离动词远，字面相同，整行都找
  const row3 = [word('n1', 'ADV', 'G2112', '立刻'), word('n2', 'V-2AAI-3P', 'G0634')];
  assert.equal(show('立刻好像有鳞片掉下来', wordCover({ renderings: [{ tokens: 'n2', zh: '掉下来' }] }, '立刻好像有鳞片掉下来', row3, row3)), '[立刻=n1]好像有鳞片[掉下来=n2]');
});

test('补全：「就」作「关于」讲（在小句开头，后接名词、代词）归介词、关系词、宾格标记，不归连词；接谓语的「就」仍归连词', () => {
  // 徒 19:8c διαλεγόμενος καὶ πείθων [τὰ] περὶ τῆς βασιλείας τοῦ θεοῦ
  const row = [
    word('n1', 'V-PNP-NSM', 'G1256', '辩论'), word('n2', 'CONJ', 'G2532', '并'), word('n3', 'V-PAP-NSM', 'G3982', '劝导'), word('n4', 'T-APN', 'G3588'),
    word('n5', 'PREP', 'G4012', '有关'), word('n6', 'T-GSF', 'G3588'), word('n7', 'N-GSF', 'G0932', '国'), word('n8', 'T-GSM', 'G3588'), word('n9', 'N-GSM-T', 'G2316', '神'),
  ];
  const plain = '就神的国的事讲论、劝导人。';
  const renderings = [{ tokens: 'n9', zh: '神' }, { tokens: 'n7', zh: '国' }, { tokens: 'n1', zh: '讲论' }, { tokens: 'n3', zh: '劝导' }];
  const cells = wordCover({ renderings }, plain, row, row);
  assert.equal(cells[0].w, 'n5');
  assert.ok(cells.every((cell) => !cell.w.split(' ').includes('n2')));

  // 徒 22:15 ὧν ἑώρακας καὶ ἤκουσας
  const row2 = [word('n1', 'CONJ', 'G3754', '因为'), word('n2', 'R-GPN', 'G3739', '所~的'), word('n3', 'V-RAI-2S', 'G3708', '看见'), word('n4', 'CONJ', 'G2532'), word('n5', 'V-AAI-2S', 'G0191', '听见')];
  const plain2 = '因为就你所看见、所听见的，';
  const cells2 = wordCover({ renderings: [{ tokens: 'n3', zh: '看见' }, { tokens: 'n5', zh: '听见' }] }, plain2, row2, row2);
  assert.equal(cells2[2].w, 'n2');
  assert.equal(cells2[4].w, 'n2');

  // 撒上 12:7：宾格标记 אֵת 带出争讼的事由，离它后面的词远也算
  const row3 = [word('o1', 'HC', 'H9002'), word('o2', 'HVNc1cs', 'H8199'), word('o3', 'HTo', 'H0853'), word('o4', 'HNcfpc', 'H6666'), word('o5', 'HNpt', 'H3068')];
  const plain3 = '就耶和华所做的一切公义的事，争讼。';
  const cells3 = wordCover({ renderings: [{ tokens: 'o2', zh: '争讼' }, { tokens: 'o4', zh: '公义的事' }, { tokens: 'o5', zh: '耶和华' }] }, plain3, row3, row3);
  assert.equal(cells3[0].w, 'o3');

  // 接谓语的「就」是连词，περί 在场也不抢
  const row4 = [word('n1', 'CONJ', 'G2532', '并'), word('n2', 'V-IAI-3S', 'G2980', '讲'), word('n3', 'PREP', 'G4012', '有关'), word('n4', 'N-GSF', 'G0932', '国')];
  assert.equal(wordCover({ renderings: [{ tokens: 'n2', zh: '讲' }, { tokens: 'n4', zh: '国' }] }, '就讲国的事', row4, row4)[0].w, 'n1');
  // 名词译成状语（可 4:33 φωνῇ μεγάλῃ「大声」）也是谓语的一部分
  const row5 = [word('n1', 'CONJ', 'G2532', '并'), word('n2', 'V-AAI-3S', 'G2896', '喊叫'), word('n3', 'N-DSF', 'G5456', '声'), word('n4', 'A-DSF', 'G3173', '大')];
  assert.equal(wordCover({ renderings: [{ tokens: 'n2', zh: '喊叫' }, { tokens: 'n3-n4', zh: '大声' }] }, '就大声喊叫：', row5, row5)[0].w, 'n1');
});

test('补全：语境简义没有的常见译法（μή「绝」、ἀμήν「阿们」、מָה「什么」）；「时候」「事」不抢别的词', () => {
  const covered = (plain: string, row: ReturnType<typeof word>[], renderings: Array<{ tokens: string; zh: string }>) => show(plain, wordCover({ renderings }, plain, row, row));
  // 约 3:11a ἀμὴν ἀμὴν λέγω σοι
  assert.ok(covered('阿们，阿们，我对你说：', [word('n1', 'INJ-HEB', 'G0281', '实在'), word('n2', 'INJ-HEB', 'G0281', '实在'), word('n3', 'V-PAI-1S', 'G3004'), word('n4', 'P-2DS', 'G4771', '你')], [{ tokens: 'n3', zh: '说' }]).startsWith('[阿们=n1]，[阿们=n2]，'));
  // 路 6:37 οὐ μὴ κριθῆτε
  assert.ok(covered('绝不会相信', [word('n1', 'PRT-N', 'G3756', '不'), word('n2', 'PRT-N', 'G3361', ''), word('n3', 'V-AAS-2P', 'G4100')], [{ tokens: 'n3', zh: '相信' }]).startsWith('[绝=n2][不=n1]'));
  // 何 6:4 מָה אֶעֱשֶׂה
  assert.equal(covered('做什么', [word('o1', 'HPi', 'H4100', '怎样'), word('o2', 'HVqi1cs', 'H6213')], [{ tokens: 'o2', zh: '做' }]), '[做=o2][什么=o1]');
  // 可 12:35 διδάσκων ἐν τῷ ἱερῷ：ἐν 是处所
  assert.ok(covered('在圣殿里教导的时候', [word('n1', 'V-PAP-NSM', 'G1321'), word('n2', 'PREP', 'G1722', '在~里'), word('n3', 'T-DSN', 'G3588'), word('n4', 'N-DSN', 'G2411')], [{ tokens: 'n1', zh: '教导' }, { tokens: 'n4', zh: '圣殿' }]).startsWith('[在=n2][圣殿=n4][里=n2][教导=n1'));
  // 路 8:40 ἐν τῷ ὑποστρέφειν
  assert.ok(covered('回来的时候', [word('n1', 'PREP', 'G1722', ''), word('n2', 'T-DSN', 'G3588'), word('n3', 'V-PAN', 'G5290')], [{ tokens: 'n3', zh: '回来' }]).endsWith('时候=n1]'));
  // 可 5:27 τὰ περὶ τοῦ Ἰησοῦ；路 22:49 οἱ περὶ αὐτὸν τὸ ἐσόμενον：περί 是「周围」
  assert.equal(covered('耶稣的事', [word('n1', 'PREP', 'G4012', '关于'), word('n2', 'N-GSM-P', 'G2424')], [{ tokens: 'n2', zh: '耶稣' }]), '[耶稣=n2]{的<n2}[事=n1]');
  // 徒 28:23 πείθων αὐτοὺς περὶ τοῦ Ἰησοῦ：语境简义没给「有关」也认，「有关」「事」都归 περί
  assert.equal(covered('说服他们有关耶稣的事', [word('n1', 'V-PAP-NSM', 'G3982'), word('n2', 'P-APM', 'G0846', '他们'), word('n3', 'PREP', 'G4012', ''), word('n4', 'N-GSM-P', 'G2424')], [{ tokens: 'n1', zh: '说服' }, { tokens: 'n4', zh: '耶稣' }]).replace(/^.*(?=\[有关)/, ''), '[有关=n3][耶稣=n4]{的<n4}[事=n3]');
  assert.ok(covered('在他周围的人看见将要发生的事', [word('n1', 'T-NPM', 'G3588'), word('n2', 'PREP', 'G4012', '周围'), word('n3', 'P-ASM', 'G0846', '他'), word('n4', 'T-ASN', 'G3588'), word('n5', 'V-FDP-ASN', 'G1510'), word('n6', 'V-2AAP-NPM', 'G3708')], [{ tokens: 'n5', zh: '发生' }, { tokens: 'n6', zh: '看见' }]).includes('[周围=n2]'));
});

test('rowWords：合译可以延到下一节开头的子句（徒 15:17c–18a），首句一行含两节的词', () => {
  const words = [{ id: 'n44015017023' }, { id: 'n44015017025' }, { id: 'n44015018001' }];
  const clause = (id: string, first: string, last: string) => ({ id, firstWordId: first, lastWordId: last }) as ClauseEntity;
  const text = (bcv: number, sub: string, span: number) => ({ bcv, sub, translationSpan: span }) as ClauseText;
  const rows = rowWords(
    [text(44015018, 'a', 0), text(44015017, 'c', 3), text(44015017, 'd', 0)],
    [clause('44015017c', 'n44015017023', 'n44015017023'), clause('44015017d', 'n44015017025', 'n44015017025'), clause('44015018a', 'n44015018001', 'n44015018001')],
    words,
  );
  assert.deepEqual([...rows.keys()], ['44015017c']);
  assert.deepEqual(rows.get('44015017c')!.map((word) => word.id), ['n44015017023', 'n44015017025', 'n44015018001']);
});

test('词级对照：动词与隔开的介词合译（tokens 用逗号分段），中间的词不算在内', () => {
  const cover = wordCover({ renderings: [{ tokens: 'o1,o3', zh: '扑向' }, { tokens: 'o2', zh: '人' }] }, '人扑向他们', tokens);
  assert.deepEqual(lex(cover), ['o2', 'o1 o3', 'o1 o3', '', '']);
});
