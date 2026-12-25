/** 每条检查各做一个故意违规的样例。 */
import assert from 'node:assert/strict';
import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { DiagramData } from '@bs/core';
import { buildSite, type SiteOptions } from './build.js';
import { brokenLinks, checkSite, externalResources, parseData, privateText } from './check.js';
import { createDb, createSite, fakeFont, writeTexts } from './fixture.js';

const site = createSite();
before(() => buildSite(site, '2026-01-02'));
after(() => rmSync(site.dir, { recursive: true, force: true }));

let copies = 0;
/** 在成品的副本上改一处，返回报出的错。 */
async function broken(change: (options: SiteOptions, edit: (name: string, change: (content: string) => string) => void) => void, release = false): Promise<string> {
  const root = path.join(site.dir, `copy${copies += 1}`);
  const options = { workdir: path.join(root, 'wd'), out: path.join(root, 'out'), db: path.join(root, 'public.sqlite'), font: path.join(root, 'font.ttf') };
  for (const key of ['workdir', 'out', 'db', 'font'] as const) cpSync(site[key], options[key], { recursive: true });
  change(options, (name, edit) => {
    const file = path.join(options.out, name);
    const content = readFileSync(file, 'utf8');
    const next = edit(content);
    assert.notEqual(next, content, `没有改到 ${name}`);
    writeFileSync(file, next);
  });
  return (await checkSite(options, release)).errors.join('\n');
}
const DATA = 'psalms/117/data.js';
const HTML = 'psalms/117/index.html';
const dataEdit = (change: (data: DiagramData) => void) => broken((_, edit) => edit(DATA, (content) => {
  const data = parseData(content);
  change(data);
  return `window.BS_DATA=${JSON.stringify(data)};\n`;
}));

test('没有改动时通过；--release 要求填许可、署名、联系方式', async () => {
  assert.equal(await broken(() => {}), '');
  assert.match(await broken(() => {}, true), /site\.license[\s\S]*site\.author[\s\S]*site\.contact/);
});

test('数据：禁用字段、未批准的译注、词典、缺词、没译完', async () => {
  const extra = (value: object) => value as never;
  assert.match(await dataEdit((data) => { data.clauses[0].compare = ['x']; }), /字段 compare/);
  assert.match(await dataEdit((data) => { data.words.o191170010011.morphNote = 'x'; }), /字段 morphNote/);
  assert.match(await dataEdit((data) => { data.verses[0].translation[0].row = 'x'; }), /字段 row/);
  assert.match(await dataEdit((data) => { data.words.o191170010011.sense = '1.2'; }), /义项编号/);
  assert.match(await dataEdit((data) => { data.clauses[0].review = { seedDiff: null, reasons: [] }; }), /待复核的理由/);
  assert.match(await dataEdit((data) => { data.clauses[0].records = [{ tag: 'x', text: 'y' }]; }), /分析与翻译记录/);
  assert.match(await dataEdit((data) => { data.words.o191170010011.renderingNote = 'HALOT 如此'; }), /译注点名词典、未经批准/);
  assert.match(await dataEdit((data) => { data.lexicon.H1 = extra([]); }), /带着词典/);
  assert.match(await dataEdit((data) => { delete data.words.o191170020021; }), /公开库里没有：19117002a 的 o191170020021/);
  assert.match(await dataEdit((data) => { data.verses[1].translation = []; }), /没有整章译完，缺第 2 节/);
  assert.match(await broken((_, edit) => edit(DATA, () => 'x')), /数据解析不了/);
});

test('小标题只能是大纲里的，审校状态、内容要与现在的工作目录一致', async () => {
  assert.match(await dataEdit((data) => { data.verses[0].paragraphs[0].title = '旧标题'; }), /小标题不是大纲.*旧标题/);
  assert.match(await broken((_, edit) => edit(HTML, (html) => html.replace('class="ptitle">万国当赞美', 'class="ptitle">旧标题'))), /页面小标题不是大纲.*旧标题/);
  assert.match(await broken((_, edit) => edit(HTML, (html) => html.replaceAll('AI 译稿，未经人工审校', '已人工审校（2026-01-01）'))), /审校状态与现在的内容不符/);
  assert.match(await broken((options) => writeTexts(options, '改过的译文！')), /重新运行 build/);
});

test('数据库、清单、文件：校勘本建的库、撤下的章、多出和缺少的文件', async () => {
  assert.match(await broken((options) => {
    rmSync(options.db);
    createDb(options.db, { criticalText: ['x'], paragraphs: 'y' });
  }), /带校勘本建的[\s\S]*带分段文件建的/);
  assert.match(await broken((options) => writeFileSync(path.join(options.workdir, 'publish.yaml'), 'chapters: {}\n')), /发布清单里没有这一章/);
  assert.match(await broken((options) => writeFileSync(path.join(options.out, 'note.md'), 'x')), /note\.md：不是生成的文件/);
  assert.match(await broken((options) => rmSync(path.join(options.out, HTML))), /现在不见了[\s\S]*没有生成/);
});

test('词典来源与许可、字体与许可', async () => {
  assert.match(await broken((_, edit) => edit('lexicon/ubs/LICENSE.txt', () => '')), /lexicon\/ubs：缺许可说明/);
  assert.match(await broken((_, edit) => edit('lexicon/ubs/h13.js', (content) => content.replace('UBS-zh', 'BDAG'))), /词典来源 BDAG/);
  assert.match(await broken((_, edit) => edit('lexicon/ubs/h13.js', () => 'x')), /不认得的词典文件/);
  assert.match(await broken((_, edit) => edit('about/index.html', (content) => content.replaceAll('United Bible Societies', ''))), /缺词典的署名/);
  assert.match(await broken((options) => writeFileSync(options.font, fakeFont({ 0: '版权', 13: '另一份许可' }))), /逐字节相同[\s\S]*许可全文不同/);
  assert.match(await broken((options) => rmSync(path.join(options.out, 'fonts/SBL_BLit.ttf'))), /缺字体文件/);
});

test('外部资源、失效链接、本机路径、私有名称', async () => {
  assert.match(await broken((_, edit) => edit(HTML, (html) => html.replace('</head>', '<script src="https://cdn.example/x.js"></script></head>'))), /从外部载入 https:\/\/cdn\.example/);
  assert.match(await broken((_, edit) => edit('index.html', (html) => html.replaceAll('href="psalms/117/"', 'href="genesis/"'))), /链接失效 genesis\//);
  assert.match(await broken((_, edit) => edit(HTML, (html) => `${html}<!-- secrettool -->`)), /字样「SecretTool」/);
  assert.match(await broken((options, edit) => edit(HTML, (html) => `${html}<!-- ${options.workdir} -->`)), /本机路径/);

  assert.deepEqual(externalResources('a.html', '<a href="https://x.org">x</a><img src="//y.org/a.png">'), ['//y.org/a.png']);
  assert.deepEqual(externalResources('a.css', '@import "https://f.org/a.css"; a{src:url(../fonts/a.ttf)}'), ['https://f.org/a.css']);
  assert.deepEqual(externalResources('assets/site.js', 'fetch("x")'), ['fetch(']);
  const files = new Map([['a/index.html', '<p id="v1">'], ['index.html', '']]);
  assert.deepEqual(brokenLinks('index.html', '<a href="a/?view=diagram#v1"></a><a href="a/#v2"></a><a href="/a/"></a>', files), ['a/#v2（没有这个锚点）', '/a/（应写相对路径）']);
  // 原文词的拉丁转写、词典释义里碰巧同字样的不算
  assert.deepEqual(privateText('acts/11/data.js', '{"translit":"achri"}', ['Achri'], []), []);
  assert.deepEqual(privateText('lexicon/ubs/g30.js', 'achri', ['Achri'], []), []);
  assert.equal(privateText('acts/11/data.js', '{"note":"achri"}', ['Achri'], []).length, 1);
});

test('规范网址指错、结构化数据坏了都拦下', async () => {
  assert.match(await broken((_, edit) => edit(HTML, (html) => html.replace('reader/psalms/117/">', 'reader/psalms/116/">'))), /规范网址不对/);
  assert.match(await broken((_, edit) => edit(HTML, (html) => html.replace('ld+json">{', 'ld+json">'))), /结构化数据解析不了/);
});
