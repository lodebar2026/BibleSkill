/**
 * 学术词典按经文出处找本处义项：认书卷缩写与连写的出处，截出义项开头到出处。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { citationPositions, senseExcerpt, senseText, withoutExtraBiblical } from './citation-sense.js';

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

// 按支配格分义项的动词词条：词干名、「1a.」「b.」标号也是粗体，不算简义；各词干的义项标号从 1 重来
const b = (text: string) => `<span style="font-weight:bold">${text}</span>`;
const AMAN = `אמן I 97.18.35 vb.—${b('Ni.')} 45.10.20 Pf. נֶאְמַן — ${b('1. ')} ${b('be trustworthy')}, of Y. Is 49:7. ${b('2. ')} ${b('be firm')}, of persons Is 7:9. `
  + `${b('Hi.')} 52.8.12 Pf. הֶאֱמִין — ${b('1a. ')} ${b('believe')}, ${b('trust')} someone, with accus. Jg 11:20, לְ of obj. Gn 45:26; Y., with בְּ of obj. Gn 15:6. `
  + `${b('b. ')} ${b('believe')} without obj. Ex 4:31. ${b('2. ')} ${b('stand still')} Jb 39:24.`;
const SHAMAR = `שׁמר vb. — Qal 427 ${b('Pf')}. שָׁמַר — ${b('1a. ')} ${b('keep')}, ${b('tend')} animals Ex 22:9, garden Gn 2:15. ${b('b.')} without obj., ${b('keep sheep')} Gn 30:31.`;

test('本处义项：「1a.」标号，词干名与「b.」等粗体标签不当简义', () => {
  assert.equal(senseExcerpt(SHAMAR, [1002015]), 'keep; tend');
  assert.equal(senseExcerpt(SHAMAR, [1030031]), 'keep sheep');
  assert.equal(senseExcerpt(AMAN, [1015006]), 'believe; trust');
});

test('本处义项全文：带支配格与介词搭配，冠上词干名，到下一个义项标号为止', () => {
  assert.equal(senseText(AMAN, [1015006]), 'Hi. 1a. believe, trust someone, with accus. Jg 11:20, לְ of obj. Gn 45:26; Y., with בְּ of obj. Gn 15:6.');
  assert.equal(senseText(AMAN, [23007009]), 'Ni. 2. be firm, of persons Is 7:9.');
  // 同形词的参见条、没列本节的词条：没有本处义项
  assert.equal(senseText('רָאָה, see דָּאָה kite.', [1022008]), undefined);
  assert.equal(senseText(SHAMAR, [1022008]), undefined);
});

test('本处义项全文：出处在介词汇总里时从汇总取；出处前面没有义项标号时不给', () => {
  const laqah = `לקח vb. — Qal ${b('1. ')} ${b('take')} Gn 2:15. ${b('h. ')} ${b('grasp')}, i.e. understand 4QInstr 77 4. Preps.: (1) לְ to, for oneself Gn 14:21. (2) בְּ in hand Gn 22:6.`;
  assert.equal(senseText(laqah, [1022006]), 'Qal. Preps.: (1) לְ to, for oneself Gn 14:21. (2) בְּ in hand Gn 22:6.');
  assert.equal(senseText(`שׂים vb. — Qal Pf. שָׂם Gn 22:6; impf. יָשִׂים — ${b('1. ')} ${b('put')} Gn 2:8.`, [1022006]), undefined);
});

test('圣经以外的出处：死海古卷、便西拉、铭文整项去掉，括号里为它作注的连括号去掉', () => {
  assert.equal(withoutExtraBiblical('2a. keep, retain food in store Gn 41:35, lost item CD 9 16, words in mind Gn 37:11.'),
    '2a. keep, retain food in store Gn 41:35, words in mind Gn 37:11.');
  assert.equal(withoutExtraBiblical('5b. watch for, twilight Jb 24:15; אֶל for signal Lachish ost. 4:11.'), '5b. watch for, twilight Jb 24:15.');
  assert.equal(withoutExtraBiblical('2. be declared reliable, of witness 4QOrd a 2 9, person Si 36:21.'), '2. be declared reliable.');
  assert.equal(withoutExtraBiblical('1. word (f. Si 43:29) Gn 15:1; 11QT 66 9; Ex 4:10.').replace(/\s+/g, ' '), '1. word Gn 15:1; Ex 4:10.');
  const html = `דבר n.m. — ${b('1. ')} ${b('word')}, accusation CD 9 3, דְּבַר־י׳ word of Y. Gn 15:1.`;
  assert.equal(senseText(html, [1015001]), '1. word, דְּבַר־י׳ word of Y. Gn 15:1.');
});
