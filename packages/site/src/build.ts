/** 生成整站：读工作目录与公开库，拼出全部文件，写进输出目录。 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { contentHash, chapterFromBcv, bcvOfTokenId, type PublishConfig, PublishFile } from '@bs/core';
import { DIAGRAM_ASSETS } from '@bs/diagram';
import { buildCatalog, catalogScript, chapterGrid, LEGEND } from './catalog.js';
import { fontLicense } from './font.js';
import { buildGrammar, GRAMMAR_HOME, type GrammarPage, grammarHashes, type GrammarSite } from './grammar.js';
import { buildGuide, GUIDE_HOME, guideFor, guideHashes, guideKey, guideLinks, type GuidePage, type GuideSite, guideTop } from './guide.js';
import { asset, esc, fill } from './html.js';
import { lexiconFiles } from './lexicon.js';
import { type SiteFiles, writeSite } from './output.js';
import { readingRows } from './reading.js';
import { grammarTop } from './grammar-top.js';
import { baseUrl, bookDescription, bookPageData, chapterData, chapterDescription, chapterTitle, grammarData, grammarDescription, grammarHomeData, guideData, guideDescription, llmsText, seoHead, sitemap } from './seo.js';
import { loadBooks, type SiteBook, type SiteChapter } from './source.js';
import { committedVersions, nextVersions, type Revision, VERSIONS, type Versions } from './versions.js';

/** grammar：语法稿的目录（docs/原文语法）；guide：结构图说明的目录（docs/结构图说明，要链到语法文章）。不给就不生成，也没有入口。 */
export type SiteOptions = { workdir: string; db: string; out: string; font: string; grammar?: string; guide?: string };
export const FONT = 'fonts/SBL_BLit.ttf';
export const FONT_LICENSE = 'fonts/SBL-BibLit-LICENSE.txt';

const client = (name: string) => readFile(new URL(`./client/${name}`, import.meta.url), 'utf8');
const short = (content: string) => createHash('sha256').update(content).digest('hex').slice(0, 8);
const key = (chapter: SiteChapter) => `${chapter.slug}/${chapter.chapter}`;
/** 顶栏里的审校状态：只写已审校、未审校（审校后又改过的算未审校），悬停看全文，点开看「关于」里的说明。 */
const badge = ({ review }: SiteChapter, root: string) => `<a class="state ${review.state}" href="${root}about/#review" data-review="${review.state}" title="${esc(review.label)}">${review.state === 'reviewed' ? '已审校' : '未审校'}</a>`;
/** 上一章、下一章的箭头，与 app 顶栏的相同。 */
const arrow = (d: string) => `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const PREVIOUS = arrow('M15 5l-7 7 7 7');
const NEXT = arrow('M9 5l7 7-7 7');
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

export type Articles = { grammar: GrammarSite | null; guide: GuideSite | null };

export async function siteFiles(books: SiteBook[], versions: Versions, config: PublishConfig, options: Pick<SiteOptions, 'db' | 'font'>, { grammar, guide }: Articles = { grammar: null, guide: null }): Promise<SiteFiles> {
  const files: SiteFiles = new Map();
  const { site } = config;
  const [siteJs, siteCss] = await Promise.all([client('site.js'), client('site.css')]);
  const diagramCss = DIAGRAM_ASSETS['diagram.css'];
  files.set('assets/site.js', siteJs).set('assets/site.css', siteCss).set('assets/diagram.css', diagramCss);
  const font = await readFile(options.font);
  files.set(FONT, font).set(FONT_LICENSE, fontLicense(font));
  for (const [name, content] of lexiconFiles(options.db)) files.set(name, content);

  const catalog = buildCatalog(books, options.db);
  const booksJs = catalogScript(catalog);
  files.set('assets/books.js', booksJs);

  const all = books.flatMap((book) => book.chapters);
  const first = all.find((chapter) => chapter.bookId === 1 && chapter.chapter === 1) ?? all[0];
  const layout = asset('layout.html');
  const page = (file: string, title: string, content: string, extra: { description: string; structured?: Record<string, unknown>[]; data?: string; book?: SiteBook; chapter?: SiteChapter; grammar?: GrammarPage | 'home'; guide?: GuidePage }) => {
    const depth = file.split('/').length - 1;
    const root = depth === 0 ? './' : '../'.repeat(depth);
    const style = (name: string, css: string) => `<link rel="stylesheet" href="${root}assets/${name}?v=${short(css)}">`;
    // 上一章、下一章限本卷内，跳过没公开的（与 app 一致）；没有时是不能点的按钮
    const near = (step: -1 | 1, id: string, label: string, icon: string) => {
      const list = extra.book?.chapters ?? [];
      const other = extra.chapter && (step < 0 ? list.filter((item) => item.chapter < extra.chapter!.chapter).at(-1) : list.find((item) => item.chapter > extra.chapter!.chapter));
      return other ? `<a id="${id}" href="../${other.chapter}/" aria-label="${label}" title="${label} · ${esc(other.bookName)} ${other.chapter}">${icon}</a>`
        : `<button type="button" id="${id}" aria-label="${label}" disabled>${icon}</button>`;
    };
    const frame = { root, start: `${root}${key(first)}/`, site: site.title };
    const icons = { previousIcon: PREVIOUS, nextIcon: NEXT };
    // 从结构图进去，落在同一类经文的那一篇
    const guideHref = guide && extra.chapter ? `${root}${guideKey(guideFor(extra.chapter.data))}/` : '';
    const top = guide && extra.guide ? guideTop(guide, extra.guide, { ...frame, ...icons })
      : grammar && extra.grammar ? grammarTop(grammar.grammar, extra.grammar, { ...frame, home: GRAMMAR_HOME, ...icons }) : fill(asset('top-reading.html'), {
      ...frame, previous: near(-1, 'refPrev', '上一章', PREVIOUS), next: near(1, 'refNext', '下一章', NEXT),
      badge: extra.chapter ? badge(extra.chapter, root) : '',
      // 从经文进去，落在同一种语言的目录上
      grammar: grammar ? `<a class="grammar-link" href="${root}${GRAMMAR_HOME}${extra.chapter ? `#${extra.chapter.data.isOT ? 'hebrew' : 'greek'}` : ''}" title="原文语法怎样影响经文理解">语法</a>` : '',
      guide: guideHref ? `<a class="guide-link" href="${guideHref}" title="图上的框、线、颜色、标签说明原文的什么">怎样读图</a>` : '',
      guideNote: guideHref ? `<a class="set-note" href="${guideHref}">怎样读结构图</a>` : '',
      refBook: extra.book?.bookName ?? '选择书卷', chapter: extra.chapter?.chapter ?? '', refHref: extra.chapter ? '../' : `${root}${(extra.book ?? first).slug}/`,
    });
    files.set(file, fill(layout, {
      top, bookSlug: extra.book?.slug ?? '', chapter: extra.chapter?.chapter ?? '',
      title, root, description: extra.description,
      seo: seoHead(site, { file, title, description: extra.description, data: extra.structured, type: extra.chapter || extra.guide || (extra.grammar && extra.grammar !== 'home') ? 'article' : 'website' }), license: license(site), content,
      bodyClass: extra.chapter ? 'mode-read read-rows' : 'plain',
      styles: `${extra.data || extra.grammar ? `${style('diagram.css', diagramCss)}\n` : ''}${style('site.css', siteCss)}`,
      scripts: `${extra.data ? `<script src="data.js?v=${extra.data}" defer></script>\n` : ''}<script src="${root}assets/books.js?v=${short(booksJs)}" defer></script>\n<script src="${root}assets/site.js?v=${short(siteJs)}" defer></script>`,
    }));
  };
  const latest = (chapter: SiteChapter): Revision => versions[key(chapter)].at(-1)!;

  for (const book of books) for (const chapter of book.chapters) {
    const version = latest(chapter);
    const file = `${key(chapter)}/index.html`;
    const content = fill(asset('chapter.html'), {
      book: chapter.bookName, chapter: chapter.chapter, slug: chapter.slug, version: version.version, testament: chapter.data.isOT ? ' ot' : '',
      rows: readingRows(chapter.data),
    });
    page(file, `${chapterTitle(chapter)} · ${site.title}`, content, {
      data: chapter.hash.slice(0, 8), book, chapter, description: chapterDescription(chapter), structured: chapterData(site, book, chapter, versions[key(chapter)]),
    });
    files.set(`${key(chapter)}/data.js`, `window.BS_DATA=${JSON.stringify(chapter.data)};\n`);
  }

  if (grammar) {
    const { chapters } = grammar.grammar;
    page(`${GRAMMAR_HOME}index.html`, `圣经原文语法 · ${site.title}`, grammar.home, { grammar: 'home', description: '圣经希伯来文、希腊文的语法怎样影响经文理解：分条说明，附结论表、经文例句与直译。', structured: grammarHomeData(site, chapters) });
    for (const item of grammar.pages) {
      const { chapter } = item;
      const data = `window.BS_WORDS=${JSON.stringify(item.words)};\n`;
      files.set(`${item.key}/data.js`, data);
      page(`${item.key}/index.html`, `${chapter.code} ${chapter.title} · ${chapter.language.name}语法 · ${site.title}`, item.content, {
        grammar: item, data: short(data), description: grammarDescription(chapter), structured: grammarData(site, item, versions[item.key]),
      });
    }
  }

  for (const item of guide?.pages ?? []) {
    const data = `window.BS_EXAMPLES=${JSON.stringify(item.examples)};\n`;
    files.set(`${item.key}/data.js`, data);
    page(`${item.key}/index.html`, `${item.guide.title} · ${site.title}`, item.content, {
      guide: item, data: short(data), description: guideDescription(item), structured: guideData(site, item, versions[item.key]),
    });
  }

  const entry = (book: SiteBook) => catalog.find((item) => item.slug === book.slug)!;
  for (const book of books) {
    page(`${book.slug}/index.html`, `${book.bookName}原文与中文对照 · ${site.title}`, fill(asset('book.html'), { book: book.bookName, chapters: chapterGrid(entry(book), ''), legend: LEGEND, units: unitsHtml(book), others: othersHtml(books, book) }), { book, description: bookDescription(book), structured: bookPageData(site, book) });
  }
  // 不设首页：根地址直接转到创世记 1（没公开时是清单里的第一章）
  const about = '圣经希伯来文、希腊文原文与中文译文逐节对照，附句子结构图';
  files.set('index.html', fill(asset('home.html'), {
    site: site.title, description: about, seo: seoHead(site, { file: `${key(first)}/`, title: site.title, description: about }), start: `${key(first)}/`, label: `${first.bookName} ${first.chapter}` }));
  page('about/index.html', `关于 · ${site.title}`, fill(asset('about.html'), { guide: guide ? `看图的方法见<a href="../${GUIDE_HOME}">怎样读结构图</a>。` : '', ownLicense: `${license(site)}。`, contact: contact(site.contact) }), { description: `${site.title}的译文来历、审校状态、数据来源与许可。` });
  const logged = [...all.map((chapter) => ({ key: key(chapter), name: `${chapter.bookName} ${chapter.chapter}` })),
    ...(grammar?.pages ?? []).map(({ key: page, chapter }) => ({ key: page, name: `语法 ${chapter.code} ${chapter.title}` })),
    ...(guide?.pages ?? []).map((item) => ({ key: item.key, name: item.guide.title }))];
  const log = logged.flatMap((item) => versions[item.key].map((revision) => ({ ...item, revision }))).sort((a, b) => b.revision.at.localeCompare(a.revision.at));
  page('changelog/index.html', `更新记录 · ${site.title}`, fill(asset('changelog.html'), {
    rows: log.map(({ key: page, name, revision }) => `      <tr><td>${revision.at}</td><td><a href="../${page}/">${esc(name)}</a></td><td>第 ${revision.version} 版</td><td>${revision.version === 1 ? '首次发布' : '内容更新'}</td></tr>`).join('\n'),
  }), { description: `${site.title}各章的发布与更新日期。` });
  files.set(VERSIONS, `${JSON.stringify(versions, null, 1)}\n`);
  files.set('README.md', fill(asset('README.md'), { site: site.title, license: site.license || '许可待定', visit: site.url ? `在线阅读：<${site.url}>\n\n` : '' }, String));
  files.set('llms.txt', llmsText(site, books, grammar?.grammar.chapters ?? [], guide?.pages ?? []));
  const dated = (pages: Array<{ key: string }>) => pages.map((item) => ({ file: `${item.key}/`, at: versions[item.key].at(-1)!.at }));
  if (baseUrl(site)) files.set('sitemap.xml', sitemap(site, books, latest, dated(grammar?.pages ?? []), dated(guide?.pages ?? [])));
  files.set('.nojekyll', '');
  return files;
}

/** 其他已公开的书卷；没有脚本、用不了选章弹出层时从这里换书卷。 */
function othersHtml(books: SiteBook[], current: SiteBook): string {
  const others = books.filter((book) => book !== current);
  return others.length > 0 ? `<h2>其他书卷</h2>\n  <p>${others.map((book) => link(`../${book.slug}/`, book.bookName)).join('、')}</p>` : '';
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

export function loadArticles(options: Pick<SiteOptions, 'grammar' | 'guide' | 'db'>, books: SiteBook[]): Articles {
  const grammar = options.grammar ? buildGrammar(options.grammar, options.db, new Set(books.flatMap((book) => book.chapters.map(key))), options.guide ? guideLinks() : undefined) : null;
  if (options.guide && !grammar) throw new Error('结构图说明要链到语法文章，得同时给语法稿的目录（--grammar）');
  return { grammar, guide: options.guide && grammar ? buildGuide(options.guide, books, grammar.grammar) : null };
}
export const articleHashes = ({ grammar, guide }: Articles): Map<string, string> => new Map([...grammarHashes(grammar), ...guideHashes(guide)]);

export async function buildSite(options: SiteOptions, today: string): Promise<{ books: SiteBook[]; written: string[]; removed: string[] }> {
  const config = await new PublishFile(options.workdir).read();
  if (config.chapters.length === 0) throw new Error('发布清单里还没有章：在工作目录的 publish.yaml 的 chapters 下加一行，如「创 1: {}」');
  const books = await loadBooks(options.workdir, options.db, config);
  const articles = loadArticles(options, books);
  const versions = nextVersions(committedVersions(options.out), new Map([...chapterHashes(books), ...articleHashes(articles)]), today);
  return { books, ...await writeSite(options.out, await siteFiles(books, versions, config, options, articles)) };
}
