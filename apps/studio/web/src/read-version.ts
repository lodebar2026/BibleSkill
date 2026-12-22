/**
 * 对照阅读里换译本：译文栏默认是本译，可换成扩展整章取的别的译本（config.json 的 comparison.chapter；没配就没有这个菜单）。
 *
 * - 点开菜单时各来源把这一章的译本一次取齐，列出有这一章的；换译本直接用取到的，不逐节去取。选了哪个记在界面偏好（prefs.ts），换章、重开都沿用。
 * - 只换译文栏里的字，原文栏不动。左右两栏时译文按那个译本自己的分段、诗行排；它没有分段信息时照原文栏的。本译的小标题不显示。
 * - 换上去的不是本译：没有词级对照，不能就地改译（quote.ts 看 shownVersion）。
 */
import type { ChapterEntry, ChapterPart } from '@bs/core/comparison-schema';
import { api } from './api.js';
import { $, $$, esc, toast } from './dom.js';
import { getPref, setPref } from './prefs.js';
import { state } from './state.js';

type Choice = { version: string; label: string; call: number };
type Verse = ChapterEntry['verses'][number];

const PREF = 'bs-read-version';

let choice: Choice | null = null;
/** 正在显示的别的译本；取不到、退回本译时为 null。 */
let shown: Choice | null = null;
/** 换掉的本译内容（元素 → 原来的子节点），换回时放回去；重新挂图后作废。 */
let ours = new Map<HTMLElement, Node[]>();
/** 为别的译本新加的元素（本译还没有译文的节）。 */
let added: HTMLElement[] = [];
/** 每次换译本、重新挂图加一；回来的译文不是最新一次的就丢掉。 */
let ticket = 0;
/** 取到的整章：`来源|首节|译本`；重新挂图、换译本时不再去取。 */
const chapters = new Map<string, ChapterEntry>();

const pop = () => $('#versionPop');

/** 译文栏现在显示的别的译本名；显示本译时为 null。 */
export const shownVersion = (): string | null => shown?.label ?? null;

function readChoice(): Choice | null {
  try {
    const saved = JSON.parse(getPref(PREF) ?? 'null') as Choice | null;
    return saved && typeof saved.version === 'string' && Number.isInteger(saved.call) ? saved : null;
  } catch {
    return null;
  }
}

function setShown(next: Choice | null): void {
  shown = next;
  document.body.classList.toggle('read-other', next !== null);
  $('#versionName').textContent = next?.label ?? '本译';
}

function restore(): void {
  for (const [el, nodes] of ours) el.replaceChildren(...nodes);
  added.forEach((el) => el.remove());
  ours = new Map();
  added = [];
}

/** 换掉一个译文元素的内容，本译的留着。 */
function swap(el: HTMLElement, html: string): void {
  if (!ours.has(el) && !added.includes(el)) ours.set(el, [...el.childNodes]);
  el.innerHTML = html;
}

function newTarget(className: string, id?: string): HTMLElement {
  const el = document.createElement('div');
  el.className = className;
  if (id) el.id = id;
  added.push(el);
  return el;
}

/** 当前范围里的各章：首末节。 */
function chapterSpans(): Array<{ start: number; end: number }> {
  const spans = new Map<number, { start: number; end: number }>();
  for (const { bcv } of state.data?.words ?? []) {
    const span = spans.get(Math.floor(bcv / 1000));
    if (span) span.end = Math.max(span.end, bcv); else spans.set(Math.floor(bcv / 1000), { start: bcv, end: bcv });
  }
  return [...spans.values()];
}

/** 一个来源的一章；不给 version 时把这个来源的译本全取来。 */
async function fetchChapter(call: number, span: { start: number; end: number }, version?: string): Promise<{ entries: ChapterEntry[]; error?: string }> {
  const keyOf = (code: string) => `${call}|${span.start}-${span.end}|${code}`;
  const cached = version ? chapters.get(keyOf(version)) : undefined;
  if (cached) return { entries: [cached] };
  const query = `start=${span.start}&end=${span.end}&call=${call}${version ? `&version=${encodeURIComponent(version)}` : ''}`;
  const part = await api<ChapterPart>(`/api/compare/chapter?${query}`).catch((error: Error) => ({ entries: [], error: error.message }));
  part.entries.filter((entry) => !entry.error).forEach((entry) => chapters.set(keyOf(entry.version), entry));
  return part;
}

const verseHtml = (verse: Verse | undefined) => (verse?.text ? esc(verse.text) : `<span class="other-missing">（${verse?.merged ? '并入上节' : '无'}）</span>`);

/** 逐节对照：每组（合译的几节在一组）的译文换成这几节的，多节时标节号。 */
function fillRows(verses: Map<number, Verse>): void {
  for (const row of $$<HTMLElement>('#rows .vrow')) {
    const group = $$<HTMLElement>('.vsrc .vn[data-bcv]', row).map((vn) => Number(vn.dataset.bcv));
    let target = row.querySelector<HTMLElement>('.vzh');
    if (!target) {
      target = newTarget('vzh trans');
      row.append(target);
    }
    swap(target, group.map((bcv) => `${group.length > 1 ? `<span class="vn">${bcv % 1000}</span>` : ''}${verseHtml(verses.get(bcv))}`).join(' '));
  }
}

/** 左右两栏：按译本自己的分段、诗行；没有分段信息时照原文栏的段首与诗行（节中的段首对不到译文里，不断）。 */
function fillColumns(verses: Map<number, Verse>, hasLayout: boolean): void {
  const source = $('#textCard #text');
  let target = document.querySelector<HTMLElement>('#textCard #trans');
  if (!target) {
    target = newTarget('trans', 'trans');
    source.after(target);
  }
  const startOf = (vn: HTMLElement): Verse['start'] => {
    if (hasLayout) return verses.get(Number(vn.dataset.bcv))?.start;
    if (vn.closest('.para')?.querySelector('.tok, .vn') === vn) return 'paragraph';
    return vn.previousElementSibling?.matches('.cl') ? 'line' : undefined;
  };
  let html = '';
  for (const vn of $$<HTMLElement>('.vn[data-bcv]', source)) {
    const bcv = Number(vn.dataset.bcv);
    const start = startOf(vn);
    if (!html || start === 'paragraph') html += `${html ? '</p>' : ''}<p class="para${start === 'line' ? ' lines' : ''}">`;
    else html += start === 'line' ? '<br>' : ' ';
    html += `<span class="vn" data-bcv="${bcv}">${bcv % 1000}</span>${verseHtml(verses.get(bcv))}`;
  }
  swap(target, `${html}</p>`);
}

/** 把选中的译本填进译文栏；选本译时恢复原样。 */
async function apply(): Promise<void> {
  const id = ++ticket;
  const item = choice;
  const spans = chapterSpans();
  const refit = () => dispatchEvent(new CustomEvent('bs:view'));
  if (!item || spans.length === 0 || !state.server?.comparison?.chapter || !document.querySelector('#textCard')) {
    restore();
    setShown(null);
    refit();
    return;
  }
  $('#versionName').textContent = `${item.label} 载入中…`;
  const parts = await Promise.all(spans.map((span) => fetchChapter(item.call, span, item.version)));
  if (id !== ticket) return;
  restore();
  const entries = parts.flatMap((part) => part.entries).filter((entry) => entry.version === item.version && !entry.error);
  if (entries.length === 0) {
    setShown(null);
    const reason = parts.flatMap((part) => [part.error, ...part.entries.map((entry) => entry.error)]).find(Boolean);
    toast(`${item.label}：${reason ?? '没有这一章'}，先显示本译`, 'error');
    refit();
    return;
  }
  const verses = new Map(entries.flatMap((entry) => entry.verses).map((verse) => [verse.bcv, verse]));
  fillRows(verses);
  fillColumns(verses, entries.every((entry) => entry.hasLayout));
  setShown(item);
  // 左右两栏按新的译文重新定宽
  refit();
}

function choose(next: Choice | null): void {
  setOpen(false);
  choice = next;
  setPref(PREF, JSON.stringify(next));
  void apply();
}

function setOpen(open: boolean): void {
  pop().hidden = !open;
  $('#versionBtn').setAttribute('aria-expanded', String(open));
}

/** 点开菜单：各来源一次取齐这一章的译本，先到先列，按 comparison.order 排。 */
async function openMenu(): Promise<void> {
  setOpen(true);
  const span = chapterSpans()[0];
  const order = state.server?.comparison?.order ?? [];
  const rank = (version: string) => (order.includes(version) ? order.indexOf(version) : order.length);
  const found: Choice[] = [];
  let waiting = span ? state.server?.comparison?.calls ?? 0 : 0;
  const render = () => {
    const items = [...found].sort((a, b) => rank(a.version) - rank(b.version) || a.call - b.call);
    const button = (item: Choice | null, index: number) => `<button type="button" data-index="${index}" aria-pressed="${(item?.version ?? null) === (choice?.version ?? null)}">${esc(item?.label ?? '本译')}</button>`;
    pop().innerHTML = `${button(null, -1)}${items.map(button).join('')}${waiting > 0 ? '<p class="muted small">载入中…</p>' : ''}`;
    $$<HTMLButtonElement>('button', pop()).forEach((el) => el.addEventListener('click', () => choose(items[Number(el.dataset.index)] ?? null)));
  };
  render();
  await Promise.all(Array.from({ length: waiting }, async (_, call) => {
    const part = await fetchChapter(call, span);
    waiting -= 1;
    found.push(...part.entries.filter((entry) => !entry.error).map((entry) => ({ version: entry.version, label: entry.label || entry.version, call })));
    render();
  }));
}

export function setupReadVersion(): void {
  choice = readChoice();
  state.on('server', () => { $('#versionPick').hidden = !state.server?.comparison?.chapter; });
  $('#versionBtn').addEventListener('click', () => { if (pop().hidden) void openMenu(); else setOpen(false); });
  document.addEventListener('mousedown', (event) => {
    if (!pop().hidden && !$('#versionPick').contains(event.target as Node)) setOpen(false);
  });
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') setOpen(false); });
  // 重新挂图后译文栏又是本译：换掉的旧节点作废，再填一次（取过的不再去取）
  addEventListener('bs:diagram-mounted', () => {
    ours = new Map();
    added = [];
    if (choice) void apply(); else setShown(null);
  });
}
