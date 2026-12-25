/** 语法页的顶栏：上一章、章名（点了回总目录）、下一章，审校状态，两种语言切换，返回经文；没有选书卷与阅读模式。 */
import type { GrammarPage } from './grammar.js';
import { inline } from './grammar-inline.js';
import { chapterKey, type Grammar, type GrammarChapter, LANGUAGES } from './grammar-source.js';
import { asset, esc, fill } from './html.js';

export type TopFrame = { root: string; start: string; site: string; home: string; previousIcon: string; nextIcon: string };

/** 语法文章的审校状态，与章页同一种标记。 */
const badge = ({ chapter }: GrammarPage, root: string) => `<a class="state ${chapter.reviewed ? 'reviewed' : 'unreviewed'}" href="${root}about/#review" title="${chapter.reviewed ? '已人工审校' : 'AI 撰写，未经人工审校'}（${chapter.date}）">${chapter.reviewed ? '已审校' : '未审校'}</a>`;

export function grammarTop(grammar: Grammar, page: GrammarPage | 'home', frame: TopFrame): string {
  const { root } = frame;
  const chapter = page === 'home' ? null : page.chapter;
  const list = grammar.chapters.filter((item) => item.language === chapter?.language);
  const at = chapter ? list.indexOf(chapter) : -1;
  const near = (other: GrammarChapter | undefined, label: string, icon: string) => (other
    ? `<a href="${root}${chapterKey(other)}/" aria-label="${label}" title="${label} · ${esc(`${other.code} ${other.title}`)}">${icon}</a>` : `<button type="button" aria-label="${label}" disabled>${icon}</button>`);
  // 总目录里跳到那一种语言；章页里换到另一种语言的第一章
  const languages = LANGUAGES.flatMap((language) => {
    const first = grammar.chapters.find((item) => item.language === language);
    if (!first) return [];
    const here = chapter?.language === language;
    const href = !chapter ? `#${language.slug}` : here ? `${root}${frame.home}#${language.slug}` : `${root}${chapterKey(first)}/`;
    return [`<a href="${href}"${here ? ' aria-current="true"' : ''}>${language.name}</a>`];
  });
  const plain = { root, anchors: grammar.anchors, published: new Set<string>(), page: () => null };
  return fill(asset('top-grammar.html'), {
    root, start: frame.start, site: frame.site, home: `${root}${frame.home}`,
    previous: chapter ? near(list[at - 1], '上一章', frame.previousIcon) : '', next: chapter ? near(list[at + 1], '下一章', frame.nextIcon) : '',
    title: chapter ? `<span>${chapter.code}</span> <span>${inline(chapter.title, plain, { linked: false })}</span>` : '<span>原文语法</span>',
    badge: page === 'home' ? '' : badge(page, root), languages: languages.join(''),
  });
}
