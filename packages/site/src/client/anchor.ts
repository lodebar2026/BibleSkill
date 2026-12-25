/** 节锚点 #v15：滚到当前模式里这一节的位置；点节号把锚点写进网址。 */
import type { DiagramData } from '@bs/core';
import { currentMode } from './view-mode.js';

export function setupAnchors(data: DiagramData): void {
  const verses = new Map(data.verses.map((verse) => [verse.verse, verse]));
  const target = (number: number): Element | null => {
    const verse = verses.get(number);
    if (!verse) return null;
    const found = currentMode() === 'diagram' ? verse.wordIds.map((id) => document.querySelector(`#forest [data-id="${id}"]`))
      : [...document.querySelectorAll(`#textCard .vn[data-bcv="${verse.bcv}"], #textCard .vrow[data-bcv="${verse.bcv}"]`)];
    // 收起、藏着的（别的排版）没有尺寸，跳过
    const visible = found.find((el) => el && el.getClientRects().length > 0) ?? null;
    // 合译并进前面几节的，只看译文时没有自己的节号，退到前一节
    return visible ?? (number > 1 ? target(number - 1) : null);
  };
  const go = () => {
    const number = Number(/^#v(\d+)$/.exec(location.hash)?.[1]);
    const el = number ? target(number) : null;
    if (!el) return;
    const top = el.getBoundingClientRect().top + scrollY - document.querySelector('#bar')!.getBoundingClientRect().height - 24;
    scrollTo(0, Math.max(0, top));
  };
  addEventListener('hashchange', go);
  document.querySelector('#textCard')?.addEventListener('click', (event) => {
    const vn = (event.target as Element).closest<HTMLElement>('.vn[data-bcv]');
    if (vn) history.replaceState(null, '', `#v${Number(vn.dataset.bcv) % 1000}`);
  });
  go();
  void document.fonts?.ready.then(go);
}
