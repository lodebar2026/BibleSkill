/**
 * 小家谱（SVG）：父母在上，本人与兄弟姐妹居中（本人加粗），配偶紧挨本人右边（双线相连），子女在下。
 * 本段也出现的亲属实线框，其余虚线框；兄弟姐妹超过 8 个时折叠成「+N」，点开显示全部。点亲属由调用方处理（data-rel）。
 */
import type { BgEntity, BgRelative } from '@bs/core/background';
import { esc } from '../dom.js';

const H = 24;
const GAP = 8;
const ROW = 50;
const MAX_SIBLINGS = 8;

type Box = { id: string; name: string; title: string; x: number; w: number; y: number; cls: string };

const widthOf = (name: string) => Math.max(36, [...name].length * 13 + 14);

function row(items: Array<Omit<Box, 'x' | 'w' | 'y'>>, y: number): Box[] {
  let x = 0;
  return items.map((item) => {
    const w = widthOf(item.name);
    const box = { ...item, x, w, y };
    x += w + GAP;
    return box;
  });
}

const rowWidth = (boxes: Box[]) => (boxes.length ? boxes[boxes.length - 1].x + boxes[boxes.length - 1].w : 0);
const center = (box: Box) => box.x + box.w / 2;

const relBox = (rel: BgRelative) => ({ id: rel.id, name: rel.name, title: rel.relationTitle, cls: rel.inRange ? 'in' : 'out' });

export function familySvg(entity: BgEntity, showAllSiblings: boolean): string {
  const parents = entity.family.filter((rel) => rel.group === 'parent');
  let siblings = entity.family.filter((rel) => rel.group === 'sibling');
  const spouses = entity.family.filter((rel) => rel.group === 'spouse');
  const children = entity.family.filter((rel) => rel.group === 'child');
  if (!parents.length && !siblings.length && !spouses.length && !children.length) return '';
  const hidden = !showAllSiblings && siblings.length > MAX_SIBLINGS ? siblings.length - (MAX_SIBLINGS - 1) : 0;
  if (hidden) siblings = siblings.slice(0, MAX_SIBLINGS - 1);
  const yMiddle = parents.length ? ROW : 0;
  const yLower = yMiddle + ROW;
  const spouseIds = new Set(spouses.map((rel) => rel.id));
  const middle = row([
    ...siblings.map(relBox),
    ...(hidden ? [{ id: '+', name: `+${hidden}`, title: '显示全部兄弟姐妹', cls: 'more' }] : []),
    { id: entity.id, name: entity.name, title: '本人', cls: 'self' },
    ...spouses.map(relBox),
  ], yMiddle);
  const upper = row(parents.map(relBox), 0);
  const lower = row(children.map(relBox), yLower);
  const width = Math.max(rowWidth(upper), rowWidth(middle), rowWidth(lower));
  for (const boxes of [upper, middle, lower]) {
    const shift = (width - rowWidth(boxes)) / 2;
    for (const box of boxes) box.x += shift;
  }
  const self = middle.find((box) => box.cls === 'self')!;
  const lines: string[] = [];
  const bar = (y: number, xs: number[]) => {
    if (xs.length > 1) lines.push(`M${Math.min(...xs)} ${y}H${Math.max(...xs)}`);
  };
  if (upper.length) {
    const kids = middle.filter((box) => !spouseIds.has(box.id));
    const barY = H + (ROW - H) / 2;
    const parentX = (center(upper[0]) + center(upper[upper.length - 1])) / 2;
    if (upper.length > 1) lines.push(`M${upper[0].x + upper[0].w} ${H / 2}H${upper[upper.length - 1].x}`);
    lines.push(`M${parentX} ${upper.length > 1 ? H / 2 : H}V${barY}`);
    bar(barY, [parentX, ...kids.map(center)]);
    for (const box of kids) lines.push(`M${center(box)} ${barY}V${box.y}`);
  }
  for (const spouse of middle.filter((box) => spouseIds.has(box.id))) {
    const y = spouse.y + H / 2;
    lines.push(`M${self.x + self.w} ${y - 2}H${spouse.x}M${self.x + self.w} ${y + 2}H${spouse.x}`);
  }
  if (lower.length) {
    const barY = yLower - (ROW - H) / 2;
    const fromX = spouses.length ? self.x + self.w + GAP / 2 : center(self);
    lines.push(`M${fromX} ${spouses.length ? self.y + H / 2 + 2 : self.y + H}V${barY}`);
    bar(barY, [fromX, ...lower.map(center)]);
    for (const box of lower) lines.push(`M${center(box)} ${barY}V${box.y}`);
  }
  const boxes = [...upper, ...middle, ...lower].map((box) => `<g class="fam-box ${box.cls}"${box.cls === 'self' ? '' : ` data-rel="${esc(box.id)}"`}><title>${esc(box.title)}</title>`
    + `<rect x="${box.x}" y="${box.y}" width="${box.w}" height="${H}" rx="5"/><text x="${center(box)}" y="${box.y + 16}" text-anchor="middle">${esc(box.name)}</text></g>`);
  const height = (lower.length ? yLower : yMiddle) + H;
  return `<svg class="bg-family" width="${width + 2}" height="${height + 2}" viewBox="-1 -1 ${width + 2} ${height + 2}"><path class="fam-line" d="${lines.join('')}"/>${boxes.join('')}</svg>`;
}
