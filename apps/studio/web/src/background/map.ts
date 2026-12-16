/**
 * 地图：SVG，Web Mercator 投影。底图（basemap.ts）放在按视图缩放的 <g> 里；地点、名称、路线每次按屏幕坐标重画（几十个点，很快）。
 * - 换范围时自动框住全部有坐标的地点；滚轮以光标为中心缩放、拖动平移、双击放大，+ / − 与「全部」按钮；
 * - 城镇画点、地区画半透明矩形，推测位置虚线；名称贪心避让（重要的先放，压住别人的就不显示，悬停时总显示）；
 * - 选中节涉及的地点加一圈环；有焦点时不相关的淡化；焦点是人物时按事件先后连出路线；
 * - 点地点设为焦点并在旁边弹出小卡。
 */
import { routeOf, type BgPlace } from '@bs/core/background';
import { esc } from '../dom.js';
import { basemapSvg, loadBasemap, mercX, mercY } from './basemap.js';
import { bindGestures } from './gestures.js';
import { bindLinks, cleanHtml, entityChip, verseChips } from './html.js';
import { bg, onBg } from './store.js';

type View = { k: number; tx: number; ty: number };
type Pt = { x: number; y: number };

const MIN_K = 2;
const MAX_K = 2000;

export class MapView {
  private readonly svg: SVGSVGElement;
  private readonly world: SVGGElement;
  private readonly overlay: SVGGElement;
  private readonly pop: HTMLElement;
  private readonly note: HTMLElement;
  private view: View = { k: 20, tx: 0, ty: 0 };
  private fittedKey: string | null = null;
  private popId: string | null = null;
  /** 底图范围（经, 纬, 经, 纬）：视野不出这个框，没有底图时不限 */
  private bounds: [number, number, number, number] | null = null;

  constructor(private readonly host: HTMLElement) {
    host.innerHTML = '<svg class="bg-map-svg"><defs><marker id="bgArrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z"/></marker></defs><g class="bm"></g><g class="ov"></g></svg>'
      + '<div class="bg-map-note" hidden></div><div class="bg-pop" hidden></div>';
    this.svg = host.querySelector('svg')!;
    this.world = host.querySelector('g.bm')!;
    this.overlay = host.querySelector('g.ov')!;
    this.pop = host.querySelector('.bg-pop')!;
    this.note = host.querySelector('.bg-map-note')!;
    void basemapSvg().then((svg) => { this.world.innerHTML = svg; });
    void loadBasemap().then((map) => {
      this.bounds = map?.bounds ?? null;
      this.render();
    });
    bindLinks(this.pop, () => this.popId ?? undefined);
    this.bindPointer();
    onBg((what) => {
      // 悬停只改类名与半径，不换节点：重画会把按下的节点换掉，点击就丢了
      if (what === 'hover') return this.markHover();
      if (what === 'data') this.fittedKey = null;
      if (what === 'focus' && this.popId && this.popId !== bg.focus) this.closePop();
      this.render();
    });
    new ResizeObserver(() => this.render()).observe(host);
  }

  private get size(): { w: number; h: number } {
    return { w: this.host.clientWidth, h: this.host.clientHeight };
  }

  private toScreen(lon: number, lat: number): Pt {
    return { x: mercX(lon) * this.view.k + this.view.tx, y: mercY(lat) * this.view.k + this.view.ty };
  }

  private located(): BgPlace[] {
    return (bg.result?.places ?? []).filter((place) => place.lat !== undefined || place.bbox);
  }

  private centerOf(place: BgPlace): { lon: number; lat: number } {
    if (place.lat !== undefined && place.lon !== undefined) return { lon: place.lon, lat: place.lat };
    const [w, s, e, n] = place.bbox!;
    return { lon: (w + e) / 2, lat: (s + n) / 2 };
  }

  /** 框住这些地点（地区按范围），留边距。 */
  fit(places = this.located()): void {
    const { w, h } = this.size;
    if (!w || !h) return;
    if (places.length === 0) {
      this.fitBox(30, 25, 40, 36);
      return;
    }
    let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const place of places) {
      const boxes = place.bbox && (place.lat === undefined || place.verses.length) ? [place.bbox] : [];
      const c = this.centerOf(place);
      for (const [a, b, c2, d] of [...boxes, [c.lon, c.lat, c.lon, c.lat]]) {
        west = Math.min(west, a); south = Math.min(south, b); east = Math.max(east, c2); north = Math.max(north, d);
      }
    }
    // 只有一两个点时别放得太大
    const pad = 0.8;
    if (east - west < pad) { west -= pad / 2; east += pad / 2; }
    if (north - south < pad) { south -= pad / 2; north += pad / 2; }
    this.fitBox(west, south, east, north);
  }

  private fitBox(west: number, south: number, east: number, north: number): void {
    const { w, h } = this.size;
    const x0 = mercX(west);
    const x1 = mercX(east);
    const y0 = mercY(north);
    const y1 = mercY(south);
    // 名称写在点的右边：左右各留 90px，内容往左挪 30px
    const k = Math.max(this.minK(), Math.min(MAX_K, Math.min((w - 180) / (x1 - x0), (h - 60) / (y1 - y0))));
    this.view = { k, tx: w / 2 - 30 - ((x0 + x1) / 2) * k, ty: h / 2 - ((y0 + y1) / 2) * k };
    this.render();
  }

  zoom(factor: number, at?: Pt): void {
    const { w, h } = this.size;
    const p = at ?? { x: w / 2, y: h / 2 };
    const k = Math.max(this.minK(), Math.min(MAX_K, this.view.k * factor));
    const f = k / this.view.k;
    this.view = { k, tx: p.x - (p.x - this.view.tx) * f, ty: p.y - (p.y - this.view.ty) * f };
    this.closePop();
    this.render();
  }

  /** 把地点移到视野里（不在视野时平移过去）。 */
  reveal(id: string): void {
    const place = bg.result?.places.find((item) => item.id === id);
    if (!place || (place.lat === undefined && !place.bbox)) return;
    const c = this.centerOf(place);
    const p = this.toScreen(c.lon, c.lat);
    const { w, h } = this.size;
    if (p.x < 40 || p.x > w - 40 || p.y < 40 || p.y > h - 40) {
      this.view = { ...this.view, tx: this.view.tx + w / 2 - p.x, ty: this.view.ty + h / 2 - p.y };
      this.render();
    }
  }

  private bindPointer(): void {
    let drag: { x: number; y: number; tx: number; ty: number; moved: boolean } | null = null;
    this.svg.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || !event.isPrimary) return;
      drag = { x: event.clientX, y: event.clientY, tx: this.view.tx, ty: this.view.ty, moved: false };
    });
    // 捏合、滚轮缩放，触控板双指滑动平移；触屏第二指按下时停掉单指拖动（见 gestures.ts）
    bindGestures(this.svg, {
      zoom: (factor, at) => this.zoom(factor, at),
      pan: (dx, dy) => {
        this.view = { ...this.view, tx: this.view.tx + dx, ty: this.view.ty + dy };
        this.render();
      },
      onPinchStart: () => {
        drag = null;
        this.svg.classList.remove('dragging');
      },
    });
    addEventListener('pointermove', (event) => {
      if (!drag) return;
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < 4) return;
      if (!drag.moved) this.svg.classList.add('dragging');
      drag.moved = true;
      this.view = { ...this.view, tx: drag.tx + dx, ty: drag.ty + dy };
      this.render();
    });
    addEventListener('pointerup', (event) => {
      if (!drag) return;
      const moved = drag.moved;
      drag = null;
      this.svg.classList.remove('dragging');
      if (moved) return;
      const id = (event.target as Element).closest?.<SVGElement>('[data-place]')?.dataset.place;
      if (id) {
        bg.setFocus(id);
        this.openPop(id);
      } else if ((event.target as Element).closest?.('svg') === this.svg) {
        this.closePop();
      }
    });
    this.svg.addEventListener('dblclick', (event) => {
      if ((event.target as Element).closest('[data-place]')) return;
      const rect = this.svg.getBoundingClientRect();
      this.zoom(2, { x: event.clientX - rect.left, y: event.clientY - rect.top });
    });
    this.svg.addEventListener('pointerover', (event) => {
      bg.setHover((event.target as Element).closest<SVGElement>('[data-place]')?.dataset.place ?? null);
    });
    this.svg.addEventListener('pointerleave', () => bg.setHover(null));
  }

  private openPop(id: string): void {
    const place = bg.result?.places.find((item) => item.id === id);
    if (!place) return;
    this.popId = id;
    const events = (bg.result?.events ?? []).filter((event) => event.placeIds.includes(id) && !bg.result!.events.some((child) => child.parentId === event.id));
    const people = [...new Set(events.flatMap((event) => event.personIds))];
    this.pop.dataset.entOwner = id;
    this.pop.innerHTML = `<header><b>${esc(place.name)}</b>${place.qualifier ? ` <span class="muted small">${esc(place.qualifier)}</span>` : ''}`
      + `${place.nameEn && place.nameEn !== place.name ? ` <span class="muted small">${esc(place.nameEn)}</span>` : ''}`
      + `${place.probable ? ' <span class="tag">位置推测</span>' : ''}<button type="button" class="link bg-pop-x" aria-label="关闭">×</button></header>`
      + `<div class="bg-desc">${cleanHtml(place.description) || '<p class="muted">没有简介。</p>'}</div>`
      + (place.verses.length ? `<div class="bg-row"><span class="muted small">本段</span>${verseChips(place.verses)}</div>` : '')
      + (people.length ? `<div class="bg-row"><span class="muted small">人物</span>${people.map(entityChip).join('')}</div>` : '')
      + (events.length ? `<div class="bg-row"><span class="muted small">事件</span>${events.map((event) => entityChip(event.id)).join('')}</div>` : '');
    this.pop.querySelector('.bg-pop-x')!.addEventListener('click', () => this.closePop());
    this.pop.hidden = false;
    this.render();
  }

  private closePop(): void {
    this.popId = null;
    this.pop.hidden = true;
  }

  private placePop(): void {
    if (!this.popId) return;
    const place = bg.result?.places.find((item) => item.id === this.popId);
    if (!place) return this.closePop();
    const c = this.centerOf(place);
    const p = this.toScreen(c.lon, c.lat);
    const { w, h } = this.size;
    const pw = this.pop.offsetWidth;
    const ph = this.pop.offsetHeight;
    const left = p.x + 14 + pw > w ? Math.max(4, p.x - 14 - pw) : p.x + 14;
    const top = Math.max(4, Math.min(h - ph - 4, p.y - ph / 2));
    Object.assign(this.pop.style, { left: `${left}px`, top: `${top}px` });
  }

  render(): void {
    const { w, h } = this.size;
    if (!w || !h) return;
    const result = bg.result;
    const key = result ? `${bg.range?.start}-${bg.range?.end}` : null;
    if (result && key !== this.fittedKey) {
      this.fittedKey = key;
      this.closePop();
      this.fit();
      return;
    }
    this.clampView();
    this.world.setAttribute('transform', `translate(${this.view.tx} ${this.view.ty}) scale(${this.view.k})`);
    const located = this.located();
    const unlocated = (result?.places ?? []).length - located.length;
    this.note.hidden = !result || (located.length > 0 && unlocated === 0);
    this.note.textContent = !result ? '' : located.length === 0 ? '本段没有可标注的地点' : `另有 ${unlocated} 个地点没有坐标，见「背景」页`;
    if (bg.loading) {
      this.note.hidden = false;
      this.note.textContent = '载入中…';
    }
    const parts: string[] = [];
    // 地区（矩形）先画，点在上面
    for (const place of located) {
      if (!place.bbox || (place.lat !== undefined && !place.verses.length)) continue;
      const [west, south, east, north] = place.bbox;
      const a = this.toScreen(west, north);
      const b = this.toScreen(east, south);
      parts.push(`<rect data-place="${esc(place.id)}" class="${this.cls(place, 'bg-region')}" x="${a.x.toFixed(1)}" y="${a.y.toFixed(1)}" width="${(b.x - a.x).toFixed(1)}" height="${(b.y - a.y).toFixed(1)}" rx="3"/>`);
    }
    parts.push(this.routeSvg());
    for (const place of located) {
      if (place.lat === undefined) continue;
      const p = this.toScreen(place.lon!, place.lat);
      if (bg.inSelected(place.id)) parts.push(`<circle class="bg-ring" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="10"/>`);
      parts.push(`<circle data-place="${esc(place.id)}" class="${this.cls(place, 'bg-pt')}" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${bg.hover === place.id || bg.focus === place.id ? 6.5 : 4.5}"/>`);
    }
    parts.push(this.labelsSvg(located));
    this.overlay.innerHTML = parts.join('');
    this.placePop();
  }

  /** 可看的范围：底图范围，再扩到包住本段全部地点（四周留 2°）。没有底图时不限。 */
  private extent(): [number, number, number, number] | null {
    if (!this.bounds) return null;
    let [west, south, east, north] = this.bounds;
    for (const place of this.located()) {
      const c = this.centerOf(place);
      const [a, b, c2, d] = place.bbox ?? [c.lon, c.lat, c.lon, c.lat];
      west = Math.min(west, a - 2); south = Math.min(south, b - 2); east = Math.max(east, c2 + 2); north = Math.max(north, d + 2);
    }
    return [west, south, east, north];
  }

  /** 最小缩放：视野刚好填满可看的范围。 */
  private minK(): number {
    const { w, h } = this.size;
    const extent = this.extent();
    if (!extent || !w || !h) return MIN_K;
    const [west, south, east, north] = extent;
    return Math.max(MIN_K, w / (mercX(east) - mercX(west)), h / (mercY(south) - mercY(north)));
  }

  /** 视野夹在可看的范围里，不露出范围外的空白。 */
  private clampView(): void {
    const extent = this.extent();
    if (!extent) return;
    const { w, h } = this.size;
    const [west, south, east, north] = extent;
    const k = Math.max(this.view.k, this.minK());
    const tx = Math.min(-mercX(west) * k, Math.max(w - mercX(east) * k, this.view.tx));
    const ty = Math.min(-mercY(north) * k, Math.max(h - mercY(south) * k, this.view.ty));
    this.view = { k, tx, ty };
  }

  private markHover(): void {
    for (const el of this.overlay.querySelectorAll<SVGElement>('[data-place]')) {
      const on = el.dataset.place === bg.hover;
      el.classList.toggle('hover', on);
      if (el.classList.contains('bg-pt')) el.setAttribute('r', on || bg.focus === el.dataset.place ? '6.5' : '4.5');
    }
  }

  private cls(place: BgPlace, base: string): string {
    return [base, place.probable ? 'probable' : '', place.verses.length ? '' : 'off-text', bg.isRelated(place.id) ? '' : 'dim',
      bg.focus === place.id ? 'focus' : '', bg.hover === place.id ? 'hover' : '', bg.inSelected(place.id) ? 'sel' : ''].filter(Boolean).join(' ');
  }

  private routeSvg(): string {
    if (!bg.focus || !bg.result || bg.find(bg.focus)?.kind !== 'person') return '';
    const ids = routeOf(bg.result, bg.focus);
    const pts = ids.map((id) => {
      const place = bg.result!.places.find((item) => item.id === id)!;
      const c = this.centerOf(place);
      return this.toScreen(c.lon, c.lat);
    });
    let out = '';
    for (let i = 1; i < pts.length; i += 1) {
      const [a, b] = [pts[i - 1], pts[i]];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len < 12) continue;
      // 两端各缩进一点，箭头不压在点上
      const ux = (b.x - a.x) / len;
      const uy = (b.y - a.y) / len;
      out += `<line class="bg-route" x1="${(a.x + ux * 7).toFixed(1)}" y1="${(a.y + uy * 7).toFixed(1)}" x2="${(b.x - ux * 8).toFixed(1)}" y2="${(b.y - uy * 8).toFixed(1)}" marker-end="url(#bgArrow)"/>`;
    }
    return out;
  }

  /** 名称避让：焦点、选中节、本段提到次数多的先放；和已放的重叠的也输出但带 collide（平时隐藏，悬停时显示，见 markHover）。 */
  private labelsSvg(places: BgPlace[]): string {
    const score = (place: BgPlace) => (bg.focus === place.id ? 1e5 : 0) + (bg.inSelected(place.id) ? 1e4 : 0)
      + (bg.isRelated(place.id) ? 1e3 : 0) + place.verses.length * 10 + (place.bbox && place.lat === undefined ? 5 : 0);
    const placed: Array<{ x0: number; y0: number; x1: number; y1: number }> = [];
    const out: string[] = [];
    const { w, h } = this.size;
    for (const place of [...places].sort((a, b) => score(b) - score(a))) {
      const c = this.centerOf(place);
      const p = this.toScreen(c.lon, c.lat);
      if (p.x < -50 || p.x > w + 50 || p.y < -20 || p.y > h + 20) continue;
      const width = [...place.name].length * 12.5 + 4;
      const region = place.lat === undefined;
      const x0 = region ? p.x - width / 2 : p.x + 8;
      const box = { x0, y0: p.y - 9, x1: x0 + width, y1: p.y + 9 };
      const collide = bg.focus !== place.id && placed.some((o) => box.x0 < o.x1 && box.x1 > o.x0 && box.y0 < o.y1 && box.y1 > o.y0);
      if (!collide) placed.push(box);
      out.push(`<text data-place="${esc(place.id)}" class="${this.cls(place, 'bg-label')}${region ? ' region' : ''}${collide ? ' collide' : ''}" x="${(region ? p.x : x0).toFixed(1)}" y="${(p.y + 4.5).toFixed(1)}"${region ? ' text-anchor="middle"' : ''}>${esc(place.name)}</text>`);
    }
    return out.join('');
  }
}
