/** 语法页的「返回经文」：回到上次看的那一章；没看过，或那一章已经撤下，就照页面原有的链接去第一章。 */
import { getPref, setPref } from './prefs.js';

export function setupLastRead(): void {
  const { root = './', book: slug, chapter } = document.body.dataset;
  if (slug && chapter) setPref('last', `${slug}/${chapter}`);
  const back = document.querySelector<HTMLAnchorElement>('#backToText');
  const [lastSlug, lastChapter] = getPref('last')?.split('/') ?? [];
  const book = window.BS_BOOKS?.find((item) => item.slug === lastSlug);
  if (!back || !book?.open[Number(lastChapter)]) return;
  back.href = `${root}${book.slug}/${Number(lastChapter)}/`;
  back.title = `回到${book.name} ${Number(lastChapter)}`;
}
