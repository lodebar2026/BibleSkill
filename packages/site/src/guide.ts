/** 结构图说明的各页（articles/diagram/）：稿子的正文，加上从已公开的章里截取的示例图。 */
import { bookAbbr, contentHash, type DiagramData, listBooks } from '@bs/core';
import { bodyBlocks } from './body-blocks.js';
import type { Grammar } from './grammar-source.js';
import { chapterKey } from './grammar-source.js';
import { inline, type InlineContext } from './grammar-inline.js';
import { excerptDiagram } from './guide-excerpt.js';
import { type ExampleAnchor, exampleAnchors, staticExample } from './guide-static.js';
import { type ExampleRef, exampleOf, GUIDE_PAGES, type GuideSlug, type GuideSource, loadGuide } from './guide-source.js';
import { asset, esc, fill } from './html.js';
import type { SiteBook, SiteChapter } from './source.js';

export const GUIDE_HOME = 'articles/diagram/';
export type GuideExample = { label: string; data: DiagramData };
export type GuidePage = { guide: GuideSource; key: string; isOT: boolean; content: string; examples: GuideExample[]; hash: string };
export type GuideSite = { pages: GuidePage[] };

/** 页面的键（版本记录用）：articles/diagram、articles/diagram/hebrew-poetry。 */
export const guideKey = (slug: GuideSlug): string => `${GUIDE_HOME}${slug}`.replace(/\/$/, '');
/** 稿子互相引用、语法稿引用说明时的写法 → 相对根目录的网址。 */
export const guideLinks = (): Map<string, string> => new Map(GUIDE_PAGES.map(({ file, slug }) => [`结构图说明/${file}.md`, `${guideKey(slug)}/`]));

type Example = GuideExample & { ref: ExampleRef; chapter: SiteChapter; anchors: Map<string, ExampleAnchor> };
type Draft = { guide: GuideSource; examples: Example[]; anchors: Map<string, string> };

const NAMES = new Map(listBooks().flatMap((book) => [[book.name, book.id], [bookAbbr(book), book.id]] as Array<[string, number]>));

function loadExample(ref: ExampleRef, books: SiteBook[], source: string): Example {
  const id = NAMES.get(ref.book);
  const chapter = books.find((book) => book.bookId === id)?.chapters.find((item) => item.chapter === ref.chapter);
  if (!chapter) throw new Error(`${source}：示例用到的 ${ref.book} ${ref.chapter} 还没有公开。先把它写进发布清单，或用 --guide none 不生成结构图说明`);
  const data = excerptDiagram(chapter.data, ref.from, ref.to);
  return { ref, chapter, data, label: `${chapter.bookName} ${ref.chapter}:${ref.from}${ref.to > ref.from ? `–${ref.to}` : ''}`, anchors: exampleAnchors(data) };
}

function draftOf(guide: GuideSource, books: SiteBook[]): Draft {
  const examples = guide.examples.map((ref) => loadExample(ref, books, guide.source));
  const anchors = new Map<string, string>();
  for (const { anchors: own } of examples) {
    for (const [no, { id }] of own) {
      if (anchors.has(no)) throw new Error(`${guide.source}：两段示例里都有 ${no}，编号会混`);
      anchors.set(no, id);
    }
  }
  if (new Set(examples.map((example) => example.data.isOT)).size > 1) throw new Error(`${guide.source}：一页里的示例要同是旧约或同是新约`);
  return { guide, examples, anchors };
}

/** 正文里的句子编号 [14d]、诗行 [3.2] 指本页的示例，带书名的 [得 1:14d] 指别页的；找不到就报错。 */
const CLAUSE_REF = /\[(?:([^\s\d[\]]+) ?(\d+):)?(\d+(?:[a-z]+|\.\d+))\](?!\()/g;

function pageContent(draft: Draft, drafts: Draft[], grammar: Grammar, published: ReadonlySet<string>): string {
  const { guide } = draft;
  const root = guide.slug === '' ? '../../' : '../../../';
  const links = new Map([...guideLinks(), ...grammar.chapters.map((chapter): [string, string] => [`原文语法/${chapter.source}`, `${chapterKey(chapter)}/`])]);
  const context: InlineContext = {
    root, anchors: grammar.anchors, published,
    page: (target) => {
      const path = target.startsWith('../') ? target.slice(3) : `结构图说明/${target}`;
      const found = links.get(path);
      if (!found) throw new Error(`没有这个页面：${target}`);
      return found;
    },
  };
  const elsewhere = (book: string, chapter: number, no: string): string => {
    for (const other of drafts) {
      const example = other.examples.find((item) => NAMES.get(item.ref.book) === NAMES.get(book) && item.ref.chapter === chapter && item.anchors.has(no));
      if (example) return `${other === draft ? '' : `${root}${guideKey(other.guide.slug)}/`}#${example.anchors.get(no)!.id}`;
    }
    throw new Error(`各页的示例里都没有 ${book} ${chapter}:${no}`);
  };
  const text = (value: string): string => {
    // 先换成占位的字符再作行内处理，免得“得 1:14”先被认成经文出处
    const refs: string[] = [];
    const marked = value.replace(CLAUSE_REF, (_, book: string | undefined, chapter: string | undefined, no: string) => {
      const own = draft.anchors.get(no);
      if (!book && !own) throw new Error(`本页的示例里没有 ${no}`);
      const href = book ? elsewhere(book, Number(chapter), no) : `#${own}`;
      refs.push(`<a class="gd-ref" href="${esc(href)}">${esc(book ? `${book} ${chapter}:${no}` : no)}</a>`);
      return `\ue000${String.fromCharCode(0xe100 + refs.length - 1)}`;
    });
    return inline(marked, context).replace(/\ue000(.)/g, (_, char: string) => refs[char.charCodeAt(0) - 0xe100]);
  };
  const table = ([head, , ...rows]: string[][]): string => {
    const wrong = rows.find((row) => row.length !== head.length);
    if (wrong) throw new Error(`表格的格数不对：${wrong.join(' | ')}`);
    return `<div class="g-table"><table class="gd-table">
<thead><tr>${head.map((name) => `<th scope="col">${esc(name)}</th>`).join('')}</tr></thead>
<tbody>
${rows.map((row) => `<tr>${row.map((cell, index) => `<td data-label="${esc(head[index])}">${text(cell)}</td>`).join('')}</tr>`).join('\n')}
</tbody></table></div>`;
  };
  let section = 0;
  let shown = false;
  const line = (value: string): string | null => {
    const heading = /^## (.+)$/.exec(value)?.[1];
    if (heading) return `<h2 id="s${section += 1}">${text(heading)}</h2>`;
    if (!exampleOf(value)) return null;
    // 几段示例共用一张图，放在第一行「图：」的位置
    if (shown) return '';
    shown = true;
    return fill(asset('guide-example.html'), {
      items: draft.examples.map(({ ref, chapter, label, data, anchors }) => staticExample(label, `${root}${chapter.slug}/${chapter.chapter}/?view=diagram#v${ref.from}`, data, anchors)).join('\n'),
    });
  };
  const body = bodyBlocks(guide, { inline: text, table, line });
  const at = drafts.indexOf(draft);
  const url = (other: Draft) => `${root}${guideKey(other.guide.slug)}/`;
  const near = (other: Draft | undefined, rel: string, label: string) => (other ? `<a rel="${rel}" href="${url(other)}"><small>${label}</small>${esc(other.guide.title)}</a>` : '<span></span>');
  const contents = drafts.map((other) => {
    const sub = other === draft ? `\n<ol>${guide.sections.map((title, index) => `<li><a href="#s${index + 1}">${inline(title, context, { linked: false })}</a></li>`).join('\n')}</ol>` : '';
    return `<li><a href="${url(other)}"${other === draft ? ' aria-current="page"' : ''}>${esc(other.guide.title)}</a>${sub}</li>`;
  });
  return fill(asset('guide.html'), {
    testament: draft.examples[0].data.isOT ? ' ot' : '', title: guide.title, date: guide.date, status: guide.reviewed ? '已人工审校' : 'AI 撰写，未经人工审校',
    contents: `<ol>${contents.join('\n')}</ol>`, body, previous: near(drafts[at - 1], 'prev', '上一篇'), next: near(drafts[at + 1], 'next', '下一篇'),
  });
}

export function buildGuide(dir: string, books: SiteBook[], grammar: Grammar): GuideSite {
  const drafts = loadGuide(dir).map((guide) => draftOf(guide, books));
  const published = new Set(books.flatMap((book) => book.chapters.map((chapter) => `${chapter.slug}/${chapter.chapter}`)));
  return {
    pages: drafts.map((draft): GuidePage => {
      const { guide } = draft;
      const examples = draft.examples.map(({ label, data }) => ({ label, data }));
      return {
        guide, key: guideKey(guide.slug), isOT: examples[0].data.isOT, content: pageContent(draft, drafts, grammar, published), examples,
        hash: contentHash({ title: guide.title, body: guide.body.join('\n').trim(), examples }),
      };
    }),
  };
}

export const guideHashes = (site: GuideSite | null): Map<string, string> => new Map(site?.pages.map((page) => [page.key, page.hash]) ?? []);

/** 从一章的结构图去看说明，落在哪一页：旧约过半的节排成诗行的去诗歌页；新约没有诗行视图，都去叙事页。 */
export function guideFor(data: DiagramData): GuideSlug {
  if (!data.isOT) return 'greek-narrative';
  const lined = new Set(data.poetry?.colons.map((colon) => colon.bcv) ?? []);
  return lined.size * 2 >= data.verses.length ? 'hebrew-poetry' : 'hebrew-narrative';
}

export type GuideFrame = { root: string; start: string; site: string; previousIcon: string; nextIcon: string };
/** 说明页的顶栏：上一篇、篇名、下一篇，审校状态，返回经文。 */
export function guideTop(site: GuideSite, page: GuidePage, frame: GuideFrame): string {
  const { root } = frame;
  const at = site.pages.indexOf(page);
  const near = (other: GuidePage | undefined, label: string, icon: string) => (other
    ? `<a href="${root}${other.key}/" aria-label="${label}" title="${label} · ${esc(other.guide.title)}">${icon}</a>` : `<button type="button" aria-label="${label}" disabled>${icon}</button>`);
  const { reviewed, date, title } = page.guide;
  return fill(asset('top-guide.html'), {
    root, start: frame.start, site: frame.site, home: `${root}${GUIDE_HOME}`, title,
    previous: near(site.pages[at - 1], '上一篇', frame.previousIcon), next: near(site.pages[at + 1], '下一篇', frame.nextIcon),
    state: reviewed ? 'reviewed' : 'unreviewed', badge: reviewed ? '已审校' : '未审校', detail: `${reviewed ? '已人工审校' : 'AI 撰写，未经人工审校'}（${date}）`,
  });
}
