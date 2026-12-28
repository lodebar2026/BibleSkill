/** 给搜索引擎与 AI 搜索看的内容：各页的规范网址、分享信息、结构化数据（JSON-LD），站点地图与 llms.txt。 */
import type { PublishConfig } from '@bs/core';
import type { GrammarPage } from './grammar.js';
import { chapterKey, type GrammarChapter } from './grammar-source.js';
import type { GuidePage } from './guide.js';
import { asset, esc, fill } from './html.js';
import type { SiteBook, SiteChapter } from './source.js';
import type { Revision } from './versions.js';

type Site = PublishConfig['site'];
type Json = Record<string, unknown>;

/** 公开网址，末尾带斜杠；清单里没填时为空。 */
export const baseUrl = (site: Site): string => (site.url ? site.url.replace(/\/*$/, '/') : '');
/** 页面文件对应的网址：index.html 省去。 */
export const pageUrl = (site: Site, file: string): string => `${baseUrl(site)}${file.replace(/(^|\/)index\.html$/, '$1')}`;

const titlesOf = (chapter: SiteChapter): string[] => [...new Set(chapter.data.verses.flatMap((verse) => verse.paragraphs.flatMap((item) => (item.title ? [item.title] : []))))];
const language = (chapter: SiteChapter) => (chapter.data.isOT ? '希伯来文' : '希腊文');
/** 标题接在说明后面，整条不超过 limit 字，放不下的不列。 */
function withTitles(lead: string, titles: string[], limit = 150): string {
  const kept: string[] = [];
  for (const title of titles) {
    if (`${lead}${[...kept, title].join('；')}。`.length > limit) break;
    kept.push(title);
  }
  return kept.length > 0 ? `${lead}${kept.join('；')}。` : lead;
}

export const chapterTitle = (chapter: SiteChapter): string => `${chapter.bookName} ${chapter.chapter} ${language(chapter)}原文与中文对照`;
export const chapterDescription = (chapter: SiteChapter): string => withTitles(`${chapter.bookName}第 ${chapter.chapter} 章${language(chapter)}原文与中文译文逐节对照，附句子结构图。`, titlesOf(chapter));
export const bookDescription = (book: SiteBook): string => withTitles(`${book.bookName}原文与中文译文对照，已公开 ${book.chapters.length} 章。`, book.units.map((unit) => unit.title));

const organization = (site: Site): Json => ({ '@type': 'Organization', name: site.author || site.title, url: baseUrl(site) });
const website = (site: Site): Json => ({ '@type': 'WebSite', name: site.title, url: baseUrl(site), inLanguage: 'zh-CN' });
const crumbs = (items: Array<[name: string, url: string]>): Json => ({
  '@type': 'BreadcrumbList', itemListElement: items.map(([name, item], index) => ({ '@type': 'ListItem', position: index + 1, name, item })),
});
const bookData = (site: Site, book: SiteBook): Json => ({ '@type': 'Book', name: book.bookName, url: pageUrl(site, `${book.slug}/`), inLanguage: 'zh-CN' });

export function chapterData(site: Site, book: SiteBook, chapter: SiteChapter, history: Revision[]): Json[] {
  const url = pageUrl(site, `${book.slug}/${chapter.chapter}/`);
  return [{
    '@type': 'Chapter', '@id': url, url, name: `${book.bookName} ${chapter.chapter}`, headline: chapterTitle(chapter), description: chapterDescription(chapter),
    position: chapter.chapter, inLanguage: ['zh-CN', chapter.data.isOT ? 'hbo' : 'grc'], about: titlesOf(chapter), isPartOf: [bookData(site, book), website(site)],
    datePublished: history[0].at, dateModified: history.at(-1)!.at, creativeWorkStatus: chapter.review.label, isAccessibleForFree: true,
    author: organization(site), publisher: organization(site), ...(site.licenseUrl ? { license: site.licenseUrl } : {}),
  }, crumbs([[book.bookName, pageUrl(site, `${book.slug}/`)], [`第 ${chapter.chapter} 章`, url]])];
}
export const bookPageData = (site: Site, book: SiteBook): Json[] => [{ ...bookData(site, book), description: bookDescription(book), author: organization(site), isPartOf: website(site) }];
/** 标题里的 Markdown 标记去掉，只留文字。 */
const titlesIn = (chapter: GrammarChapter) => chapter.items.map((item) => item.title.replace(/\*/g, ''));
export const grammarDescription = (chapter: GrammarChapter): string => withTitles(`圣经${chapter.language.name}语法：${chapter.title}。附结论表、经文例句与直译。`, titlesIn(chapter));
export function grammarData(site: Site, page: GrammarPage, history: Revision[]): Json[] {
  const { chapter } = page;
  const url = pageUrl(site, `${page.key}/`);
  return [{
    '@type': 'Article', '@id': url, url, headline: `圣经${chapter.language.name}语法：${chapter.title}`, description: grammarDescription(chapter), about: titlesIn(chapter),
    inLanguage: ['zh-CN', chapter.language.isOT ? 'hbo' : 'grc'], isPartOf: website(site), datePublished: history[0].at, dateModified: history.at(-1)!.at,
    creativeWorkStatus: chapter.reviewed ? '已人工审校' : 'AI 撰写，未经人工审校', isAccessibleForFree: true, author: organization(site), publisher: organization(site),
    ...(site.licenseUrl ? { license: site.licenseUrl } : {}),
  }, crumbs([['原文语法', pageUrl(site, 'articles/grammar/')], [`${chapter.code} ${chapter.title}`, url]])];
}
export const grammarHomeData = (site: Site, chapters: GrammarChapter[]): Json[] => [{
  '@type': 'CollectionPage', name: '圣经原文语法', url: pageUrl(site, 'articles/grammar/'), inLanguage: 'zh-CN', isPartOf: website(site), author: organization(site),
  hasPart: chapters.map((chapter) => ({ '@type': 'Article', headline: chapter.title, url: pageUrl(site, `${chapterKey(chapter)}/`) })),
}];
export const guideDescription = ({ guide }: GuidePage): string => withTitles(`${guide.title}：图上的框、线、颜色与标签说明原文的什么，配可操作的示例图。`, guide.sections);
export function guideData(site: Site, page: GuidePage, history: Revision[]): Json[] {
  const url = pageUrl(site, `${page.key}/`);
  const home = pageUrl(site, 'articles/diagram/');
  return [{
    '@type': 'Article', '@id': url, url, headline: page.guide.title, description: guideDescription(page), about: page.guide.sections,
    inLanguage: ['zh-CN', page.isOT ? 'hbo' : 'grc'], isPartOf: website(site), datePublished: history[0].at, dateModified: history.at(-1)!.at,
    creativeWorkStatus: page.guide.reviewed ? '已人工审校' : 'AI 撰写，未经人工审校', isAccessibleForFree: true, author: organization(site), publisher: organization(site),
    ...(site.licenseUrl ? { license: site.licenseUrl } : {}),
  }, crumbs(page.guide.slug === '' ? [[page.guide.title, url]] : [['怎样读结构图', home], [page.guide.title, url]])];
}
export const siteData = (site: Site): Json[] => [{ ...website(site), publisher: organization(site) }];

/** 页首的一组标记；没填公开网址就不写（规范网址、分享链接都要完整网址）。 */
export function seoHead(site: Site, page: { file: string; title: string; description: string; data?: Json[]; type?: 'article' | 'website' }): string {
  if (!site.url) return '';
  return fill(asset('seo.html'), {
    canonical: pageUrl(site, page.file), type: page.type ?? 'website', site: site.title, title: page.title, description: page.description,
    // 写在 <script> 里：< 换成转义，标题里有什么都不会提前结束脚本
    structured: JSON.stringify({ '@context': 'https://schema.org', '@graph': page.data ?? siteData(site) }).replace(/</g, '\\u003c'),
  }).trimEnd();
}

/** 站点地图：章页带最近一次内容更新的日期。 */
export function sitemap(site: Site, books: SiteBook[], latest: (chapter: SiteChapter) => Revision, grammar: Array<{ file: string; at: string }> = [], guide: Array<{ file: string; at: string }> = []): string {
  const entry = (file: string, at?: string) => `  <url><loc>${esc(pageUrl(site, file))}</loc>${at ? `<lastmod>${at}</lastmod>` : ''}</url>`;
  const pages = books.flatMap((book) => [entry(`${book.slug}/`), ...book.chapters.map((chapter) => entry(`${book.slug}/${chapter.chapter}/`, latest(chapter).at))]);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${[...pages, ...(grammar.length > 0 ? [entry('articles/grammar/'), ...grammar.map((item) => entry(item.file, item.at))] : []), ...guide.map((item) => entry(item.file, item.at)), entry('about/'), entry('changelog/')].join('\n')}\n</urlset>\n`;
}

/** llms.txt：给 AI 看的目录，写明来历、许可、怎样引用，各章带小标题与审校状态。 */
export function llmsText(site: Site, books: SiteBook[], grammar: GrammarChapter[] = [], guide: GuidePage[] = []): string {
  const base = baseUrl(site);
  const line = (book: SiteBook, chapter: SiteChapter) => `- [${book.bookName} ${chapter.chapter}](${base}${book.slug}/${chapter.chapter}/)（${chapter.review.state === 'reviewed' ? '已审校' : '未审校'}）：${titlesOf(chapter).join('；') || '无小标题'}`;
  const [first] = books;
  return fill(asset('llms.txt'), {
    site: site.title, license: site.license || '许可待定', author: site.author || site.title, base, example: `${base}${first.slug}/${first.chapters[0].chapter}/`,
    guide: guide.length === 0 ? '' : `\n## 怎样读结构图\n\n${guide.map((page) => `- [${page.guide.title}](${base}${page.key}/)（${page.guide.reviewed ? '已审校' : '未审校'}）：${page.guide.sections.join('；')}`).join('\n')}\n`,
    grammar: grammar.length === 0 ? '' : `\n## 原文语法\n\n语法怎样影响经文理解，分条说明；每条的编号就是锚点，如 H4.1 在 \`${base}articles/grammar/hebrew/h4/#h4-1\`。\n\n${grammar.map((chapter) =>
      `- [${chapter.code} ${chapter.title}](${base}${chapterKey(chapter)}/)（${chapter.language.name}，${chapter.reviewed ? '已审校' : '未审校'}）：${titlesIn(chapter).join('；')}`).join('\n')}\n`,
    books: books.map((book) => `\n## ${book.bookName}\n\n${book.chapters.map((chapter) => line(book, chapter)).join('\n')}`).join('\n'),
  }, String);
}
