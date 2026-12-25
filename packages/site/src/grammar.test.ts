import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { DiagramWord, Token } from '@bs/core';
import { buildSite } from './build.js';
import { checkSite } from './check.js';
import { createGrammar, createSite } from './fixture.js';
import { quoteHtml } from './grammar-quote.js';

const base = createSite();
const site = { ...base, grammar: createGrammar(base.dir, base.db) };
const draft = path.join(site.grammar, '希伯来文', 'H1.md');
const original = readFileSync(draft, 'utf8');
const read = (name: string) => readFileSync(path.join(site.out, name), 'utf8');
const words = (name: string) => JSON.parse(/^window\.BS_WORDS=(.*);\n$/s.exec(read(name))![1]) as Record<string, DiagramWord>;
before(() => buildSite(site, '2026-01-02'));
after(() => rmSync(site.dir, { recursive: true, force: true }));

test('例句：逐词带编号，从右往左，标色落在词上，词卡数据齐全', () => {
  const html = read('articles/grammar/hebrew/h1/index.html');
  assert.ok(html.includes('<div class="quote o" lang="hbo" dir="rtl"><mark class="m-key"><span class="tok" data-id="o191170010011">הַלְלוּ</span></mark> <mark class="m-ref"><span class="tok" data-id="o191170010021">יְהוָה</span></mark></div>'));
  assert.ok(html.includes('<bdi class="o he" lang="hbo" dir="rtl">הַלְלוּ … יְהוָה</bdi>'));
  assert.deepEqual(Object.keys(words('articles/grammar/hebrew/h1/data.js')), ['o191170010011', 'o191170010021']);
});

test('以希伯来文开头、后面是中文的段落、列表项、格子：整段从左往右，只有希伯来文那几个词反向', () => {
  const html = read('articles/grammar/hebrew/h1/index.html');
  const he = (text: string) => `<bdi class="o he" lang="hbo" dir="rtl">${text}</bdi>`;
  assert.match(html, /<div id="grammar" dir="ltr"/);
  assert.ok(html.includes(`<p>${he('הַלְלוּ … יְהוָה')}，开头是希伯来文`));
  assert.ok(html.includes(`<li>${he('יְהוָה')}、${he('הַלְלוּ')}：列表也是</li>`));
  assert.ok(html.includes(`data-label="怎么认">${he('הַלְלוּ')}：复数`));
  assert.doesNotMatch(html, /dir="auto"|<(?:p|li|td|tr|table|ul|h\d)[^>]*dir="rtl"/);
});

test('一个词拆成几个词素：相接处没有空白，词与词之间照旧', () => {
  const verse = [['a', 'בְּ', ''], ['b', 'יָד', ''], ['c', 'וֹ', ' '], ['d', 'גָבַר', ' ']].map(([id, surface, after]) => ({ id, surface, after }) as Token);
  const { html } = quoteHtml('בְּ**יָד**וֹ גָבַר', verse);
  assert.equal(html, '<span class="tok je" data-id="a">בְּ</span><mark class="m-key"><span class="tok js je" data-id="b">יָד</span></mark><span class="tok js" data-id="c">וֹ</span> <span class="tok" data-id="d">גָבַר</span>');
});

test('例句照异文引用：用异文的词并注明，不与同一位置上正文的词相混', () => {
  const html = read('articles/grammar/greek/g1/index.html');
  assert.match(html, /data-id="n44009021013v">εἰς</);
  assert.match(html, /data-id="n44009021013">ἐν</);
  const data = words('articles/grammar/greek/g1/data.js');
  assert.equal(data.n44009021013v.variant, true);
  assert.equal(data.n44009021013.variant, undefined);
});

test('链接：编号到锚点，经文只链已公开的章；目录、顶栏入口与审校标记', () => {
  const html = read('articles/grammar/hebrew/h1/index.html');
  assert.match(html, /<tr id="h1-1-1">/);
  assert.match(html, /<a id="h1-1-1-1" href/);
  assert.match(html, /href="[^"]*articles\/grammar\/greek\/g1\/#g1-1">G1\.1</);
  assert.match(html, /href="[^"]*psalms\/117\/#v1">诗 117:1<\/a>、创 1:1</);
  assert.match(html, /<li><a href="#h1-1">/);
  assert.match(html, /AI 撰写，未经人工审校（2026-01-01）/);
  assert.match(read('articles/grammar/greek/g1/index.html'), /已人工审校（2026-01-01）/);
  assert.match(read('psalms/117/index.html'), /class="grammar-link" href="\.\.\/\.\.\/articles\/grammar\/#hebrew"/);
  const home = read('articles/grammar/index.html');
  assert.match(home, /href="hebrew\/h1\/#h1-1"/);
  assert.match(home, /某语法书/);
  assert.doesNotMatch(home, /PRIVATE-ID|不是书/);
  assert.match(read('sitemap.xml'), /articles\/grammar\/hebrew\/h1\//);
});

test('顶栏：语法页没有选书卷与阅读模式，有章名、语言切换与返回经文；阅读页反过来', () => {
  const page = read('articles/grammar/hebrew/h1/index.html');
  const home = read('articles/grammar/index.html');
  const reading = read('psalms/117/index.html');
  const top = (html: string) => /<header[\s\S]*<\/header>/.exec(html)![0];
  for (const html of [page, home]) {
    assert.doesNotMatch(html, /refBtn|选择书卷|modeSwitch|layoutSwitch|class="grammar-link"/);
    assert.match(top(html), /id="backToText" href="[./]+psalms\/117\/"/);
    assert.match(top(html), /id="themeToggle"/);
  }
  assert.match(top(page), /<span>H1<\/span> <span>祈使<\/span>/);
  assert.match(top(page), /aria-current="true">希伯来文<\/a><a href="[./]+articles\/grammar\/greek\/g1\/">希腊文/);
  assert.match(top(home), /<a href="#hebrew">希伯来文<\/a><a href="#greek">希腊文/);
  assert.match(top(reading), /refBtn[\s\S]*modeSwitch/);
  assert.doesNotMatch(reading, /backToText/);
});

test('检查：通过；改了稿子要重新生成；不给语法稿就没有入口', async () => {
  assert.deepEqual((await checkSite(site, false)).errors, []);
  writeFileSync(draft, original.replace('“要赞美”', '“当赞美”'));
  assert.ok((await checkSite(site, false)).errors.some((error) => /hebrew\/h1：语法稿或公开库在生成之后改过/.test(error)));
  writeFileSync(draft, original);
  await buildSite(base, '2026-01-02');
  assert.doesNotMatch(read('psalms/117/index.html'), /grammar-link/);
  assert.deepEqual((await checkSite(base, false)).errors, []);
});

test('写错的稿子报出文件与行：引文不符、标记只盖住半个词、没有的编号', async () => {
  for (const [from, to, message] of [
    ['**הַלְלוּ** <ins>', '**הַלְלוּ** גָבַר <ins>', /希伯来文\/H1\.md:\d+–\d+ 引文与公开库不符/],
    ['**הַלְלוּ** <ins>', '**הַלְ**לוּ <ins>', /标记没有落在整词上/],
    ['参看 G1.1', '参看 G9.9', /没有这个编号：G9\.9/],
  ] as const) {
    assert.ok(original.includes(from));
    writeFileSync(draft, original.replace(from, to));
    await assert.rejects(buildSite(site, '2026-01-02'), message);
  }
  writeFileSync(draft, original);
});
