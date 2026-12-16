/**
 * 「背景」页的人物：卡片按在本段首次出现的先后排，写名字、一行身份、本段几节。
 * 点卡片设为焦点并展开：简介（出处可点）、身份（各带出处）、小家谱（family.ts）。
 * 点家谱里的亲属：卡片换成这位亲属（本段也出现的就同时设为焦点），上方出现「← 约瑟」返回链。
 */
import type { BgEntity, BgPerson } from '@bs/core/background';
import { api } from '../api.js';
import { esc } from '../dom.js';
import { familySvg } from './family.js';
import { cleanHtml, spanLabel, verseChips } from './html.js';
import { bg } from './store.js';

type Loaded = BgEntity | { error: string } | null;

const entities = new Map<string, Loaded>();
/** 展开卡片里看过的人（第一个是焦点人物）。 */
let trail: string[] = [];
let allSiblings = false;
let rerender: () => void = () => {};

const firstVerse = (person: BgPerson) => (person.verses.length ? Math.min(...person.verses) : Infinity);

function load(id: string): Loaded {
  if (entities.has(id)) return entities.get(id)!;
  entities.set(id, null);
  const range = bg.range;
  void api<BgEntity | { error: string }>(`/api/background/entity?id=${encodeURIComponent(id)}${range ? `&start=${range.start}&end=${range.end}` : ''}`)
    .catch((error: Error) => ({ error: error.message }))
    .then((entity) => {
      entities.set(id, entity);
      rerender();
    });
  return null;
}

/** 焦点换了（不是从家谱点过去的）：返回链从焦点重新开始。 */
let syncedFocus: string | null = null;

export function syncTrail(): void {
  if (bg.focus === syncedFocus) return;
  syncedFocus = bg.focus;
  if (!bg.focus || bg.find(bg.focus)?.kind !== 'person') {
    trail = [];
    return;
  }
  if (trail[trail.length - 1] !== bg.focus) trail = [bg.focus];
}

export function resetPeople(): void {
  entities.clear();
  trail = [];
  syncedFocus = null;
  allSiblings = false;
}

function detail(id: string): string {
  const entity = load(id);
  if (!entity) return '<p class="muted small">载入中…</p>';
  if ('error' in entity && !('family' in entity)) return `<p class="error small">${esc(entity.error)}</p>`;
  const full = entity as BgEntity;
  const roles = full.roles.map((role) => `<li><b>${esc(role.title)}</b>${role.description ? ` <span class="muted">${esc(role.description)}</span>` : ''} `
    + role.refs.slice(0, 4).map((span) => `<button type="button" class="bg-vchip" data-jump="${span.start}">${esc(spanLabel(span))}</button>`).join('') + '</li>').join('');
  const tree = familySvg(full, allSiblings);
  return `<div class="bg-desc">${cleanHtml(full.description) || '<p class="muted">没有简介。</p>'}</div>`
    + (roles ? `<div class="bg-sub">身份</div><ul class="bg-roles">${roles}</ul>` : '')
    + (tree ? `<div class="bg-sub">家谱 <span class="muted small">实线框：本段也出现</span></div><div class="bg-family-wrap">${tree}</div>` : '');
}

function card(person: BgPerson): string {
  // 展开的是返回链里最后一个本段人物的卡片（从家谱点到本段以外的亲属时，仍在原卡片里看）
  const open = [...trail].reverse().find((id) => bg.find(id)) === person.id;
  const viewing = open ? trail[trail.length - 1] : person.id;
  const cls = ['bg-card', 'bg-k-person', bg.inSelected(person.id) ? 'sel' : '', bg.isRelated(person.id) ? '' : 'dim', open ? 'open' : '', bg.hover === person.id ? 'hover' : ''].filter(Boolean).join(' ');
  const head = `<div class="bg-card-head"><b>${esc(person.name)}</b>${person.qualifier ? ` <span class="muted small">${esc(person.qualifier)}</span>` : ''}`
    + `<span class="spacer"></span><span class="muted small">${person.verses.length ? `${person.verses.length} 节` : ''}</span></div>`
    + (person.summary ? `<div class="bg-card-sum small">${esc(person.summary)}</div>` : '');
  if (!open) return `<article class="${cls}" data-item="${esc(person.id)}" data-ent="${esc(person.id)}">${head}</article>`;
  const back = trail.length > 1 ? `<button type="button" class="link small" data-trail-back>← ${esc(bg.name(trail[trail.length - 2]) || nameOf(trail[trail.length - 2]))}</button>` : '';
  const other = viewing !== person.id ? `<div class="bg-card-head"><b>${esc(nameOf(viewing))}</b></div>` : '';
  return `<article class="${cls}" data-item="${esc(person.id)}" data-ent-self data-ent-owner="${esc(viewing)}">${back ? `<div>${back}</div>` : ''}${other || head}`
    + `${viewing === person.id && person.verses.length ? `<div class="bg-row"><span class="muted small">本段</span>${verseChips(person.verses)}</div>` : ''}${detail(viewing)}</article>`;
}

function nameOf(id: string): string {
  const entity = entities.get(id);
  if (entity && 'name' in entity && entity.name) return entity.name;
  for (const loaded of entities.values()) {
    const rel = loaded && 'family' in loaded ? loaded.family.find((item) => item.id === id) : undefined;
    if (rel) return rel.name;
  }
  return bg.name(id);
}

export function peopleHtml(onChange: () => void): string {
  rerender = onChange;
  const people = [...(bg.result?.people ?? [])].sort((a, b) => firstVerse(a) - firstVerse(b));
  if (!people.length) return '<p class="muted small">本段没有标注的人物。</p>';
  return people.map(card).join('');
}

/** 家谱、返回链的点击（在面板上统一绑定一次）。 */
export function bindPeople(root: HTMLElement): void {
  root.addEventListener('click', (event) => {
    const target = event.target as Element;
    if (target.closest('[data-trail-back]')) {
      trail.pop();
      const last = trail[trail.length - 1];
      if (bg.find(last)) bg.setFocus(last);
      rerender();
      return;
    }
    const rel = target.closest<SVGElement>('[data-rel]')?.dataset.rel;
    if (!rel) return;
    if (rel === '+') {
      allSiblings = true;
    } else {
      allSiblings = false;
      trail.push(rel);
      if (bg.find(rel)) {
        bg.setFocus(rel);
        // setFocus 触发 syncTrail：trail 末尾已是 rel，保留返回链
      }
    }
    rerender();
  });
}
