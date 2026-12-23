/**
 * 对应的成分之间画虚线（a 连 a′），逐行相连；上下对齐的几行（同一个 .cgrid）不画。每次重画连线时一起重画。
 * 一段对应跨几个成分块（谓语 a 宾语 a）时，紧挨着的几块（同一格）算一段，从整段的中间连。
 */
import { $$, SVG } from '../dom.js';

type Segment = { cell: HTMLElement; left: number; right: number; top: number; bottom: number };

/** 线的两端离成分块的距离。 */
const INSET = 2;

/** 一条链在各行的几段，按行分。 */
function segmentRows(chips: HTMLElement[]): Segment[][] {
  const rows = new Map<string, Map<HTMLElement, Segment>>();
  for (const chip of chips) {
    const cell = chip.closest<HTMLElement>('.ccell')!;
    const row = rows.get(cell.dataset.colon!) ?? new Map<HTMLElement, Segment>();
    rows.set(cell.dataset.colon!, row);
    const box = chip.getBoundingClientRect();
    const known = row.get(cell);
    row.set(cell, {
      cell,
      left: Math.min(known?.left ?? Infinity, box.left),
      right: Math.max(known?.right ?? -Infinity, box.right),
      top: Math.min(known?.top ?? Infinity, box.top),
      bottom: Math.max(known?.bottom ?? -Infinity, box.bottom),
    });
  }
  return [...rows.values()].map((row) => [...row.values()]);
}

/** 曲线（两端竖直的三次贝塞尔）上取样的点。 */
function curvePoints(x1: number, y1: number, x2: number, y2: number): Array<[x: number, y: number]> {
  const mid = (y1 + y2) / 2;
  return Array.from({ length: 41 }, (_, i) => {
    const t = i / 40;
    const [a, b, c, d] = [(1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t ** 2 * (1 - t), t ** 3];
    return [(a + b) * x1 + (c + d) * x2, a * y1 + (b + c) * mid + d * y2];
  });
}

/**
 * 每块诗一张 svg，放在网格（.pgrid）外面、排在它前面：WebKit 往 subgrid 里插绝对定位的元素后，局部重排会把各行的位置算错。
 */
export function drawPoemLinks(): void {
  for (const poem of $$('.poem')) {
    poem.querySelector(':scope > svg.plinks')?.remove();
    // 链的编号带着联的下标（data-chain="联:链"），不会跨联相连
    const chains = new Map<string, HTMLElement[]>();
    $$<HTMLElement>('.chip[data-chain]', poem).forEach((chip) => chains.set(chip.dataset.chain!, [...(chains.get(chip.dataset.chain!) ?? []), chip]));
    const origin = poem.getBoundingClientRect();
    const boxes = $$<HTMLElement>('.chip', poem).map((chip) => ({ chip, box: chip.getBoundingClientRect() }));
    const crossed = new Set<HTMLElement>();
    const svg = document.createElementNS(SVG, 'svg');
    svg.classList.add('plinks');
    for (const chips of chains.values()) {
      const rows = segmentRows(chips);
      rows.slice(1).forEach((row, k) => row.forEach((to, i) => {
        const from = rows[k][Math.min(i, rows[k].length - 1)];
        const grid = to.cell.closest('.cgrid');
        if (grid && grid === from.cell.closest('.cgrid')) {
          return;
        }
        const [x1, x2] = [from, to].map((segment) => (segment.left + segment.right) / 2 - origin.left);
        const [y1, y2] = [from.bottom - origin.top + INSET, to.top - origin.top - INSET];
        const path = document.createElementNS(SVG, 'path');
        path.setAttribute('d', `M${x1},${y1} C${x1},${(y1 + y2) / 2} ${x2},${(y1 + y2) / 2} ${x2},${y2}`);
        // 颜色跟着变量走，切换明暗时不用重画
        path.style.stroke = chips[0].style.getPropertyValue('--pc');
        svg.append(path);
        for (const [x, y] of curvePoints(x1 + origin.left, y1 + origin.top, x2 + origin.left, y2 + origin.top)) {
          boxes.filter(({ box }) => x > box.left && x < box.right && y > box.top && y < box.bottom).forEach(({ chip }) => crossed.add(chip));
        }
      }));
    }
    // 跨行的线经过的成分块：底色半透明，看得到后面的线（字照旧）
    boxes.forEach(({ chip }) => chip.classList.toggle('crossed', crossed.has(chip)));
    if (svg.childElementCount > 0) {
      poem.prepend(svg);
    }
  }
}
