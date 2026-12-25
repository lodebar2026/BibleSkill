/** 语法文章的目录：宽屏一直展开、停在左边；窄屏收成顶栏下的一条，点开选了就收起。读到哪一条，目录里就标哪一条。 */
const wide = matchMedia('(min-width: 1000px)');

export function setupGrammar(article: HTMLElement): void {
  const toc = article.querySelector<HTMLDetailsElement>('.g-toc');
  if (!toc) return;
  // 顶栏在窄屏上会分两行，目录与锚点都要让出实际的高度
  const top = document.querySelector<HTMLElement>('#top')!;
  const measure = () => document.documentElement.style.setProperty('--top-height', `${top.offsetHeight}px`);
  measure();
  new ResizeObserver(measure).observe(top);

  const fit = () => { toc.open = wide.matches; };
  fit();
  wide.addEventListener('change', fit);
  toc.addEventListener('click', (event) => {
    if (!wide.matches && (event.target as Element).closest('a')) toc.open = false;
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !wide.matches) toc.open = false;
  });

  const links = new Map([...toc.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')].map((link) => [link.hash.slice(1), link]));
  const heads = [...article.querySelectorAll<HTMLElement>('h2[id]')].filter((head) => links.has(head.id));
  const now = toc.querySelector<HTMLElement>('.g-now');
  let current = '';
  const follow = () => {
    // 最后一个已经滚到顶栏下面的标题；到了页底就算最后一条
    const line = top.offsetHeight + 80;
    const bottom = scrollY > 0 && innerHeight + scrollY >= document.documentElement.scrollHeight - 2;
    const head = bottom ? heads.at(-1) : heads.findLast((item) => item.getBoundingClientRect().top <= line);
    if ((head?.id ?? '') === current) return;
    links.get(current)?.removeAttribute('aria-current');
    current = head?.id ?? '';
    const link = links.get(current);
    link?.setAttribute('aria-current', 'location');
    if (now) now.textContent = link?.textContent?.trim() ?? '';
    if (link && wide.matches) {
      const box = toc.getBoundingClientRect();
      const at = link.getBoundingClientRect();
      if (at.top < box.top + 40 || at.bottom > box.bottom - 20) toc.scrollTop += at.top - box.top - box.height / 3;
    }
  };
  addEventListener('scroll', () => requestAnimationFrame(follow), { passive: true });
  follow();
}
