import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { buildSite } from './build.js';
import { checkSite, parseData } from './check.js';
import type { CatalogBook } from './catalog.js';
import { chapterFile, createSite, writeTexts } from './fixture.js';
import { fill } from './html.js';
import { nextVersions } from './versions.js';
import { listReviews, markReviewed, reviewNotes, undoReviewed } from './review.js';

const site = createSite();
after(() => rmSync(site.dir, { recursive: true, force: true }));
const read = (name: string) => readFileSync(path.join(site.out, name), 'utf8');

test('生成整站：标题取大纲、敏感译注不出、没有脚本也有经文，工作目录不动；重复生成不改文件', async () => {
  const before = readdirSync(path.dirname(chapterFile(site, 'x')));
  const { written } = await buildSite(site, '2026-01-02');
  assert.ok(written.length > 10);
  assert.deepEqual(readdirSync(path.dirname(chapterFile(site, 'x'))), before);
  const html = read('psalms/117/index.html');
  assert.match(html, /id="v2"/);
  assert.match(html, /强盛是他的慈爱/);
  assert.match(html, /<div class="ptitle">万国当赞美<\/div>/);
  assert.match(html, /AI 译稿，未经人工审校/);
  const data = read('psalms/117/data.js');
  assert.match(data, /祈使式，复数/);
  assert.doesNotMatch(html + data, /BDAG|旧标题/);
  assert.equal(parseData(data).clauses[1].status, 'needs-review');
  assert.match(read('lexicon/ubs/h13.js'), /强盛/);
  assert.match(read('lexicon/stepbible/h19.js'), /to praise/);
  assert.match(read('psalms/index.html'), /万国颂赞/);
  assert.match(read('changelog/index.html'), /首次发布/);
  assert.match(read('index.html'), /http-equiv="refresh" content="0; url=psalms\/117\/"/);
  // 选章目录：公开的章是链接，没公开的不能点；前后没有公开的章时箭头不能点
  assert.match(read('psalms/index.html'), /<span class="rpp-ch todo"[^>]*>116<\/span><a class="rpp-ch half" href="117\/"/);
  assert.match(html, /<button type="button" id="refPrev"[^>]*disabled>/);
  assert.match(html, /id="refBook">诗篇<\/span><span id="refChapter">117</);
  const catalog = JSON.parse(/^window\.BS_BOOKS=(.*);\n$/s.exec(read('assets/books.js'))![1]) as CatalogBook[];
  assert.deepEqual(catalog, [{ slug: 'psalms', name: '诗篇', abbr: '诗', ot: true, chapters: 117, open: { 117: { state: 'half', label: 'AI 译稿，未经人工审校' } } }]);
  assert.deepEqual((await buildSite(site, '2026-01-02')).written, []);
  assert.deepEqual((await checkSite(site, false)).errors, []);
});

test('SEO：规范网址、分享信息、结构化数据、站点地图、llms.txt 与 README 都用公开网址', () => {
  const html = read('psalms/117/index.html');
  const url = 'https://example.com/reader/psalms/117/';
  assert.match(html, /<title>诗篇 117 希伯来文原文与中文对照 · 测试译读<\/title>/);
  assert.match(html, /<meta name="description" content="[^"]*万国当赞美。">/);
  assert.ok(html.includes(`<link rel="canonical" href="${url}">`) && html.includes(`<meta property="og:url" content="${url}">`));
  const graph = (JSON.parse(/ld\+json">(.*?)<\/script>/s.exec(html)![1]) as { '@graph': Array<Record<string, unknown>> })['@graph'];
  assert.equal(graph[0]['@type'], 'Chapter');
  assert.equal(graph[0].creativeWorkStatus, 'AI 译稿，未经人工审校');
  assert.ok(read('index.html').includes(`<link rel="canonical" href="${url}">`));
  assert.ok(read('sitemap.xml').includes(`<loc>${url}</loc><lastmod>2026-01-02</lastmod>`));
  assert.match(read('llms.txt'), /\[诗篇 117\]\(https:\/\/example\.com\/reader\/psalms\/117\/\)（未审校）：万国当赞美/);
  assert.match(read('README.md'), /在线阅读：<https:\/\/example\.com\/reader>/);
});

test('版本：提交过又改了内容才加一，反复生成不再加', async () => {
  const git = (...args: string[]) => execFileSync('git', ['-C', site.out, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { stdio: 'pipe' });
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 't');
  writeTexts(site, '你们要赞美耶和华！');
  await buildSite(site, '2026-01-03');
  await buildSite(site, '2026-01-04');
  const history = (JSON.parse(read('versions.json')) as Record<string, Array<{ version: number; at: string }>>)['psalms/117'];
  assert.deepEqual(history.map((item) => [item.version, item.at]), [[1, '2026-01-02'], [2, '2026-01-04']]);
  const same = new Map([['psalms/117', 'x']]);
  assert.deepEqual(nextVersions({ 'psalms/117': [{ version: 1, at: 'a', hash: 'x' }], 'psalms/1': [] }, same, 'b'), { 'psalms/117': [{ version: 1, at: 'a', hash: 'x' }] });
});

test('人工审核：标记、内容改动后降级、取消；译注按指纹批准', async () => {
  assert.match(await markReviewed(site.workdir, '诗 117', '2026-01-05'), /待复核.*117:2a/s);
  assert.match(await listReviews(site.workdir), /已人工审校（2026-01-05）/);
  await buildSite(site, '2026-01-05');
  assert.match(read('psalms/117/index.html'), /已人工审校（2026-01-05）/);
  writeTexts(site, '要赞美耶和华！');
  assert.match(await listReviews(site.workdir), /人工审校后有改动/);
  assert.ok((await checkSite(site, false)).errors.some((error) => /审校状态与现在的内容不符/.test(error)));
  await undoReviewed(site.workdir, '诗 117');
  assert.match(await listReviews(site.workdir), /未经人工审校/);
  await assert.rejects(markReviewed(site.workdir, '诗 1', '2026-01-05'), /发布清单里没有/);

  const listed = await reviewNotes(site.workdir, site.db, '诗 117', []);
  const hash = /^(\w{12})  ［词典］/m.exec(listed)![1];
  await assert.rejects(reviewNotes(site.workdir, site.db, '诗 117', ['000000000000']), /没有这条/);
  await reviewNotes(site.workdir, site.db, '诗 117', [hash]);
  await buildSite(site, '2026-01-06');
  assert.match(read('psalms/117/data.js'), /BDAG 解作/);
  assert.deepEqual((await checkSite(site, false)).errors, []);
});

test('输出目录：撤下的章删掉文件与空目录；别人的文件不碰，不是网站的目录不写', async () => {
  const manifest = JSON.parse(read('manifest.json')) as { files: string[] };
  mkdirSync(path.join(site.out, 'psalms/1'));
  writeFileSync(path.join(site.out, 'psalms/1/index.html'), '旧章');
  writeFileSync(path.join(site.out, 'CNAME'), 'example.org');
  writeFileSync(path.join(site.out, 'manifest.json'), JSON.stringify({ files: [...manifest.files, 'psalms/1/index.html', '../wd/publish.yaml'] }));
  const { removed } = await buildSite(site, '2026-01-06');
  assert.deepEqual(removed, ['psalms/1/index.html']);
  assert.ok(!existsSync(path.join(site.out, 'psalms/1')) && existsSync(path.join(site.out, 'CNAME')) && existsSync(path.join(site.workdir, 'publish.yaml')));
  await assert.rejects(buildSite({ ...site, out: site.workdir }, '2026-01-06'), /换一个空目录/);
});

test('模板：转义、原样填入、缺值报错', () => {
  assert.equal(fill('{{a}}{{{b}}}', { a: '<', b: '<i>' }), '&lt;<i>');
  assert.throws(() => fill('{{c}}', {}), /模板缺少 c/);
});
