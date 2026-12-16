/**
 * 背景简介 HTML 的清理与小部件：简介只保留段落、强调与经文链接（<a data-bcv="起-止">），其余标签只留文字。
 * 节号小标签（data-jump）与实体小标签（data-ent）的点击由 bindLinks 统一处理。
 */
import { bcvToLabel } from '@bs/core/ref';
import { esc } from '../dom.js';
import { bg, jumpTo } from './store.js';

const KEEP = new Set(['p', 'b', 'i', 'em', 'strong', 'br']);

function clean(node: Node, out: Node): void {
  for (const child of [...node.childNodes]) {
    if (child.nodeType === Node.TEXT_NODE) {
      out.appendChild(document.createTextNode(child.textContent ?? ''));
      continue;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) continue;
    const element = child as Element;
    const tag = element.tagName.toLowerCase();
    if (tag === 'script' || tag === 'style') continue;
    if (tag === 'a' && /^\d+-\d+$/.test(element.getAttribute('data-bcv') ?? '')) {
      const link = document.createElement('a');
      link.dataset.jump = element.getAttribute('data-bcv')!.split('-')[0];
      link.className = 'bg-ref';
      clean(element, link);
      out.appendChild(link);
      continue;
    }
    if (KEEP.has(tag)) {
      const copy = document.createElement(tag);
      clean(element, copy);
      out.appendChild(copy);
    } else {
      clean(element, out);
    }
  }
}

export function cleanHtml(html: string): string {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  const root = document.createElement('div');
  clean(parsed.body, root);
  return root.innerHTML;
}

/** 本段的「章:节」（同一卷书里省掉书名）。 */
export function verseLabel(bcv: number): string {
  return bcvToLabel(bcv).replace(/^\S+\s/, '');
}

export function verseChips(verses: number[], max = 12): string {
  const shown = verses.slice(0, max).map((bcv) => `<button type="button" class="bg-vchip" data-jump="${bcv}">${verseLabel(bcv)}</button>`).join('');
  return shown + (verses.length > max ? `<span class="muted small"> 等 ${verses.length} 节</span>` : '');
}

export function spanLabel(span: { start: number; end: number }): string {
  if (span.start === span.end) return bcvToLabel(span.start);
  const [a, b] = [bcvToLabel(span.start), bcvToLabel(span.end)];
  const [bookA, cvA] = a.split(' ');
  const [bookB, cvB] = b.split(' ');
  if (bookA !== bookB) return `${a} – ${b}`;
  const [chA] = cvA.split(':');
  const [chB, vB] = cvB.split(':');
  return `${bookA} ${cvA}-${chA === chB ? vB : cvB}`;
}

export function entityChip(id: string): string {
  const found = bg.find(id);
  const kind = found?.kind ?? 'person';
  return `<button type="button" class="bg-echip bg-k-${kind}" data-ent="${esc(id)}">${esc(bg.name(id))}</button>`;
}

/** 节号小标签跳到经文（让 flashId 对应的词闪一下），实体小标签设为焦点。 */
export function bindLinks(root: HTMLElement, flashId?: () => string | undefined): void {
  root.addEventListener('click', (event) => {
    // 嵌套的（地图小卡在「背景」页签里）内层已处理
    if (event.defaultPrevented) return;
    const target = event.target as Element;
    const jump = target.closest<HTMLElement>('[data-jump]');
    if (jump) {
      event.preventDefault();
      jumpTo(Number(jump.dataset.jump), flashId?.() ?? jump.closest<HTMLElement>('[data-ent-owner]')?.dataset.entOwner);
      return;
    }
    const ent = target.closest<HTMLElement>('[data-ent]');
    if (ent && !ent.closest('[data-ent-self]')) {
      event.preventDefault();
      bg.setFocus(ent.dataset.ent!);
    }
  });
}
