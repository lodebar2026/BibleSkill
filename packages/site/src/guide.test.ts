import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { DiagramData } from '@bs/core';
import { buildSite } from './build.js';
import { checkSite } from './check.js';
import { createGrammar, createSite } from './fixture.js';
import { excerptDiagram } from './guide-excerpt.js';
import { exampleOf, GUIDE_PAGES } from './guide-source.js';

const word = (verse: number, no: number) => `o32002${String(verse).padStart(3, '0')}${String(no).padStart(3, '0')}1`;
const clause = (id: string, extra: object = {}) => ({
  id, fromWordId: word(Number(id.slice(5, 8)), 1), parentId: null, gapFrom: null, targetWordIds: [], logic: null, chips: [{ role: 'V', wordIds: [word(Number(id.slice(5, 8)), 1)] }], ...extra,
});
const colon = (id: string, strophe: number | null, clauseId = `${id.split('.')[0]}a`) => ({ id, bcv: Number(id.split('.')[0]), strophe, wordIds: [], chips: [{ clauseId }] });
/** 五节：每节一句、一个诗行；1–2 节一联，3–4 节一联，5 节单独。 */
function chapter(change: (data: DiagramData) => void = () => {}): DiagramData {
  const verses = [1, 2, 3, 4, 5];
  const data = {
    title: '约拿书 2', isOT: true, lexicon: {},
    verses: verses.map((n) => ({ bcv: 32002000 + n, verse: n, wordIds: [word(n, 1), word(n, 2)] })),
    words: Object.fromEntries(verses.flatMap((n) => [1, 2].map((no) => [word(n, no), { text: `${n}.${no}` }]))),
    clauses: verses.map((n) => clause(`3200200${n}a`)),
    poetry: {
      colons: [['1', 0], ['2', 0], ['3', 1], ['4', 1], ['5', null]].map(([n, strophe]) => colon(`3200200${n}.1`, strophe as number | null)),
      strophes: [{ members: ['32002001a', '32002002a'] }, { members: ['32002003a', '32002004a'] }],
      stanzas: [{ first: '32002001.1', last: '32002002.1' }, { first: '32002003.1', last: '32002005.1' }],
      devices: [{ wordIds: [[word(1, 1)], [word(3, 1)]] }, { wordIds: [[word(3, 2)], [word(4, 2)]] }],
      chiasms: [{ elements: [{ memberIds: ['32002001a'], wordIds: [] }] }, { elements: [{ memberIds: ['32002003a'], wordIds: [word(3, 1)] }] }],
      quotes: [{ clauseIds: ['32002002a', '32002003a'] }, { clauseIds: ['32002001a'] }],
      acrostic: { 32002001: 'א', 32002004: 'ד' },
    },
  } as unknown as DiagramData;
  change(data);
  return data;
}

test('截取几节：只留范围内的句子、词、诗行，联的下标重算，不指向范围外', () => {
  const whole = chapter((data) => {
    Object.assign(data.clauses[2], {
      logic: { label: '原因', targetIds: ['32002001a'], line: true },
      chips: [{ role: 'O', wordIds: [word(3, 1)], slots: [{ clauseIds: ['32002005a'] }, { clauseIds: ['32002004a', '32002005a'] }] }],
    });
  });
  const before = JSON.stringify(whole);
  const part = excerptDiagram(whole, 3, 4);
  assert.equal(JSON.stringify(whole), before, '不改动原来的数据');
  assert.deepEqual(part.clauses.map(({ id }) => id), ['32002003a', '32002004a']);
  assert.deepEqual(Object.keys(part.words), [word(3, 1), word(3, 2), word(4, 1), word(4, 2)]);
  assert.deepEqual(part.clauses[0].chips[0].slots, [{ clauseIds: ['32002004a'] }]);
  assert.deepEqual(part.clauses[0].logic, { label: '原因', targetIds: [], line: false });
  const poetry = part.poetry!;
  assert.deepEqual(poetry.colons.map(({ strophe }) => strophe), [0, 0]);
  assert.equal(poetry.strophes.length, 1);
  assert.deepEqual(poetry.stanzas, [{ first: '32002003.1', last: '32002004.1' }]);
  assert.deepEqual(poetry.devices, [{ wordIds: [[word(3, 2)], [word(4, 2)]] }]);
  assert.equal(poetry.chiasms.length, 1);
  assert.deepEqual(poetry.quotes, [{ clauseIds: ['32002003a'] }]);
  assert.deepEqual(poetry.acrostic, { 32002004: 'ד' });
  assert.doesNotMatch(JSON.stringify(part), /3200200[125]/);
});

test('截断了结构就报错：上层句子、承接的动词、联、合译的节、没有的节', () => {
  const cut = (from: number, to: number, change?: (data: DiagramData) => void) => () => excerptDiagram(chapter(change), from, to);
  assert.throws(cut(3, 4, (data) => { data.clauses[2].parentId = '32002001a'; }), /上层 32002001a 在范围外/);
  assert.throws(cut(3, 4, (data) => { data.clauses[2].gapFrom = '32002001a'; }), /承接的动词/);
  assert.throws(cut(2, 4), /联 32002001a、32002002a 只有一部分/);
  assert.throws(cut(3, 4, (data) => { data.verses[3].through = 32002005; }), /合译/);
  assert.throws(cut(5, 6), /有的节不存在/);
});

test('示例的写法', () => {
  assert.deepEqual(exampleOf('图：得 1:14-16'), { book: '得', chapter: 1, from: 14, to: 16 });
  assert.deepEqual(exampleOf('图：路 1:46'), { book: '路', chapter: 1, from: 46, to: 46 });
  assert.equal(exampleOf('图上的画法'), null);
});

const base = createSite();
const guide = path.join(base.dir, 'guide');
const site = { ...base, grammar: createGrammar(base.dir, base.db), guide };
const page = (title: string, body = '看 [1a]，见 H1.1.1。') => `# ${title}\n\n状态：未审校，2026-01-01。\n\n${body}\n\n图：诗 117:1-2\n\n## 怎么读\n\n- 见[总说](总说.md)\n`;
const home = path.join(guide, '总说.md');
const read = (name: string) => readFileSync(path.join(site.out, name), 'utf8');
before(async () => {
  mkdirSync(guide);
  for (const { file } of GUIDE_PAGES) writeFileSync(path.join(guide, `${file}.md`), page(file));
  writeFileSync(home, page('怎样读结构图', '看 [1a] 与 [诗 117:2a]，见 H1.1.1。\n\n| 图上看到 | 见 |\n|---|---|\n| 一个框 [2a] | H1.1 |'));
  await buildSite(site, '2026-01-02');
});
after(() => rmSync(base.dir, { recursive: true, force: true }));

test('说明页：示例图的数据、句子编号与语法编号的链接、没有脚本时的原文与译文、入口', async () => {
  const html = read('articles/diagram/index.html');
  assert.match(html, /<a class="gd-ref" href="#c1a">1a<\/a>/);
  assert.match(html, /<a class="gd-ref" href="#c2a">诗 117:2a<\/a>/);
  assert.match(html, /href="[^"]*articles\/grammar\/hebrew\/h1\/#h1-1-1">H1\.1\.1</);
  assert.match(html, /id="c1a" data-clause="19117001a"/);
  assert.match(html, /赞美耶和华/);
  assert.match(html, /psalms\/117\/\?view=diagram#v1/);
  assert.match(html, /未经人工审校/);
  assert.match(read('articles/diagram/greek-poetry/index.html'), /href="\.\.\/\.\.\/\.\.\/articles\/diagram\/"/);
  assert.match(read('psalms/117/index.html'), /articles\/diagram\/hebrew-narrative\//);
  assert.match(read('sitemap.xml'), /articles\/diagram\/hebrew-poetry\//);
  assert.deepEqual((await checkSite(site, false)).errors, []);
  assert.deepEqual((await buildSite(site, '2026-01-02')).written, []);
});

test('写错的编号、示例报出稿子与行号；改了稿子要重新生成', async () => {
  const original = readFileSync(home, 'utf8');
  for (const [from, to, message] of [
    ['看 [1a]', '看 [9z]', /总说\.md:5 本页的示例里没有 9z/],
    ['[诗 117:2a]', '[诗 1:2a]', /各页的示例里都没有 诗 1:2a/],
    ['H1.1.1', 'H9.9', /没有这个编号：H9\.9/],
    ['图：诗 117:1-2', '图：诗 1:1-2', /诗 1 还没有公开/],
    ['(总说.md)', '(别的.md)', /没有这个页面：别的\.md/],
  ] as const) {
    assert.ok(original.includes(from));
    writeFileSync(home, original.replace(from, to));
    await assert.rejects(buildSite(site, '2026-01-02'), message);
  }
  writeFileSync(home, original.replace('怎么读', '怎样读'));
  assert.ok((await checkSite(site, false)).errors.some((error) => /articles\/diagram/.test(error)));
  writeFileSync(home, original);
});

test('不给说明稿就没有这一栏，也没有入口', async () => {
  const options = { ...site, guide: undefined };
  await buildSite(options, '2026-01-02');
  assert.throws(() => read('articles/diagram/index.html'));
  assert.doesNotMatch(read('psalms/117/index.html') + read('sitemap.xml') + read('about/index.html'), /articles\/diagram/);
  assert.deepEqual((await checkSite(options, false)).errors, []);
});
