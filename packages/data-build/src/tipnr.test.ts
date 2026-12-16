import assert from 'node:assert/strict';
import { test } from 'node:test';
import { articleHtml, parseTipnr, stepRangeToBcv, stepRefToBcv } from './tipnr.js';

const T = '\t';
const sample = [
  '$==========PERSON(s)',
  `UnifiedName=uStrong${T}Description${T}Parents Male+Female${T}Siblings`,
  '– Significance\tUniqueName\tdStrong«eStrong=Heb/Grk',
  '$========== PERSON(s)',
  `Joseph@Gen.30.24-Rev=H3130G${T}Jacob's son${T}Israel@Gen.25.26-Rev + Rachel@Gen.29.6-Mat${T}Reuben@Gen.29.32-Rev, Benjamin@Gen.35.18-Rev${T}Asenath@Gen.41.45-${T}Manasseh@Gen.41.51-Rev, Ephraim@Gen.41.52-Zec${T}Early Patriarch${T}#…${T}Male${T}${T}`,
  `– Named${T}Joseph@Gen.30.24-Rev${T}H3130G«H3130=יוֹסֵף${T}Joseph${T}https://www.stepbible.org/?q=version=ESV|reference=Gen.30.24${T}Gen.30.24; Gen.42.6; Num.13.22a; LXX.Gen.46.20`,
  `– Greek${T}Joseph@Gen.30.24-Rev${T}G2501N«G2501=Ἰωσήφ${T}Joseph${T}https://x${T}Act.7.13a; Act.7.13b`,
  `– Total${T}Joseph${T}H3130G, G2501N${T}Gen.30.24; 37; 39${T}9`,
  '@Brief= Son of Jacob',
  '@Short= Joseph rose to power in Egypt.',
  '@Article= Joseph was the son of Rachel (<ref="Gen.30.22-24">Gen.30.22-24</ref>). <BR>He saved <strong="H3478">Israel</strong>.',
  '$========== PLACE',
  `Hebron@Gen.13.18-Neh=H2275A${T}Hebron${T}Mareshah@1Ch.2.42=H4762I${T}${T}https://www.google.com/maps/@31.535,35.094,14z${T}x${T}>${T}#…${T}Place`,
  `– Named${T}Kiriath-arba${T}Hebron@Gen.13.18-Neh${T}H7153«H7153=קִרְיַת אַרְבַּע${T}Kiriath-arba${T}https://x${T}Gen.23.2; Gen.35.27`,
  '$========== PLACE',
  `Nowhere@Gen.1.1=H9999${T}Nowhere${T}${T}${T}https://www.google.com/maps/@0,0,14z`,
  '$========== OTHER',
  `Molech@Lev.18.21=H4432${T}God`,
].join('\n');

test('节号与区间：a/b 后缀、LXX 独有、同章与跨章区间', () => {
  assert.equal(stepRefToBcv('Num.13.22a'), 4013022);
  assert.equal(stepRefToBcv('LXX.Gen.46.20'), null);
  assert.equal(stepRefToBcv('1Ch.2.42'), 13002042);
  assert.deepEqual(stepRangeToBcv('Gen.30.22-24'), [1030022, 1030024]);
  assert.deepEqual(stepRangeToBcv('Gen.30.22-31.2'), [1030022, 1031002]);
  assert.deepEqual(stepRangeToBcv('1Ch.2.42,43'), [13002042, 13002042]);
});

test('短文：经文链接换成 data-bcv，<BR> 分段，其余标签去掉', () => {
  assert.equal(
    articleHtml('A (<ref="Gen.30.22-24">Gen.30.22-24</ref>). <BR>B <strong="H3478">Israel</strong> & C'),
    '<p>A (<a data-bcv="1030022-1030024">Gen.30.22-24</a>).</p><p>B Israel &amp; C</p>',
  );
});

test('人物：近亲、dStrong、全部出处；说明区的表头不当记录', () => {
  const report: string[] = [];
  const entities = parseTipnr(sample, (kind, ref, detail) => report.push(`${kind} ${ref} ${detail}`));
  assert.deepEqual(entities.map((entity) => entity.id), ['Joseph@Gen.30.24-Rev', 'Hebron@Gen.13.18-Neh', 'Nowhere@Gen.1.1']);
  const joseph = entities[0];
  assert.equal(joseph.kind, 'person');
  assert.equal(joseph.name, 'Joseph');
  assert.equal(joseph.summary, 'Joseph rose to power in Egypt.');
  assert.match(joseph.article, /^<p>Joseph was the son of Rachel \(<a data-bcv="1030022-1030024">/);
  assert.deepEqual(joseph.family, [
    { id: 'Israel@Gen.25.26-Rev', relation: 'father' },
    { id: 'Rachel@Gen.29.6-Mat', relation: 'mother' },
    { id: 'Reuben@Gen.29.32-Rev', relation: 'sibling' },
    { id: 'Benjamin@Gen.35.18-Rev', relation: 'sibling' },
    { id: 'Asenath@Gen.41.45-', relation: 'spouse' },
    { id: 'Manasseh@Gen.41.51-Rev', relation: 'child' },
    { id: 'Ephraim@Gen.41.52-Zec', relation: 'child' },
  ]);
  assert.deepEqual([...joseph.strongs], ['H3130G', 'G2501N']);
  assert.deepEqual([...joseph.refs], [1030024, 1042006, 4013022, 44007013]);
  assert.deepEqual(report, []);
});

test('地点：坐标取自 GoogleMap 链接，@0,0 为没有坐标；别名行的 dStrong 也收', () => {
  const [, hebron, nowhere] = parseTipnr(sample, () => {});
  assert.equal(hebron.kind, 'place');
  assert.equal(hebron.lat, 31.535);
  assert.equal(hebron.lon, 35.094);
  assert.deepEqual([...hebron.strongs], ['H7153']);
  assert.deepEqual([...hebron.refs], [1023002, 1035027]);
  assert.equal(nowhere.lat, null);
  assert.equal(nowhere.lon, null);
});
