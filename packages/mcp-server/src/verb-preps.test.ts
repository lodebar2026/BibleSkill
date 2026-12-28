import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prepEvidence, verbPrepsMarkdown } from './verb-preps.js';

// 自拟的词条，只仿学术词典的格式
const ARTICLE = '<p>① be strong Mt 9:12. ② prevail; οὐκ ἴσχυσεν Rv 12:8. κατά τινος over someone Ac 19:16; w. εἰς foll. ③ receive ἕν τι Lk 18:30.</p>';

test('词典依据：本节出处前写了介词、只列有搭配、没提；省音形也认', () => {
  assert.equal(prepEvidence(ARTICLE, 44019016, 'κατά').level, 'verse');
  assert.equal(prepEvidence(ARTICLE.replace('κατά τινος', 'καθ᾽ ὑμῶν'), 44019016, 'κατά').level, 'verse');
  assert.equal(prepEvidence(ARTICLE, 45001001, 'κατά').level, 'pattern');
  assert.equal(prepEvidence(ARTICLE, 45001001, 'εἰς').level, 'pattern');
  assert.equal(prepEvidence(ARTICLE, 44019016, 'περί').level, 'none');
});

test('词典依据：ἕν（一）不当成介词 ἐν', () => {
  assert.equal(prepEvidence(ARTICLE, 42018030, 'ἐν').level, 'none');
});

test('希伯来文词典依据：出处前最近的介词才算，分号隔开的是另一种用法', () => {
  const article = '<p>1. to lean, with בְּ Dt 28:52 Ju 9:26 ; with עַל 2K 18:20 ; abs. Is 12:2. 2. to press someone Jg 3:12 ( + מִן away). 3. the god אֵל Gn 1:1.</p>';
  assert.equal(prepEvidence(article, 7009026, 'בְּ').level, 'verse');
  assert.equal(prepEvidence(article, 12018020, 'עַל').level, 'verse');
  assert.equal(prepEvidence(article, 12018020, 'בְּ').level, 'pattern');
  assert.equal(prepEvidence(article, 23012002, 'עַל').level, 'pattern');
  assert.equal(prepEvidence(article, 7003012, 'מִן').level, 'verse');
  assert.equal(prepEvidence(article, 1001001, 'אֶל').level, 'none');
});

test('清单：没有候选时只有标题', () => {
  assert.match(verbPrepsMarkdown([], '使徒行传', '2026-01-01'), /共 0 处/);
});
