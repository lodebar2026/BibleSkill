/**
 * 交错的联：同一链的成分之间画细线（a 连 a′），不按列对齐时看得出交叉。每次重画连线时一起重画。
 */
import { $$, SVG } from '../dom.js';

export function drawPoemLinks(): void {
  for (const group of $$('.poem .strophe:not(.aligned)')) {
    group.querySelector(':scope > svg.plinks')?.replaceWith();
    const chips = $$<HTMLElement>('.chip[data-chain]', group);
    if (chips.length < 2) {
      continue;
    }
    const base = group.getBoundingClientRect();
    const svg = document.createElementNS(SVG, 'svg');
    svg.classList.add('plinks');
    svg.setAttribute('width', String(base.width));
    svg.setAttribute('height', String(base.height));
    const chains = new Map<string, HTMLElement[]>();
    chips.forEach((chip) => chains.set(chip.dataset.chain!, [...(chains.get(chip.dataset.chain!) ?? []), chip]));
    for (const items of chains.values()) {
      items.slice(1).forEach((chip, k) => {
        const [a, b] = [items[k].getBoundingClientRect(), chip.getBoundingClientRect()];
        if (Math.abs(a.top - b.top) < 4) {
          return;
        }
        const path = document.createElementNS(SVG, 'path');
        const [x1, y1, x2, y2] = [a.left + a.width / 2 - base.left, a.bottom - base.top, b.left + b.width / 2 - base.left, b.top - base.top];
        path.setAttribute('d', `M${x1},${y1} C${x1},${(y1 + y2) / 2} ${x2},${(y1 + y2) / 2} ${x2},${y2}`);
        path.style.stroke = getComputedStyle(chip).getPropertyValue('--pc');
        svg.append(path);
      });
    }
    group.prepend(svg);
  }
}
