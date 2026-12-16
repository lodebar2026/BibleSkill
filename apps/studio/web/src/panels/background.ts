/**
 * 「背景」页：当前范围的地点、人物、事件与背景注释（数据见 background/store.ts）。
 * 顶部是焦点标签与地图块（地图、时间轴，见 background/map-block.ts），再下是提示（扩展不可用、范围截断）与四个可折叠小节，标题带数量，折叠状态记在界面偏好。
 * 选中节相关的项加左边线；有焦点时不相关的淡化，焦点项展开并滚到可见处；悬停时与地图、经文一起高亮。
 * 点地点：设为焦点，并在地图上显示（地图块折叠着就展开）。
 */
import type { BgPlace } from '@bs/core/background';
import { $, $$, esc } from '../dom.js';
import { getPref, setPref } from '../prefs.js';
import { state } from '../state.js';
import { currentTab } from '../tabs.js';
import { bindCommentary, commentaryConfigured, commentaryHtml } from '../background/commentary.js';
import { eventsHtml } from '../background/events.js';
import { mountFocusBar } from '../background/focus-bar.js';
import { bindLinks, verseChips } from '../background/html.js';
import { setupMapBlock, showOnMap } from '../background/map-block.js';
import { bindPeople, peopleHtml, resetPeople, syncTrail } from '../background/people.js';
import { bg, onBg } from '../background/store.js';

type Section = 'places' | 'people' | 'events' | 'commentary';
const TITLES: Record<Section, string> = { places: '地点', people: '人物', events: '事件', commentary: '背景注释' };
const DEFAULT_OPEN: Record<Section, boolean> = { places: true, people: true, events: true, commentary: false };

const panel = () => $('[data-panel="background"]');
const prefKey = (section: Section) => `bs-bg-open-${section}`;
const isOpen = (section: Section) => {
  const saved = getPref(prefKey(section));
  return saved === null ? DEFAULT_OPEN[section] : saved === '1';
};

function placeRow(place: BgPlace): string {
  const cls = ['bg-place', 'bg-k-place', bg.inSelected(place.id) ? 'sel' : '', bg.isRelated(place.id) ? '' : 'dim', bg.focus === place.id ? 'open' : '', bg.hover === place.id ? 'hover' : ''].filter(Boolean).join(' ');
  const noCoords = place.lat === undefined && !place.bbox;
  return `<li class="${cls}" data-item="${esc(place.id)}" data-place-row="${esc(place.id)}" data-ent-owner="${esc(place.id)}"><span class="bg-place-name">${esc(place.name)}</span>`
    + `${place.qualifier ? ` <span class="muted small">${esc(place.qualifier)}</span>` : ''}${place.probable ? ' <span class="tag">位置推测</span>' : ''}`
    + `${noCoords ? ' <span class="tag muted">无坐标</span>' : ''}<span class="spacer"></span>`
    + `${place.verses.length ? verseChips(place.verses, 4) : '<span class="muted small">事件相关</span>'}</li>`;
}

function placesHtml(): string {
  const places = bg.result?.places ?? [];
  if (!places.length) return '<p class="muted small">本段没有标注的地点。</p>';
  // 本段提到的在前（按首次出现），事件带出来的在后
  const first = (place: BgPlace) => (place.verses.length ? Math.min(...place.verses) : Infinity);
  return `<ul class="bg-places">${[...places].sort((a, b) => first(a) - first(b)).map(placeRow).join('')}</ul>`;
}

function count(section: Section): string {
  const result = bg.result;
  if (!result) return '';
  const n = section === 'places' ? result.places.length : section === 'people' ? result.people.length : section === 'events' ? result.events.length : -1;
  return n >= 0 ? ` <span class="muted small">${n}</span>` : '';
}

function body(section: Section): string {
  if (section === 'places') return placesHtml();
  if (section === 'people') return peopleHtml(render);
  if (section === 'events') return eventsHtml();
  return commentaryHtml(render);
}

function notice(): string {
  const result = bg.result;
  const notes: string[] = [];
  if (bg.error) notes.push(`取不到背景资料：${esc(bg.error)}`);
  if (result && !result.available) notes.push(`扩展不可用（${esc(result.reason ?? '原因不明')}），现在显示公开数据（英文）。`);
  if (result?.truncated) notes.push('范围太长，只取了前 200 节。');
  if (result?.source === 'none') notes.push('没有背景资料：数据库里没有公开专名数据（重建数据库时给 --step 会自动导入），也没有配置扩展。');
  return notes.map((note) => `<p class="bg-notice small">${note}</p>`).join('');
}

function render(): void {
  const root = panel();
  if (root.hidden && !bg.active) return;
  syncTrail();
  const scroll = root.scrollTop;
  const sections = (['places', 'people', 'events', 'commentary'] as Section[]).filter((section) => section !== 'commentary' || commentaryConfigured());
  const loading = bg.loading || (!bg.result && !bg.error);
  $('.bg-body', root).innerHTML = !state.data ? '<p class="muted small">先打开一段经文。</p>'
    : notice() + sections.map((section) => {
      const open = isOpen(section);
      return `<details class="bg-sect" data-sect="${section}"${open ? ' open' : ''}><summary>${TITLES[section]}${count(section)}</summary>`
        + `<div class="bg-sect-body">${!open ? '' : loading && section !== 'commentary' ? '<div class="bg-skeleton"></div><div class="bg-skeleton short"></div>' : body(section)}</div></details>`;
    }).join('');
  for (const details of $$<HTMLDetailsElement>('details[data-sect]', root)) {
    details.addEventListener('toggle', () => {
      const section = details.dataset.sect as Section;
      if (details.open === isOpen(section)) return;
      setPref(prefKey(section), details.open ? '1' : '0');
      render();
    });
  }
  bindCommentary(root);
  root.scrollTop = scroll;
}

/** 悬停只换类名，不重画。 */
function markHover(): void {
  for (const el of $$<HTMLElement>('[data-item]', panel())) el.classList.toggle('hover', el.dataset.item === bg.hover);
}

function scrollToFocus(): void {
  if (!bg.focus) return;
  const el = panel().querySelector<HTMLElement>(`[data-item="${CSS.escape(bg.focus)}"]`);
  el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

export function setupBackgroundPanel(): void {
  const root = panel();
  mountFocusBar($('.bg-focus-bar', root));
  setupMapBlock(root);
  bindLinks(root);
  bindPeople(root);
  root.addEventListener('click', (event) => {
    const target = event.target as Element;
    // 节号、实体小标签、卡片由 bindLinks 处理，家谱由 bindPeople 处理
    if (target.closest('[data-jump], [data-ent], [data-rel], [data-trail-back], button, a')) return;
    const placeRowEl = target.closest<HTMLElement>('[data-place-row]');
    if (placeRowEl) {
      bg.setFocus(placeRowEl.dataset.placeRow!);
      showOnMap(placeRowEl.dataset.placeRow!);
    }
  });
  root.addEventListener('pointerover', (event) => {
    // 地图块自己管悬停；这里再设会与它来回改写，重画触发新的 pointerover，死循环
    if ((event.target as Element).closest('.bg-map-block')) return;
    const item = (event.target as Element).closest<HTMLElement>('[data-item]');
    bg.setHover(item?.dataset.item ?? null);
  });
  root.addEventListener('pointerleave', () => bg.setHover(null));
  addEventListener('bs:tab', () => {
    const shown = currentTab() === 'background';
    bg.setActive('panel', shown);
    if (shown) render();
  });
  addEventListener('bs:range', () => resetPeople());
  onBg((what) => {
    if (what === 'hover') return markHover();
    render();
    if (what === 'focus') requestAnimationFrame(scrollToFocus);
  });
  state.on('server', render);
  render();
}
