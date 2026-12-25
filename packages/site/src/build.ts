/** 生成整站：读工作目录与公开库，拼出全部文件，写进输出目录。 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { contentHash, chapterFromBcv, bcvOfTokenId, type PublishConfig, PublishFile } from '@bs/core';
import { DIAGRAM_ASSETS } from '@bs/diagram';
import { fontLicense } from './font.js';
import { asset, esc, fill } from './html.js';
import { lexiconFiles } from './lexicon.js';
import { type SiteFiles, writeSite } from './output.js';
import { readingRows } from './reading.js';
import { loadBooks, type SiteBook, type SiteChapter } from './source.js';
import { committedVersions, nextVersions, type Revision, VERSIONS, type Versions } from './versions.js';

export type SiteOptions = { workdir: string; db: string; out: string; font: string };
export const FONT = 'fonts/SBL_BLit.ttf';
export const FONT_LICENSE = 'fonts/SBL-BibLit-LICENSE.txt';

const client = (name: string) => readFile(new URL(`./client/${name}`, import.meta.url), 'utf8');
const short = (content: string) => createHash('sha256').update(content).digest('hex').slice(0, 8);
const key = (chapter: SiteChapter) => `${chapter.slug}/${chapter.chapter}`;
const link = (url: string, text: string) => `<a href="${esc(url)}">${esc(text)}</a>`;

/** 许可一句：填了链接就带链接；没定时照实写。 */
function license(site: PublishConfig['site']): string {
  if (!site.license) return '译文许可待定，目前保留权利';
  return `译文与结构分析${site.author ? ` © ${esc(site.author)}` : ''}，${site.licenseUrl ? link(site.licenseUrl, site.license) : esc(site.license)}`;
}
function contact(value: string): string {
  if (!value) return '联系方式待定。';
  const href = /^https:\/\//.test(value) ? value : /^[^\s@]+@[^\s@]+$/.test(value) ? `mailto:${value}` : null;
  return `发现错误，或认为有内容涉及你的版权，请联系：${href ? link(href, value) : esc(value)}`;
}

export async function siteFiles(books: SiteBook[], versions: Versions, config: PublishConfig, options: Pick<SiteOptions, 'db' | 'font'>): Promise<SiteFiles> {
  const files: SiteFiles = new Map();
  const { site } = config;
  const [siteJs, siteCss] = await Promise.all([client('site.js'), client('site.css')]);
  const diagramCss = DIAGRAM_ASSETS['diagram.css'];
  files.set('assets/site.js', siteJs).set('assets/site.css', siteCss).set('assets/diagram.css', diagramCss);
  const font = await readFile(options.font);
  files.set(FONT, font).set(FONT_LICENSE, fontLicense(font));
  for (const [name, content] of lexiconFiles(options.db)) files.set(name, content);

  const layout = asset('layout.html');
  const page = (file: string, title: string, content: string, extra: { description?: string; chapter?: string } = {}) => {
    const depth = file.split('/').length - 1;
    const root = depth === 0 ? './' : '../'.repeat(depth);
    const style = (name: string, css: string) => `<link rel="stylesheet" href="${root}assets/${name}?v=${short(css)}">`;
    files.set(file, fill(layout, {
      title, root, site: site.title, description: extra.description ?? site.title, license: license(site), content,
      bodyClass: extra.chapter ? 'mode-read read-rows' : 'plain',
      styles: `${extra.chapter ? `${style('diagram.css', diagramCss)}\n` : ''}${style('site.css', siteCss)}`,
      scripts: `${extra.chapter ? `<script src="data.js?v=${extra.chapter}" defer></script>\n` : ''}<script src="${root}assets/site.js?v=${short(siteJs)}" defer></script>`,
    }));
  };
  const latest = (chapter: SiteChapter): Revision => versions[key(chapter)].at(-1)!;
  const badge = (chapter: SiteChapter) => `<span class="state ${chapter.review.state}">${esc(chapter.review.label)}</span>`;

  const all = books.flatMap((book) => book.chapters);
  all.forEach((chapter, index) => {
    const at = (other: SiteChapter | undefined, prefix: string, suffix: string) => (other ? `<a href="../../${key(other)}/">${prefix}${esc(other.bookName)} ${other.chapter}${suffix}</a>` : '<span></span>');
    const version = latest(chapter);
    const file = `${key(chapter)}/index.html`;
    const content = fill(asset('chapter.html'), {
      book: chapter.bookName, chapter: chapter.chapter, slug: chapter.slug, state: chapter.review.state, stateLabel: chapter.review.label, version: version.version, date: version.at,
      pending: chapter.pending.length > 0 ? ` · ${chapter.pending.length} 个子句待复核` : '', testament: chapter.data.isOT ? ' ot' : '',
      rows: readingRows(chapter.data), previous: at(all[index - 1], '← ', ''), next: at(all[index + 1], '', ' →'),
    });
    page(file, `${chapter.bookName} ${chapter.chapter} · ${site.title}`, content, { chapter: chapter.hash.slice(0, 8), description: `${chapter.bookName}第 ${chapter.chapter} 章：原文与中文对照、句子结构图` });
    files.set(`${key(chapter)}/data.js`, `window.BS_DATA=${JSON.stringify(chapter.data)};\n`);
  });

  for (const book of books) {
    const chapters = book.chapters.map((chapter) => `    <li><a href="${chapter.chapter}/">第 ${chapter.chapter} 章</a>${badge(chapter)}<span class="muted">第 ${latest(chapter).version} 版 · ${latest(chapter).at}</span></li>`).join('\n');
    page(`${book.slug}/index.html`, `${book.bookName} · ${site.title}`, fill(asset('book.html'), { book: book.bookName, chapters, units: unitsHtml(book) }));
  }
  const bookList = books.map((book) => `<h2>${link(`${book.slug}/`, book.bookName)}</h2>\n  <ul class="chapters">\n${book.chapters.map((chapter) => `    <li><a href="${key(chapter)}/">第 ${chapter.chapter} 章</a>${badge(chapter)}</li>`).join('\n')}\n  </ul>`).join('\n  ');
  page('index.html', site.title, fill(asset('home.html'), { site: site.title, books: bookList }));
  page('about/index.html', `关于 · ${site.title}`, fill(asset('about.html'), { ownLicense: `${license(site)}。`, contact: contact(site.contact) }));
  const log = all.flatMap((chapter) => versions[key(chapter)].map((revision) => ({ chapter, revision }))).sort((a, b) => b.revision.at.localeCompare(a.revision.at));
  page('changelog/index.html', `更新记录 · ${site.title}`, fill(asset('changelog.html'), {
    rows: log.map(({ chapter, revision }) => `      <tr><td>${revision.at}</td><td><a href="../${key(chapter)}/">${esc(chapter.bookName)} ${chapter.chapter}</a></td><td>第 ${revision.version} 版</td><td>${revision.version === 1 ? '首次发布' : '内容更新'}</td></tr>`).join('\n'),
  }));
  files.set(VERSIONS, `${JSON.stringify(versions, null, 1)}\n`);
  files.set('README.md', fill(asset('README.md'), { site: site.title, license: site.license || '许可待定' }, String));
  files.set('.nojekyll', '');
  return files;
}

/** 大单元作目录：只列与已公开的章有交集的，链接到其中第一章。 */
function unitsHtml(book: SiteBook): string {
  const chapterOf = (start: string) => chapterFromBcv(bcvOfTokenId(start));
  const items = book.units.flatMap((unit, index) => {
    const from = chapterOf(unit.start);
    const next = book.units[index + 1];
    // 下一单元从章首起，这一单元就到前一章为止
    const to = !next ? Infinity : bcvOfTokenId(next.start) % 1000 <= 1 ? chapterOf(next.start) - 1 : chapterOf(next.start);
    const chapter = book.chapters.find((item) => item.chapter >= from && item.chapter <= to);
    if (!chapter) return [];
    const verse = chapter.chapter === from ? bcvOfTokenId(unit.start) % 1000 : 0;
    return [`<div class="unit"><strong><a href="${chapter.chapter}/${verse > 1 ? `#v${verse}` : ''}">${esc(unit.title)}</a></strong><span class="muted">${esc(unit.summary)}</span></div>`];
  });
  return items.length > 0 ? `<h2>单元</h2>\n  ${items.join('\n  ')}` : '';
}

/** 一章的版本依据：公开的数据；审校状态变了不算新版本。 */
export const chapterHashes = (books: SiteBook[]): Map<string, string> => new Map(books.flatMap((book) => book.chapters.map((chapter) => [key(chapter), contentHash(chapter.data)] as const)));

export async function buildSite(options: SiteOptions, today: string): Promise<{ books: SiteBook[]; written: string[]; removed: string[] }> {
  const config = await new PublishFile(options.workdir).read();
  if (config.chapters.length === 0) throw new Error('发布清单里还没有章：在工作目录的 publish.yaml 的 chapters 下加一行，如「创 1: {}」');
  const books = await loadBooks(options.workdir, options.db, config);
  const versions = nextVersions(committedVersions(options.out), chapterHashes(books), today);
  return { books, ...await writeSite(options.out, await siteFiles(books, versions, config, options)) };
}
