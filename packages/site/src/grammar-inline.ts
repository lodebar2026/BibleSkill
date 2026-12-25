/** 语法文章行内文字的 HTML：标记、书名、链接、经文出处（只链已公开的章）、语法编号，两希文字各自包好方向与字体。 */
import { bookAbbr, bookSlug, listBooks } from '@bs/core';
import { markedRuns } from './grammar-quote.js';
import { esc } from './html.js';

export type InlineContext = {
  /** 到网站根目录的相对路径。 */
  root: string;
  /** 编号 → 相对根目录的网址。 */
  anchors: ReadonlyMap<string, string>;
  /** 已公开的章，如 genesis/1。 */
  published: ReadonlySet<string>;
  /** 稿子之间的链接（../希伯来文/H9.md）→ 相对根目录的网址；没有对应网页的返回 null，只留文字。 */
  page: (target: string) => string | null;
};

const SLUGS = new Map(listBooks().flatMap((book) => [[bookAbbr(book), bookSlug(book.id)], [book.name, bookSlug(book.id)]] as Array<[string, string]>));
const BOOK = [...SLUGS.keys()].sort((a, b) => b.length - a.length).join('|');
export const REFERENCE = new RegExp(`^(${BOOK}) ?(\\d+):(\\d+)$`);

const HEBREW = '[\\u0590-\\u05ff\\u034f\\ufb1d-\\ufb4f]+';
const GREEK = '[\\u0370-\\u03ff\\u1f00-\\u1fff][\\u0300-\\u036f\\u0370-\\u03ff\\u1f00-\\u1fff\\u2019\\u1fbd]*';
const TOKEN = new RegExp([
  // 中间隔着空格、省略号的几个希伯来词是一整段，从右往左排
  `(?<he>${HEBREW}(?:(?: ?…+ ?| )${HEBREW})*)`,
  `(?<gr>${GREEK}(?: ${GREEK})*)`,
  `(?<ref>(?:${BOOK}) ?\\d+:\\d+(?:[，、；]\\d+:\\d+)*)`,
  '(?<![A-Za-z0-9])(?<code>[HG]\\d+(?:\\.\\d+)*)(?![A-Za-z0-9])',
].join('|'), 'gu');

const link = (href: string, text: string) => `<a href="${esc(href)}">${esc(text)}</a>`;

export const hebrew = (text: string): string => `<bdi class="o he" lang="hbo" dir="rtl">${esc(text)}</bdi>`;
export const greek = (text: string): string => `<span class="o" lang="grc">${esc(text)}</span>`;

/** 经文出处：同一卷书后面接着写的（创 42:18，27:4）各链各的。 */
function reference(text: string, context: InlineContext): string {
  const slug = SLUGS.get(new RegExp(`^(?:${BOOK})`).exec(text)![0])!;
  return text.replace(new RegExp(`(?:^(?:${BOOK}) ?)?(\\d+):(\\d+)`, 'g'), (whole, chapter: string, verse: string) => (
    context.published.has(`${slug}/${chapter}`) ? link(`${context.root}${slug}/${chapter}/#v${Number(verse)}`, whole) : esc(whole)));
}

function plain(text: string, context: InlineContext, linked: boolean): string {
  let html = '';
  let at = 0;
  for (const match of text.matchAll(TOKEN)) {
    const { he, gr, ref, code } = match.groups!;
    html += esc(text.slice(at, match.index));
    at = match.index + match[0].length;
    if (he) html += hebrew(he);
    else if (gr) html += greek(gr);
    else if (!linked) html += esc(match[0]);
    else if (ref) html += reference(ref, context);
    else {
      const target = context.anchors.get(code!);
      if (!target) throw new Error(`没有这个编号：${code}`);
      html += link(`${context.root}${target}`, code!);
    }
  }
  return html + esc(text.slice(at));
}

/** 书名的 *斜体* 与 [文字](链接)。 */
function spans(text: string, context: InlineContext, linked: boolean): string {
  let html = '';
  let at = 0;
  for (const match of text.matchAll(/\[([^\]]+)\]\(([^)]+)\)|\*([^*]+)\*/g)) {
    html += plain(text.slice(at, match.index), context, linked);
    at = match.index + match[0].length;
    if (match[3] !== undefined) html += `<cite>${plain(match[3], context, false)}</cite>`;
    else {
      const target = context.page(match[2]);
      html += target === null ? plain(match[1], context, linked) : `<a href="${esc(context.root + target)}">${plain(match[1], context, false)}</a>`;
    }
  }
  return html + plain(text.slice(at), context, linked);
}

/** marks：表格里的粗体、下划线是两种标色；正文里的粗体只是加粗。linked 为 false 时不加链接（标题、目录里）。 */
export function inline(text: string, context: InlineContext, options: { marks?: boolean; linked?: boolean } = {}): string {
  if ((text.split('**').length - 1) % 2 === 1 || text.split('<ins>').length !== text.split('</ins>').length) throw new Error(`标记不成对：${text}`);
  return markedRuns(text).map(({ text: part, mark }) => {
    const html = spans(part, context, options.linked ?? true);
    if (!mark) return html;
    return options.marks ? `<mark class="m-${mark}">${html}</mark>` : mark === 'key' ? `<strong>${html}</strong>` : `<ins>${html}</ins>`;
  }).join('');
}
