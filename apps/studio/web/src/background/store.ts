/**
 * 「背景」的数据与三种状态，地图、时间轴、右侧「背景」页、经文专名共用：
 * - 数据：当前范围的地点、人物、事件、年代（/api/background），只在地图或「背景」页打开时才取（active）；
 * - 选中节：跟着现有的选中子句走（state.select），本节相关的项加环、加边线；
 * - 焦点：同一时间只有一个（地点、人物或事件），相关的正常显示、其余淡化；Esc 取消；
 * - 悬停：鼠标所在的项，各处一起浅色高亮。
 * 变化时发 bs:bg 事件，detail.what 为 data | focus | hover | select | active。
 */
import { relatedIds, type BackgroundResult, type BgEvent, type BgPerson, type BgPlace } from '@bs/core/background';
import { api } from '../api.js';
import { state } from '../state.js';

export type BgWhat = 'data' | 'focus' | 'hover' | 'select' | 'active';
export type BgKind = 'place' | 'person' | 'event';
export type BgItem = { kind: 'place'; item: BgPlace } | { kind: 'person'; item: BgPerson } | { kind: 'event'; item: BgEvent };

const emit = (what: BgWhat) => dispatchEvent(new CustomEvent('bs:bg', { detail: { what } }));

export function onBg(listener: (what: BgWhat) => void): void {
  addEventListener('bs:bg', (event) => listener((event as CustomEvent<{ what: BgWhat }>).detail.what));
}

class BgStore {
  result: BackgroundResult | null = null;
  loading = false;
  error: string | null = null;
  focus: string | null = null;
  hover: string | null = null;
  /** 地图开着、「背景」页显示着：各自登记，有一个就算打开。 */
  private readonly users = new Set<string>();
  private key: string | null = null;
  private ticket = 0;
  private related: Set<string> | null = null;

  get active(): boolean {
    return this.users.size > 0;
  }

  setActive(user: string, on: boolean): void {
    const before = this.active;
    if (on) this.users.add(user); else this.users.delete(user);
    if (before !== this.active) {
      document.body.classList.toggle('bg-on', this.active);
      emit('active');
    }
    if (this.active) void this.ensure();
  }

  get range(): { start: number; end: number } | null {
    return state.data ? { start: state.data.startBcv, end: state.data.endBcv } : null;
  }

  /** 选中子句所在的节。 */
  get selectedBcv(): number | null {
    return state.selected ? Number(state.selected.match(/^\d+/)![0]) : null;
  }

  async ensure(refresh = false): Promise<void> {
    const range = this.range;
    if (!range) return;
    const key = `${range.start}-${range.end}`;
    if (!refresh && key === this.key) return;
    this.key = key;
    const ticket = ++this.ticket;
    this.loading = true;
    this.error = null;
    this.result = null;
    this.focus = null;
    this.related = null;
    this.hover = null;
    emit('data');
    try {
      const result = await api<BackgroundResult>(`/api/background?start=${range.start}&end=${range.end}${refresh ? '&refresh=1' : ''}`);
      if (ticket !== this.ticket) return;
      this.result = result;
    } catch (error) {
      if (ticket !== this.ticket) return;
      this.error = (error as Error).message;
    }
    this.loading = false;
    emit('data');
  }

  /** 换了范围：作废旧数据，打开着就重取。 */
  reset(): void {
    this.key = null;
    this.result = null;
    this.focus = null;
    this.related = null;
    if (this.active) void this.ensure(); else emit('data');
  }

  find(id: string): BgItem | undefined {
    const result = this.result;
    if (!result) return undefined;
    const place = result.places.find((item) => item.id === id);
    if (place) return { kind: 'place', item: place };
    const person = result.people.find((item) => item.id === id);
    if (person) return { kind: 'person', item: person };
    const event = result.events.find((item) => item.id === id);
    return event ? { kind: 'event', item: event } : undefined;
  }

  name(id: string): string {
    const found = this.find(id);
    if (!found) return id.replace(/^[#@]/, '').split('@')[0];
    return found.kind === 'event' ? found.item.title : found.item.name;
  }

  /** 这一项在本段出现的节：地点、人物取 verses；事件取 verses，没有时取范围内的经文。 */
  verses(id: string): number[] {
    const found = this.find(id);
    if (!found) return [];
    if (found.kind !== 'event' || found.item.verses.length) return found.item.verses;
    return [];
  }

  /** 这一项与选中节有关：地点、人物出现在本节；事件的经文包含本节。 */
  inSelected(id: string): boolean {
    const bcv = this.selectedBcv;
    if (!bcv) return false;
    const found = this.find(id);
    if (!found) return false;
    if (found.kind === 'event') return found.item.refs.some((span) => span.start <= bcv && bcv <= span.end);
    return found.item.verses.includes(bcv);
  }

  setFocus(id: string | null): void {
    if (this.focus === id) return;
    this.focus = id;
    this.related = id && this.result ? relatedIds(this.result, id) : null;
    emit('focus');
  }

  /** 有焦点时：这一项与焦点相关（含焦点自己）；没有焦点时都算相关。 */
  isRelated(id: string): boolean {
    return !this.related || this.related.has(id);
  }

  setHover(id: string | null): void {
    if (this.hover === id) return;
    this.hover = id;
    emit('hover');
  }
}

export const bg = new BgStore();

/** 跳到经文某节：打开、选中这节的第一个子句，滚到那里，并让 id 对应的专名词闪一下。 */
export function jumpTo(bcv: number, id?: string): void {
  dispatchEvent(new CustomEvent('bs:open-verse', { detail: { bcv } }));
  dispatchEvent(new CustomEvent('bs:bg-flash', { detail: { bcv, id } }));
}

export function setupBgStore(): void {
  addEventListener('bs:range', () => bg.reset());
  state.on('select', () => emit('select'));
  addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !bg.focus) return;
    const target = event.target as Element | null;
    if (target?.closest?.('input, textarea, dialog[open]')) return;
    bg.setFocus(null);
  });
}
