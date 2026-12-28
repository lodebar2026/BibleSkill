/**
 * 发布前逐项检查成品（对照方案第四节）：errors 有一条就不能发布，notices 是要人看一眼的。
 * 检查读的是输出目录里实际要推送的文件，并与工作目录、公开库重新核对，不信任生成时的内存数据。
 */
import { existsSync, readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { type DiagramData, noteHash, type PublishConfig, PublishFile, sensitiveNote, untranslatedVerses } from '@bs/core';
import { articleHashes, chapterHashes, FONT, FONT_LICENSE, loadArticles, type SiteOptions } from './build.js';
import { fontLicense } from './font.js';
import { GRAMMAR_HOME } from './grammar.js';
import { GUIDE_HOME } from './guide.js';
import { LEXICON_SOURCES } from './lexicon.js';
import { MANIFEST, readManifest } from './output.js';
import { pageUrl } from './seo.js';
import { databaseProblems, loadBooks, type SiteBook, type SiteChapter } from './source.js';
import { VERSIONS, type Versions } from './versions.js';

export type Report = { errors: string[]; notices: string[] };
/** 仓库里除了生成的文件，还可以有这些。 */
const EXTRA = new Set(['CNAME', '.gitignore', 'LICENSE']);

export function listFiles(dir: string, prefix = ''): string[] {
  return readdirSync(path.join(dir, prefix), { withFileTypes: true }).flatMap((entry) => {
    const name = `${prefix}${entry.name}`;
    if (name === '.git' || entry.name === '.DS_Store') return [];
    return entry.isDirectory() ? listFiles(dir, `${name}/`) : [name];
  });
}

export function parseData(source: string): DiagramData {
  const match = /^window\.BS_DATA=(.*);\n$/s.exec(source);
  if (!match) throw new Error('数据文件格式不对');
  return JSON.parse(match[1]) as DiagramData;
}

/** 结构图数据里不该有的东西：禁用字段、没批准的译注、指不到的词。 */
export function checkData(data: DiagramData, approved: ReadonlySet<string>): string[] {
  const errors = new Set<string>();
  const banned = new Set(['compare', 'morphNote', 'row']);
  const walk = (value: unknown, field: string): void => {
    if (typeof value === 'string') {
      const reason = /(note|brief)$/i.test(field) ? sensitiveNote(value) : null;
      if (reason && !approved.has(noteHash(value))) errors.add(`译注点名${reason}、未经批准：${value.slice(0, 40)}`);
      return;
    }
    if (value === null || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      value.forEach((item) => walk(item, field));
      return;
    }
    for (const [key, item] of Object.entries(value)) {
      if (banned.has(key)) errors.add(`有不公开的字段 ${key}`);
      if (key === 'sense' && item !== null) errors.add('有义项编号（sense）');
      if (key === 'review' && item !== null) errors.add('有待复核的理由（review）');
      if (key === 'records' && (item as unknown[]).length > 0) errors.add('有分析与翻译记录（records）');
      walk(item, key);
    }
  };
  // 词典该另外成文件；words、lexicon 的键是 id，不当字段名查
  if (Object.keys(data.lexicon).length > 0) errors.add('章数据里带着词典，应另外成文件');
  Object.values(data.words).forEach((word) => walk(word, ''));
  const { words: _words, lexicon: _lexicon, ...rest } = data;
  walk(rest, '');
  const missing = new Set<string>();
  for (const clause of data.clauses) {
    for (const id of [clause.fromWordId, ...clause.chips.flatMap((chip) => chip.wordIds), ...(clause.targetWordIds ?? [])]) if (id && !data.words[id]) missing.add(`${clause.id} 的 ${id}`);
  }
  if (missing.size > 0) errors.add(`子句分析用到的词在公开库里没有：${[...missing].join('、')}`);
  const left = untranslatedVerses(data);
  if (left.length > 0) errors.add(`没有整章译完，缺第 ${left.join('、')} 节`);
  return [...errors];
}

/** 从外部地址载入的字体、脚本、样式、图片、框架；普通链接（<a>）不算。 */
export function externalResources(name: string, content: string): string[] {
  const found: string[] = [];
  const outside = /^(https?:)?\/\//i;
  if (name.endsWith('.html')) {
    for (const [tag] of content.matchAll(/<(?!a\b)[a-z][^>]*>/gi)) {
      if (/^<link rel="canonical"/.test(tag)) continue;  // 只是声明网址，不载入
      for (const [, url] of tag.matchAll(/\s(?:src|href|srcset|action|data|poster)\s*=\s*["']?([^"'\s>]+)/gi)) if (outside.test(url)) found.push(url);
    }
  }
  if (/\.(css|html)$/.test(name)) {
    for (const [, url] of content.matchAll(/(?:url\(\s*|@import\s+)["']?([^"')\s]+)/gi)) if (outside.test(url)) found.push(url);
  }
  // 脚本：不许有取网络数据的调用（词典分片用相对路径的 <script>）
  if (/^assets\/.*\.js$/.test(name)) {
    for (const [call] of content.matchAll(/\b(fetch\(|XMLHttpRequest|WebSocket|sendBeacon|importScripts|EventSource)/g)) found.push(call);
  }
  return found;
}

const decode = (value: string) => value.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');

/** 站内链接：相对路径，指到的文件、锚点都在。 */
export function brokenLinks(name: string, html: string, files: Map<string, string>): string[] {
  const bad: string[] = [];
  for (const [, raw] of html.matchAll(/\s(?:href|src)\s*=\s*"([^"]*)"/g)) {
    const url = decode(raw);
    if (/^(https?:|mailto:|data:)/.test(url)) continue;
    const [, target, anchor] = /^([^?#]*)(?:\?[^#]*)?(?:#(.*))?$/.exec(url)!;
    if (target.startsWith('/')) {
      bad.push(`${url}（应写相对路径）`);
      continue;
    }
    let file = target === '' ? name : path.posix.join(path.posix.dirname(name), target);
    if (file === '.' || file === './') file = 'index.html';
    else if (file.endsWith('/')) file += 'index.html';
    const content = files.get(file);
    if (content === undefined) bad.push(url);
    else if (anchor && !content.includes(`id="${anchor}"`)) bad.push(`${url}（没有这个锚点）`);
  }
  return bad;
}

function checkChapter(chapter: SiteChapter, files: Map<string, string>, config: PublishConfig, versions: Versions, hash: string): string[] {
  const key = `${chapter.slug}/${chapter.chapter}`;
  const html = files.get(`${key}/index.html`);
  const source = files.get(`${key}/data.js`);
  if (html === undefined || source === undefined) return ['没有生成，先运行 build'];
  const errors: string[] = [];
  let data: DiagramData;
  try {
    data = parseData(source);
  } catch (error) {
    return [`数据解析不了：${error instanceof Error ? error.message : String(error)}`];
  }
  errors.push(...checkData(data, new Set(Object.keys(config.approvedNotes))));
  const expected = new Map(chapter.data.verses.flatMap((verse) => verse.paragraphs.map((item) => [item.wordId, item.title])));
  const titled = [...data.verses.flatMap((verse) => verse.paragraphs.map((item) => ({ wordId: item.wordId, title: item.title }))),
    ...data.clauses.flatMap((clause) => (clause.paragraph ? [{ wordId: clause.fromWordId, title: clause.paragraph.title }] : []))];
  const known = new Set(expected.values());
  for (const { wordId, title } of titled) if (title !== null && (expected.has(wordId) ? expected.get(wordId) !== title : !known.has(title))) errors.push(`小标题不是大纲（outline.json）里的：${title}`);
  for (const [, title] of html.matchAll(/<div class="ptitle">(.*?)<\/div>/g)) if (!known.has(decode(title))) errors.push(`页面小标题不是大纲（outline.json）里的：${decode(title)}`);
  const label = /<a class="state (\w+)" [^>]*data-review="(\w+)" title="(.*?)">/.exec(html);
  if (!label) errors.push('顶栏没有审校状态');
  else if (label[1] !== chapter.review.state || decode(label[3]) !== chapter.review.label) errors.push(`审校状态与现在的内容不符：页面写「${decode(label[3])}」，应为「${chapter.review.label}」`);
  // 重新读工作目录算出的公开内容应与成品一致：改过没重新生成的，在这里拦下
  const current = JSON.stringify(chapter.data) === JSON.stringify(data);
  if (!current || versions[key]?.at(-1)?.hash !== hash) errors.push('工作目录、公开库或发布清单在生成之后改过，重新运行 build');
  return errors;
}

/** 规范网址要指到本页（根地址是转址，指到它转去的章），结构化数据要能解析。 */
export function checkCanonical(name: string, html: string, site: PublishConfig['site'], files: Map<string, string>): string[] {
  const errors: string[] = [];
  const canonical = decode(/<link rel="canonical" href="([^"]*)">/.exec(html)?.[1] ?? '');
  const own = [...files.keys()].find((file) => file.endsWith('.html') && pageUrl(site, file) === canonical);
  if (!own || (name !== 'index.html' && own !== name)) errors.push(`规范网址不对：${canonical || '没有写'}`);
  try {
    JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/s.exec(html)?.[1] ?? '');
  } catch {
    errors.push('结构化数据解析不了');
  }
  return errors;
}

export async function checkSite(options: SiteOptions, release: boolean): Promise<Report & { books: SiteBook[] }> {
  const errors: string[] = [];
  const notices: string[] = [];
  const config = await new PublishFile(options.workdir).read();
  const manifest = await readManifest(options.out);
  if (!manifest) throw new Error(`${options.out} 还没有生成网站，先运行 build`);
  const problems = databaseProblems(options.db);
  errors.push(...problems);
  const books = problems.length > 0 ? [] : await loadBooks(options.workdir, options.db, config);

  const present = listFiles(options.out);
  const allowed = new Set([...manifest, MANIFEST, ...EXTRA]);
  for (const name of present) if (!allowed.has(name)) errors.push(`${name}：不是生成的文件，移走再发布`);
  for (const name of manifest) if (!present.includes(name)) errors.push(`${name}：生成过，现在不见了，重新运行 build`);
  const files = new Map<string, string>();
  await Promise.all(present.map(async (name) => files.set(name, name.endsWith('.ttf') ? '' : await readFile(path.join(options.out, name), 'utf8'))));

  const versions = JSON.parse(files.get(VERSIONS) ?? '{}') as Versions;
  const hashes = chapterHashes(books);
  const listed = new Set<string>();
  for (const chapter of books.flatMap((book) => book.chapters)) {
    const key = `${chapter.slug}/${chapter.chapter}`;
    const name = `${chapter.bookName} ${chapter.chapter}`;
    listed.add(key);
    errors.push(...checkChapter(chapter, files, config, versions, hashes.get(key)!).map((error) => `${name}：${error}`));
    if (chapter.withheld.length > 0) notices.push(`${name}：${chapter.withheld.length} 条译注没有公开（点名词典、译本等），要看用 review --notes`);
    if (chapter.pending.length > 0) notices.push(`${name}：待复核的子句 ${chapter.pending.join('、')}`);
    if (chapter.review.state !== 'reviewed') notices.push(`${name}：${chapter.review.label}`);
  }
  if (problems.length === 0) {
    for (const name of present) {
      const key = /^(.+\/\d+)\/(?:index\.html|data\.js)$/.exec(name)?.[1];
      if (key && !listed.has(key)) errors.push(`${name}：发布清单里没有这一章`);
    }
  }

  if (problems.length === 0) {
    try {
      const articles = loadArticles(options, books);
      for (const [key, hash] of articleHashes(articles)) if (!files.has(`${key}/index.html`) || versions[key]?.at(-1)?.hash !== hash) errors.push(`${key}：${key.startsWith(GRAMMAR_HOME) ? '语法稿或公开库' : '说明稿或示例的经文'}在生成之后改过，重新运行 build`);
      if (!articles.grammar && files.has(`${GRAMMAR_HOME}index.html`)) errors.push(`${GRAMMAR_HOME}：没有给语法稿的目录，成品里却有语法文章，重新运行 build`);
      if (!articles.guide && files.has(`${GUIDE_HOME}index.html`)) errors.push(`${GUIDE_HOME}：没有给说明稿的目录，成品里却有结构图说明，重新运行 build`);
      const approved = new Set(Object.keys(config.approvedNotes));
      for (const { key, examples } of articles.guide?.pages ?? []) {
        if (files.get(`${key}/data.js`) !== `window.BS_EXAMPLES=${JSON.stringify(examples)};\n`) errors.push(`${key}：示例图的数据与现在的内容不符，重新运行 build`);
        for (const { label, data } of examples) errors.push(...checkData(data, approved).map((error) => `${key} 的示例 ${label}：${error}`));
      }
    } catch (error) {
      errors.push(`语法稿、说明稿：${error instanceof Error ? error.message : String(error)}`);
    }
  }

  for (const [name, content] of files) {
    for (const url of externalResources(name, content)) errors.push(`${name}：从外部载入 ${url}`);
    if (name.endsWith('.html')) for (const url of brokenLinks(name, content, files)) errors.push(`${name}：链接失效 ${url}`);
    if (name.endsWith('.html') && config.site.url) errors.push(...checkCanonical(name, content, config.site, files).map((error) => `${name}：${error}`));
    errors.push(...privateText(name, content, config.forbidden, [homedir(), options.workdir]).map((found) => `${name}：有${found}`));
  }
  errors.push(...checkLexicon(files), ...await checkFont(options));
  if (release) {
    for (const [field, label] of [['license', '许可'], ['author', '署名'], ['contact', '联系方式'], ['url', '公开网址']] as const) if (!config.site[field]) errors.push(`publish.yaml 的 site.${field}（${label}）还没有填`);
  } else if (!config.site.license || !config.site.author || !config.site.contact) {
    notices.push('许可、署名、联系方式还没有填全，正式发布前要用 check --release');
  }
  return { errors, notices, books };
}

/** 本机路径，和清单 forbidden 里列的私有名称（词典释义、原文词的拉丁转写里会自然出现同样的字样，不查名称）。 */
export function privateText(name: string, content: string, forbidden: string[], paths: string[]): string[] {
  const found: string[] = [];
  if (paths.some((item) => item && content.includes(item)) || /\/(?:Users|home)\/[^\s"'<>/]+\/|[A-Z]:\\Users\\|file:\/\//.test(content)) found.push('本机路径');
  if (!name.startsWith('lexicon/')) {
    const lower = content.replace(/"translit":"[^"]*"/g, '').toLowerCase();
    for (const word of forbidden) if (lower.includes(word.toLowerCase())) found.push(`不许公开的字样「${word}」`);
  }
  return found;
}

export function checkLexicon(files: Map<string, string>): string[] {
  const errors: string[] = [];
  for (const [dir, license] of [['ubs', 'CC BY-SA 4.0'], ['stepbible', 'CC BY 4.0']]) {
    if (!files.get(`lexicon/${dir}/LICENSE.txt`)?.includes(license)) errors.push(`lexicon/${dir}：缺许可说明（${license}）`);
  }
  for (const [name, content] of files) {
    if (!name.startsWith('lexicon/') || name.endsWith('/LICENSE.txt')) continue;
    const match = /^BSLexicon\("(ubs|stepbible)","[a-z]\d\d",(.*)\);\n$/s.exec(content);
    if (!match || !name.startsWith(`lexicon/${match[1]}/`)) {
      errors.push(`${name}：不认得的词典文件`);
      continue;
    }
    const sources = new Set(Object.values(JSON.parse(match[2]) as Record<string, { source: string }>).map((entry) => entry.source));
    for (const source of sources) if (LEXICON_SOURCES[source] !== match[1]) errors.push(`${name}：词典来源 ${source} 不该在这里`);
  }
  const about = files.get('about/index.html') ?? '';
  if (!about.includes('United Bible Societies') || !about.includes('by-sa/4.0') || !about.includes('STEP Bible')) errors.push('about/index.html：缺词典的署名与许可');
  return errors;
}

export async function checkFont(options: Pick<SiteOptions, 'out' | 'font'>): Promise<string[]> {
  const copy = path.join(options.out, FONT);
  const license = path.join(options.out, FONT_LICENSE);
  if (!existsSync(copy) || !existsSync(license)) return ['缺字体文件或许可全文'];
  const original = await readFile(options.font);
  const errors: string[] = [];
  if (!original.equals(await readFile(copy))) errors.push(`${FONT}：与原始字体文件不是逐字节相同`);
  if (await readFile(license, 'utf8') !== fontLicense(original)) errors.push(`${FONT_LICENSE}：与字体内嵌的许可全文不同`);
  return errors;
}
