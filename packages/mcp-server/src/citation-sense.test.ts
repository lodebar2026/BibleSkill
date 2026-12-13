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

const DOKEO = '<p>δοκέω … ① to consider as probable, <i>think, believe</i> Mt 3:9. ② <i>to appear</i> … ⓐ seem … ⓑ impers. δοκεῖ μοι <i>it seems to me</i> J 11:56. '
  + 'β. <i>it seems best to me, I decide, I resolve</i> w. inf. foll. Lk 1:3; as administrative t.t. Ac 15:22, 25, 28 (cp. Jos.)</p>';

test('本处义项：取列了本节的义项，带上一级义项的开头；找不到本节时为 undefined', () => {
  const excerpt = senseExcerpt(DOKEO, [ACTS_15_25])!;
  assert.match(excerpt, /^ⓑ impers\./);
  assert.match(excerpt, /β\. it seems best to me, I decide/);
  assert.match(excerpt, /Ac 15:22, 25$/);
  assert.equal(senseExcerpt(DOKEO, [44016001]), undefined);
});

test('本处义项：词条开头列词形时引的经文不算，取义项里的；圆圈数字分义项时普通数字不当标号', () => {
  const html = 'παραδίδωμι … ptc. παραδεδωκώς (Ac 15:26) ① to convey, hand over … men who have risked their lives Ac 15:26. ② … Mk 4:37. — x';
  assert.match(senseExcerpt(html, [44015026])!, /^① to convey.*risked their lives Ac 15:26$/);
});
