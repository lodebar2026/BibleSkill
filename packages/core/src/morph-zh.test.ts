import assert from 'node:assert/strict';
import { test } from 'node:test';
import { morphZh } from './morph-zh.js';

test('新约词法展开译成中文', () => {
  assert.equal(morphZh('Function=Verb; Tense=2nd Aorist; Voice=Active; Mood=Indicative; Person=3rd; Number=Singular'),
    '动词 · 第二不定过去时 · 主动态 · 直说语气 · 第三人称 · 单数');
  assert.equal(morphZh('Function=Verb; Tense=Present; Voice=Middle or Passive Deponent; Form=Participle; Case=Nominative; Number=Singular; Gender=Masculine'),
    '动词 · 现在时 · 中被同形（异态） · 分词 · 主格 · 单数 · 阳性');
  assert.equal(morphZh('Function=Negative Particle; Extra=Negative; Extra=Negative'), '否定小品词');
});

test('旧约：词干带作用与语态，动词形式带转写名，不定式并入独立形、附属形', () => {
  assert.equal(morphZh('Function=Verb ; Stem=Qal (hence Action=Simple; Voice=Active); Form=Consecutive Imperfect (hence Tense=Past/present; Mood=Indicative); Person=Third; Gender=Masculine; Number=Singular'),
    '动词 · Qal 词干 · 连续未完成式（wayyiqtol） · 第三人称 · 阳性 · 单数');
  assert.equal(morphZh('Function=Verb ; Stem=Hiphil (hence Action=Causative/declarative; Voice=Active); Form=Imperfect (hence Tense=Future/present; Mood=Cohortative); Person=First; Gender=Either gender; Number=Plural'),
    '动词 · Hiphil 词干（使役） · 未完成式（yiqtol） · 鼓励式（cohortative） · 第一人称 · 通性 · 复数');
  assert.equal(morphZh('Function=Verb ; Stem=Niphal (hence Action=Simple; Voice=Passive); Form=Infinitive ; State=Absolute'), '动词 · Niphal 词干（被动） · 不定式独立形');
  assert.equal(morphZh('Function=Noun ; Form=Common ; Gender=Masculine; Number=Singular; State=Construct'), '普通名词 · 阳性 · 单数 · 附属形');
  assert.equal(morphZh('Function=Particle ; Form=Definite article (Hebrew)'), '定冠词');
  assert.equal(morphZh('Function=Particle ; Form=Object indicator'), '宾语标记');
  assert.equal(morphZh('Function=Particle ; Form=Conditional'), '从句连词');
});

test('旧约介词标为含冠词的：后面接代词后缀时只说介词', () => {
  const definite = 'Function=Preposition ; Form=Definite';
  assert.equal(morphZh(definite), '介词（含冠词）');
  assert.equal(morphZh(definite, 'HNcbsa'), '介词（含冠词）');
  assert.equal(morphZh(definite, 'HSp3mp'), '介词');
  assert.equal(morphZh(definite, 'ASp3ms'), '介词');
});

test('没有展开时返回 null，认不得的值照原文保留', () => {
  assert.equal(morphZh(null), null);
  assert.equal(morphZh('Function=Something new'), 'Something new');
});

test('两个词合写：两段之间用加号（徒 18:19 κἀκείνους）', () => {
  assert.equal(morphZh('Function=Conjunction + Function=Demonstrative pronoun; Case=Accusative; Number=Plural; Gender=Masculine'),
    '连词 + 指示代词 · 宾格 · 复数 · 阳性');
});
