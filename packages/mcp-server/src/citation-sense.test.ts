/**
 * 学术词典按经文出处找本处义项：认书卷缩写与连写的出处，截出义项开头到出处。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { citationPositions, senseExcerpt } from './citation-sense.js';

const ACTS_15_25 = 44015025;

test('出处：「Ac 15:22, 25, 28」里的 25、「Ac 15:23; 23:26」里的 23:26、范围都认；别卷、别章不认', () => {
  assert.equal(citationPositions('as administrative t.t. Ac 15:22, 25, 28 (cp. Jos.)', ACTS_15_25).length, 1);
  assert.equal(citationPositions('greetings to the brethren Ac 15:23; 23:26; Js 1:1', 44023026).length, 1);
  assert.equal(citationPositions('Ac 15:20–30', ACTS_15_25).length, 1);
  assert.equal(citationPositions('Ac 14:25; Lk 15:25', ACTS_15_25).length, 0);
  assert.equal(citationPositions('1 Cor 7:30ab; 2 Cor 7:7', 47007007).length, 1);
  // 「Ac 15:22, Js 1:1」逗号后是新书卷名，不把 1 当成 15 章的节
  assert.equal(citationPositions('Ac 15:22, Js 1:25', ACTS_15_25).length, 0);
});

const transeq = (gloss: string) => `<span class="field-transeq"><span style="font-style:italic">${gloss}</span></span>`;
const DOKEO = `<p>δοκέω … ① to consider as probable, ${transeq('think, believe')} Mt 3:9. ② to appear … ⓐ seem … ⓑ impers. δοκεῖ μοι ${transeq('it seems to me')} J 11:56. `
  + `β. ${transeq('it seems best to me, I decide, I resolve')} w. inf. foll. Lk 1:3; as administrative t.t. Ac 15:22, 25, 28 (cp. Jos.)</p>`;

test('本处义项：给列了本节的义项的简义（BDAG 的 transeq），不给整段；找不到本节时为 undefined', () => {
  assert.equal(senseExcerpt(DOKEO, [ACTS_15_25]), 'it seems best to me, I decide, I resolve');
  assert.equal(senseExcerpt(DOKEO, [44016001]), undefined);
});

test('本处义项：本义项没有简义时取紧挨本节出处的例句译文；别处经文的例句不算', () => {
  const html = `② in impv., a formalized greeting … ⓑ elliptically at the beginning of a letter (X., Cyr. 4, 5, 27) τοῖς ἀδελφοῖς … χαίρειν ${transeq('greetings to the brethren')} Ac 15:23`;
  assert.equal(senseExcerpt(html, [44015023]), '本节：greetings to the brethren');
  const elsewhere = `① to go out, ${transeq('go out')} τ. οἰκίας Mt 13:1. οὐ μὴ ἐξέλθῃς ${transeq('you will never be released')} Mt 5:26; J 4:43. —Cp. Ac 15:24`;
  assert.equal(senseExcerpt(elsewhere, [44015024]), 'go out');
});

test('本处义项：HALOT 的粗体简义、「—12.」标号、只隔空格的连写出处', () => {
  const bold = (gloss: string) => `<span style="font-weight:bold">${gloss}</span>`;
  const html = `ראה ${bold('qal')}: 1. ${bold('see')} Gn 1:4.—12. ${bold('choose, select')} with acc. and לְ Gn 22:8 41:33 Dt 12:13.—13. a. to understand Gn 2:19`;
  assert.equal(senseExcerpt(html, [1041033]), 'choose, select');
  assert.equal(senseExcerpt(html, [1002019]), 'a. to understand Gn 2:19');
});

test('本处义项：词条开头列词形时引的经文不算，取义项里的；圆圈数字分义项时普通数字不当标号', () => {
  const html = `παραδίδωμι … ptc. παραδεδωκώς (Ac 15:26) ① to convey, ${transeq('hand over')} … ② … Mk 4:37. — ${transeq('men who have risked their lives')} Ac 15:26`;
  assert.equal(senseExcerpt(html, [44015026]), '本节：men who have risked their lives');
});
