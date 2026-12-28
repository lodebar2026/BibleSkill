/** 结构图说明：把静态的示例换成能操作的结构图，几段示例用按钮切换；点正文里的句子编号，滚到图上那一句（诗行）并闪亮。 */
import type { DiagramData } from '@bs/core';
import { mountDiagram, type MountOptions } from '@bs/diagram/client';

export type GuideExample = { label: string; data: DiagramData };

export function setupGuide(guide: HTMLElement, examples: GuideExample[], options: MountOptions): void {
  const host = guide.querySelector<HTMLElement>('.gd-host')!;
  const tabs = guide.querySelector<HTMLElement>('.gd-tabs')!;
  const items = [...guide.querySelectorAll<HTMLElement>('.gd-item')];
  let unmount = () => {};
  const show = (index: number): void => {
    unmount();
    items.forEach((item, at) => { item.hidden = at !== index; });
    [...tabs.children].forEach((tab, at) => tab.setAttribute('aria-pressed', String(at === index)));
    unmount = mountDiagram(host, examples[index].data, options);
  };

  guide.classList.add('gd-live');
  host.hidden = false;
  if (examples.length > 1) {
    tabs.hidden = false;
    tabs.append(...examples.map(({ label }, index) => {
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.textContent = label;
      tab.addEventListener('click', () => show(index));
      return tab;
    }));
  }
  show(0);

  const visible = (selector: string) => [...host.querySelectorAll<HTMLElement>(selector)].filter((el) => el.getClientRects().length > 0);
  /** 静态写法里的锚点记着它是哪一句、哪一行；图上没有（收起了、切到了子句树）就重新画。 */
  const locate = (hash: string, behavior: ScrollBehavior): boolean => {
    const anchor = hash.length > 1 ? guide.querySelector<HTMLElement>(`.gd-static [id="${CSS.escape(decodeURIComponent(hash.slice(1)))}"]`) : null;
    if (!anchor) return false;
    const { clause, colon } = anchor.dataset;
    const selector = clause ? `[data-box="${clause}"], .chip[data-clause="${clause}"]` : `[data-colon="${colon}"]`;
    const index = items.findIndex((item) => item.contains(anchor));
    if (items[index].hidden || visible(selector).length === 0) show(index);
    const found = visible(selector);
    if (found.length === 0) return false;
    found[0].scrollIntoView({ behavior, block: 'center', inline: 'nearest' });
    for (const el of found) el.classList.add('gd-lit');
    setTimeout(() => found.forEach((el) => el.classList.remove('gd-lit')), 2000);
    return true;
  };
  guide.addEventListener('click', (event) => {
    const link = (event.target as Element).closest<HTMLAnchorElement>('a.gd-ref[href^="#"]');
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    // 滚动之前记一步历史：按“后退”回到正文里点的地方
    history.pushState(null, '', link.hash);
    locate(link.hash, matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');
  });
  if (locate(location.hash, 'auto')) void document.fonts?.ready.then(() => locate(location.hash, 'auto'));
}
