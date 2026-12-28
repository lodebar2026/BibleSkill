/** 语法文章的各页：总目录（articles/grammar/）与每章一页（articles/grammar/hebrew/h1/），章页带目录与例句的词卡数据。 */
import { BibleDb, contentHash, type DiagramWord, listBooks, bookAbbr, publicWord, toBcv, wordCard } from '@bs/core';
import { grammarBody } from './grammar-body.js';
import { inline, type InlineContext } from './grammar-inline.js';
import { anchorOf, chapterKey, type Grammar, type GrammarChapter, LANGUAGES, loadGrammar } from './grammar-source.js';
import { asset, fill } from './html.js';

export const GRAMMAR_HOME = 'articles/grammar/';
export type GrammarPage = { chapter: GrammarChapter; key: string; content: string; words: Record<string, DiagramWord>; hash: string };
export type GrammarSite = { grammar: Grammar; pages: GrammarPage[]; home: string };

/** 版本依据：稿子的正文与例句的词；链接会随公开的章增减，不算内容改动。 */
const pageHash = (chapter: GrammarChapter, words: GrammarPage['words']) => contentHash({ title: chapter.title, note: chapter.note, body: chapter.body.join('\n').trim(), words });

/** links：语法文章以外的页面（结构图说明），稿子里的写法 → 网址。 */
function contextFor(grammar: Grammar, root: string, published: ReadonlySet<string>, links: ReadonlyMap<string, string> = new Map()): InlineContext {
  const pages = new Map([...links, ...grammar.chapters.map((chapter): [string, string] => [chapter.source, `${chapterKey(chapter)}/`])]);
  return { root, anchors: grammar.anchors, published, page: (target) => pages.get(target.replace(/^(\.\.?\/)+/, '')) ?? null };
}

/** 一门语言的目录；current 所在的章展开各条。 */
function contents(grammar: Grammar, current: GrammarChapter, context: InlineContext): string {
  const title = (text: string) => inline(text, context, { linked: false });
  const items = grammar.chapters.filter((chapter) => chapter.language === current.language).map((chapter) => {
    const here = chapter === current;
    const sub = here ? `\n<ol>${chapter.items.map((item) => `<li><a href="#${anchorOf(item.code)}"><span class="g-no">${item.code}</span><span>${title(item.title)}</span></a></li>`).join('\n')}</ol>` : '';
    return `<li><a href="../${chapter.slug}/"${here ? ' aria-current="page"' : ''}><span class="g-no">${chapter.code}</span><span>${title(chapter.title)}</span></a>${sub}</li>`;
  });
  return `<ol>${items.join('\n')}</ol>`;
}

function chapterContent(grammar: Grammar, chapter: GrammarChapter, body: string, context: InlineContext): string {
  const list = grammar.chapters.filter((item) => item.language === chapter.language);
  const at = list.indexOf(chapter);
  const near = (other: GrammarChapter | undefined, rel: string, label: string) => (other
    ? `<a rel="${rel}" href="../${other.slug}/"><small>${label}</small>${other.code} ${inline(other.title, context, { linked: false })}</a>` : '<span></span>');
  return fill(asset('grammar-chapter.html'), {
    testament: chapter.language.isOT ? ' ot' : '', language: chapter.language.name, slug: chapter.language.slug, code: chapter.code, title: inline(chapter.title, context, { linked: false }),
    date: chapter.date, note: chapter.note, contents: contents(grammar, chapter, context), body,
    previous: near(list[at - 1], 'prev', '上一章'), next: near(list[at + 1], 'next', '下一章'),
  });
}

function homeContent(grammar: Grammar): string {
  const context = contextFor(grammar, '../../', new Set());
  const title = (text: string) => inline(text, context, { linked: false });
  const groups = LANGUAGES.filter((language) => grammar.chapters.some((chapter) => chapter.language === language)).map((language) => {
    const chapters = grammar.chapters.filter((chapter) => chapter.language === language);
    const count = chapters.reduce((sum, chapter) => sum + chapter.items.length, 0);
    return `<section class="g-language"><h2 id="${language.slug}">${language.name}<small>${chapters.length} 章，${count} 条</small></h2>\n${chapters.map((chapter) =>
      `<div class="g-group"><h3><a href="${language.slug}/${chapter.slug}/"><span class="g-no">${chapter.code}</span>${title(chapter.title)}</a></h3>
<ol>${chapter.items.map((item) => `<li><a href="${language.slug}/${chapter.slug}/#${anchorOf(item.code)}"><span class="g-no">${item.code}</span><span>${title(item.title)}</span></a></li>`).join('\n')}</ol></div>`).join('\n')}</section>`;
  });
  const books = grammar.books.length > 0 ? `<h2>用到的语法书</h2>\n  <ul>${grammar.books.map((book) => `<li>${inline(book, context, { linked: false })}</li>`).join('\n')}</ul>` : '';
  return fill(asset('grammar-home.html'), { groups: groups.join('\n'), books });
}

/** 读稿子、逐词对例句，生成各页内容。published 是已公开的章（genesis/1）。 */
export function buildGrammar(dir: string, dbPath: string, published: ReadonlySet<string>, links?: ReadonlyMap<string, string>): GrammarSite {
  const grammar = loadGrammar(dir);
  const db = new BibleDb(dbPath);
  try {
    const ids = new Map(listBooks().flatMap((book) => [[book.name, book.id], [bookAbbr(book), book.id]] as Array<[string, number]>));
    const verse = (book: string, chapter: number, number: number) => {
      const bcv = toBcv(ids.get(book)!, chapter, number);
      return { tokens: db.tokensInRange(bcv, bcv), variants: db.variantsOfVerse(bcv) };
    };
    const pages = grammar.chapters.map((chapter): GrammarPage => {
      const context = contextFor(grammar, '../../../../', published, links);
      const { html, tokens } = grammarBody(chapter, { ...context, verse });
      const words = Object.fromEntries(tokens.map((token) => [token.id, publicWord({
        ...wordCard(token, chapter.language.isOT, (code) => db.morphExpansion(code), db.nextMorph(token)),
        ...(token.id.endsWith('v') ? { variant: true as const } : {}),
        ...(token.qere ? { qere: true as const } : {}), ...(token.ketiv ? { ketiv: token.ketiv } : {}),
      })]));
      return { chapter, key: chapterKey(chapter), content: chapterContent(grammar, chapter, html, context), words, hash: pageHash(chapter, words) };
    });
    return { grammar, pages, home: homeContent(grammar) };
  } finally {
    db.close();
  }
}

export const grammarHashes = (site: GrammarSite | null): Map<string, string> => new Map(site?.pages.map((page) => [page.key, page.hash]) ?? []);
