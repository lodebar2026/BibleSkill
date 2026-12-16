/**
 * 时间轴：圣经时代的分期色带与本段事件。年代有争议的时代（如出埃及的早期说、晚期说）互相重叠，分到不同的行上下错开。
 * 默认以本段带年代的事件为中心（左右各留几百年），「全部时代」看全部；滚轮横向缩放，拖动平移。
 * 事件有确定年代的画 ▲，有起止的画横条；悬停显示标题与年代，点击设为焦点。公开数据没有年代，只显示提示。
 */
import type { BgEra, BgEvent } from '@bs/core/background';
import { esc } from '../dom.js';
import { getPref, setPref } from '../prefs.js';
import { bindGestures } from './gestures.js';
import { bg, onBg } from './store.js';

const LANE_H = 15;
const EVENT_H = 22;
const AXIS_H = 14;
const ALL_KEY = 'bs-bg-timeline-all';

const yearLabel = (year: number) => (year < 0 ? `前${-year}` : `${year}`);

function lanes(eras: BgEra[]): Array<BgEra & { lane: number }> {
  const ends: number[] = [];
  return [...eras].sort((a, b) => a.start - b.start || b.end - a.end).map((era) => {
    let lane = ends.findIndex((end) => end <= era.start);
    if (lane < 0) lane = ends.length;
    ends[lane] = era.end;
    return { ...era, lane };
  });
}

const HUES = [28, 200, 120, 280, 350, 60, 170, 240];

export class Timeline {
  private readonly svg: SVGSVGElement;
  private readonly note: HTMLElement;
  private readonly allButton: HTMLButtonElement;
  private domain: [number, number] = [-2200, 100];
  private domainKey: string | null = null;
  private all = getPref(ALL_KEY) === '1';

  constructor(private readonly host: HTMLElement) {
    host.innerHTML = '<div class="bg-tl-head"><span class="muted small">时间轴</span><span class="spacer"></span><button type="button" class="link small" data-tl-all></button></div>'
      + '<svg class="bg-tl-svg"></svg><div class="bg-tl-note muted small" hidden></div>';
    this.svg = host.querySelector('svg')!;
    this.note = host.querySelector('.bg-tl-note')!;
    this.allButton = host.querySelector('[data-tl-all]')!;
    this.allButton.addEventListener('click', () => {
      this.all = !this.all;
      setPref(ALL_KEY, this.all ? '1' : '');
      this.domainKey = null;
      this.render();
    });
    this.bindPointer();
    onBg((what) => {
      // 悬停只换类名，不换节点（重画会让点击落空）
      if (what === 'hover') {
        for (const el of this.svg.querySelectorAll<SVGElement>('[data-event]')) el.classList.toggle('hover', el.dataset.event === bg.hover);
        return;
      }
      if (what === 'data') this.domainKey = null;
      this.render();
    });
    new ResizeObserver(() => this.render()).observe(host);
  }

  private dated(): Array<BgEvent & { date: NonNullable<BgEvent['date']> }> {
    return (bg.result?.events ?? []).filter((event): event is BgEvent & { date: NonNullable<BgEvent['date']> } => Boolean(event.date));
  }

  /** 本段事件所在的时代合起来的范围；没有带年代的事件时看全部。 */
  private defaultDomain(): [number, number] {
    const eras = bg.result?.eras ?? [];
    const allDomain: [number, number] = eras.length ? [Math.min(...eras.map((era) => era.start)), Math.max(...eras.map((era) => era.end))] : [-2200, 100];
    const dated = this.dated();
    if (this.all || dated.length === 0) return allDomain;
    // 时代分期有好几套（考古分期、圣经时期）互相套着，按时代扩会扩到几千年；只以本段事件为中心，左右各留几百年看得出所在时代
    const lo = Math.min(...dated.map((event) => event.date.start));
    const hi = Math.max(...dated.map((event) => event.date.end));
    const pad = Math.max(250, (hi - lo) * 0.5);
    return [lo - pad, hi + pad];
  }

  private x(year: number): number {
    const [a, b] = this.domain;
    return ((year - a) / (b - a)) * this.svg.clientWidth;
  }

  private bindPointer(): void {
    let drag: { x: number; domain: [number, number] } | null = null;
    // 捏合、滚轮按光标处缩放，触控板横滑平移；竖滑留给面板滚动（见 gestures.ts）
    bindGestures(this.svg, {
      horizontalOnly: true,
      zoom: (factor, at) => {
        const [a, b] = this.domain;
        const ratio = at.x / (this.svg.clientWidth || 1);
        const year = a + ratio * (b - a);
        const span = Math.max(10, Math.min(6000, (b - a) / factor));
        this.domain = [year - span * ratio, year + span * (1 - ratio)];
        this.render();
      },
      pan: (dx) => {
        const [a, b] = this.domain;
        const shift = (dx / (this.svg.clientWidth || 1)) * (b - a);
        this.domain = [a - shift, b - shift];
        this.render();
      },
      onPinchStart: () => { drag = null; },
    });
    this.svg.addEventListener('pointerdown', (event) => {
      if ((event.target as Element).closest('[data-event]') || !event.isPrimary) return;
      drag = { x: event.clientX, domain: this.domain };
      this.svg.setPointerCapture(event.pointerId);
    });
    this.svg.addEventListener('pointermove', (event) => {
      if (!drag) return;
      const [a, b] = drag.domain;
      const shift = ((event.clientX - drag.x) / this.svg.clientWidth) * (b - a);
      this.domain = [a - shift, b - shift];
      this.render();
    });
    this.svg.addEventListener('pointerup', () => { drag = null; });
    this.svg.addEventListener('click', (event) => {
      const id = (event.target as Element).closest<SVGElement>('[data-event]')?.dataset.event;
      if (id) bg.setFocus(bg.focus === id ? null : id);
    });
    this.svg.addEventListener('pointerover', (event) => {
      bg.setHover((event.target as Element).closest<SVGElement>('[data-event]')?.dataset.event ?? null);
    });
    this.svg.addEventListener('pointerleave', () => bg.setHover(null));
  }

  private ticks(): string {
    const [a, b] = this.domain;
    const width = this.svg.clientWidth;
    const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000].find((item) => ((b - a) / item) * 60 <= width) ?? 1000;
    let out = '';
    for (let year = Math.ceil(a / step) * step; year <= b; year += step) {
      const x = this.x(year).toFixed(1);
      out += `<line class="tl-tick" x1="${x}" x2="${x}" y1="0" y2="4"/><text class="tl-year" x="${x}" y="${AXIS_H - 2}" text-anchor="middle">${yearLabel(year)}</text>`;
    }
    return out;
  }

  render(): void {
    const result = bg.result;
    const noData = !result || result.source !== 'ext' || result.eras.length === 0;
    this.note.hidden = !noData;
    this.svg.style.display = noData ? 'none' : '';
    this.allButton.hidden = noData;
    this.allButton.textContent = this.all ? '本段时代' : '全部时代';
    if (noData) {
      this.note.textContent = bg.loading ? '载入中…' : result?.source === 'ext' ? '本段没有年代资料' : '时间轴需要扩展数据（公开数据没有年代）';
      return;
    }
    const width = this.svg.clientWidth;
    if (!width) return;
    const key = `${bg.range?.start}-${this.all}`;
    if (key !== this.domainKey) {
      this.domainKey = key;
      this.domain = this.defaultDomain();
    }
    // 只给可视范围内的时代分行，免得范围外的时代占出空行
    const [from, to] = this.domain;
    const laid = lanes(result.eras.filter((era) => era.end > from && era.start < to));
    const laneCount = Math.max(1, ...laid.map((era) => era.lane + 1));
    const eventsTop = AXIS_H + laneCount * LANE_H + 4;
    this.svg.setAttribute('height', String(eventsTop + EVENT_H));
    const groups = [...new Set(result.eras.map((era) => era.group || era.title))];
    const parts: string[] = [this.ticks()];
    for (const era of laid) {
      const x0 = Math.max(-2, this.x(era.start));
      const x1 = Math.min(width + 2, this.x(era.end));
      if (x1 <= 0 || x0 >= width) continue;
      const hue = HUES[groups.indexOf(era.group || era.title) % HUES.length];
      const y = AXIS_H + era.lane * LANE_H;
      const label = x1 - x0 > [...era.title].length * 11 + 6 ? `<text class="tl-era-t" x="${((x0 + x1) / 2).toFixed(1)}" y="${y + 11}" text-anchor="middle">${esc(era.title)}</text>` : '';
      parts.push(`<g class="tl-era"><title>${esc(era.title)}（${yearLabel(era.start)}–${yearLabel(era.end)}）</title><rect x="${x0.toFixed(1)}" y="${y}" width="${(x1 - x0).toFixed(1)}" height="${LANE_H - 2}" rx="2" style="--h:${hue}"/>${label}</g>`);
    }
    for (const event of this.dated()) {
      const cls = ['tl-ev', bg.isRelated(event.id) ? '' : 'dim', bg.focus === event.id ? 'focus' : '', bg.hover === event.id ? 'hover' : '', bg.inSelected(event.id) ? 'sel' : ''].filter(Boolean).join(' ');
      const tip = `<title>${esc(event.title)}（${esc(event.date.label || yearLabel(event.date.start))}）</title>`;
      const y = eventsTop + 4;
      if (event.date.end > event.date.start) {
        const x0 = this.x(event.date.start);
        const x1 = Math.max(x0 + 4, this.x(event.date.end));
        parts.push(`<g data-event="${esc(event.id)}" class="${cls}">${tip}<rect x="${x0.toFixed(1)}" y="${y + 3}" width="${(x1 - x0).toFixed(1)}" height="7" rx="3"/></g>`);
      } else {
        const x = this.x(event.date.start);
        parts.push(`<g data-event="${esc(event.id)}" class="${cls}">${tip}<path d="M${(x - 6).toFixed(1)} ${y + 13}L${x.toFixed(1)} ${y + 2}L${(x + 6).toFixed(1)} ${y + 13}Z"/></g>`);
      }
    }
    if (this.dated().length === 0) parts.push(`<text class="tl-year" x="8" y="${eventsTop + 14}">本段事件没有年代</text>`);
    this.svg.innerHTML = parts.join('');
  }
}
