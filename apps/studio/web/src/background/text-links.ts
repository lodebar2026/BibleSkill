/**
 * 经文专名与背景联动（地图或「背景」页打开时才有）：
 * - 原文词与有词级对照的译文（.zw 的 data-w 指向原文词）里的专名加虚下划线，地名、人名两种颜色；
 * - 悬停：地图、列表里对应项一起高亮；停 300 ms 弹出小卡（名称、一行简介、「在地图上看」「人物卡」「设为焦点」）；
 * - 焦点实体的词加底色；背景里点节号跳到经文时，对应的词闪一下。
 * 点词本身仍是原来的查词典、选子句，不改。
 */
import { $$, esc } from '../dom.js';
import { showTab } from '../tabs.js';
import { showOnMap } from './map-block.js';
import { bg, onBg } from './store.js';

const host = () => document.querySelector<HTMLElement>('#diagram');
const verseOfToken = (id: string) => Number(id.slice(1, 9));

let card: HTMLElement | null = null;
let showTimer = 0;
let hideTimer = 0;

function entityOf(el: HTMLElement): string | undefined {
  const tokens = bg.result?.tokens;
  if (!tokens) return undefined;
  if (el.classList.contains('zw')) return (el.dataset.w ?? '').split(' ').map((id) => tokens[id]).find(Boolean);
  return tokens[el.dataset.id ?? ''];
}

function decorate(): void {
  const root = host();
  if (!root) return;
  for (const el of $$('.bg-name', root)) {
    el.classList.remove('bg-name', 'bg-k-place', 'bg-k-person', 'bg-focus', 'bg-hover');
    delete el.dataset.bg;
  }
  if (!bg.active || !bg.result) return;
  for (const el of $$('.tok[data-id], .zw[data-w]', root)) {
    const id = entityOf(el);
    const found = id ? bg.find(id) : undefined;
    if (!id || !found || found.kind === 'event') continue;
    el.classList.add('bg-name', `bg-k-${found.kind}`);
    el.dataset.bg = id;
  }
  mark();
}

function mark(): void {
  const root = host();
  if (!root) return;
  for (const el of $$<HTMLElement>('.bg-name', root)) {
    el.classList.toggle('bg-focus', Boolean(bg.focus) && el.dataset.bg === bg.focus);
    el.classList.toggle('bg-hover', Boolean(bg.hover) && el.dataset.bg === bg.hover);
  }
}

function hideCard(): void {
  if (card) card.remove();
  card = null;
}

function showCard(el: HTMLElement): void {
  const id = el.dataset.bg!;
  const found = bg.find(id);
  if (!found || found.kind === 'event') return;
  hideCard();
  const item = found.item;
  const line = found.kind === 'person' ? found.item.summary : (new DOMParser().parseFromString(found.item.description, 'text/html').body.textContent ?? '').trim();
  const short = line.length > 90 ? `${line.slice(0, 88)}…` : line;
  const next = document.createElement('div');
  next.className = `bg-hover-card bg-k-${found.kind}`;
  next.innerHTML = `<b>${esc(item.name)}</b>${item.qualifier ? ` <span class="muted small">${esc(item.qualifier)}</span>` : ''}`
    + `${short ? `<p class="small">${esc(short)}</p>` : ''}<div class="bg-row">`
    + (found.kind === 'place' ? '<button type="button" data-act="map">在地图上看</button>' : '<button type="button" data-act="card">人物卡</button>')
    + '<button type="button" data-act="focus">设为焦点</button></div>';
  document.body.append(next);
  card = next;
  const rect = el.getBoundingClientRect();
  const left = Math.min(innerWidth - next.offsetWidth - 8, Math.max(8, rect.left));
  const top = rect.bottom + 6 + next.offsetHeight > innerHeight ? rect.top - next.offsetHeight - 6 : rect.bottom + 6;
  Object.assign(next.style, { left: `${left}px`, top: `${top}px` });
  next.addEventListener('pointerenter', () => clearTimeout(hideTimer));
  next.addEventListener('pointerleave', () => { hideTimer = window.setTimeout(hideCard, 200); });
  next.addEventListener('click', (event) => {
    const act = (event.target as Element).closest<HTMLElement>('[data-act]')?.dataset.act;
    if (!act) return;
    bg.setFocus(id);
    if (act === 'map') showOnMap(id);
    if (act === 'card') showTab('background');
    hideCard();
  });
}

/** 跳到经文后：滚到那一节，焦点实体的词闪一下。 */
function flash(bcv: number, id?: string): void {
  // 打开别的章要等经文挂好；同一章里只等一帧
  let tries = 0;
  const attempt = () => {
    const root = host();
    const verse = root?.querySelector<HTMLElement>(`#textCard .vn[data-bcv="${bcv}"]`);
    if (!root || !verse) {
      if (tries++ < 40) setTimeout(attempt, 100);
      return;
    }
    if (document.body.classList.contains('mode-read')) verse.scrollIntoView({ block: 'center', behavior: 'smooth' });
    if (!id) return;
    for (const el of $$<HTMLElement>('.bg-name', root)) {
      const word = el.dataset.id ?? (el.dataset.w ?? '').split(' ')[0];
      if (el.dataset.bg !== id || verseOfToken(word) !== bcv) continue;
      el.classList.toggle('bg-flash', false);
      void el.offsetWidth;
      el.classList.add('bg-flash');
    }
  };
  requestAnimationFrame(attempt);
}

export function setupTextLinks(): void {
  addEventListener('bs:diagram-mounted', decorate);
  onBg((what) => {
    if (what === 'data' || what === 'active') {
      decorate();
      hideCard();
    } else if (what === 'focus' || what === 'hover') {
      mark();
    }
  });
  addEventListener('bs:bg-flash', (event) => {
    const { bcv, id } = (event as CustomEvent<{ bcv: number; id?: string }>).detail;
    flash(bcv, id);
  });
  const root = host()!;
  root.addEventListener('pointerover', (event) => {
    const el = (event.target as Element).closest?.<HTMLElement>('.bg-name');
    if (!el) return;
    clearTimeout(hideTimer);
    clearTimeout(showTimer);
    bg.setHover(el.dataset.bg!);
    showTimer = window.setTimeout(() => showCard(el), 300);
  });
  root.addEventListener('pointerout', (event) => {
    const el = (event.target as Element).closest?.<HTMLElement>('.bg-name');
    if (!el || el.contains(event.relatedTarget as Node)) return;
    clearTimeout(showTimer);
    bg.setHover(null);
    hideTimer = window.setTimeout(hideCard, 200);
  });
  root.addEventListener('scroll', hideCard, { passive: true });
}
