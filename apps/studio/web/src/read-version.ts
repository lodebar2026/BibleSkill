/**
 * 对照阅读里换译本：译文栏默认是本译，可换成扩展整章取的别的译本（config.json 的 comparison.chapter；没配就没有这个菜单）。
 *
 * - 点开菜单时先列出记住的译本名单，各来源在后台把这一章的译本一次取齐，再按取到的更新名单；换译本直接用取到的，不逐节去取。选了哪个记在界面偏好（prefs.ts），换章、重开都沿用。
 * - 只换译文栏里的字，原文栏不动。别的译本照它自己页面的原样：小标题、分段、诗行（含节内换行）；页面没有散文分段时，左右两栏的段首照原文栏。
 *   本译的小标题收起。
 * - 换上去的不是本译：没有词级对照，不能就地改译（quote.ts 看 shownVersion）。
 */
import type { ChapterEntry, ChapterPart, ChapterVersePart } from '@bs/core/comparison-schema';
import { api } from './api.js';
import { $, $$, esc, toast } from './dom.js';
import { getPref, setPref } from './prefs.js';
import { state } from './state.js';

type Choice = { version: string; label: string; call: number };
type Verse = ChapterEntry['verses'][number];

const PREF = 'bs-read-version';
const LIST_PREF = 'bs-read-versions';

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
/** 整章取全部译本的请求：正在取的，与取齐了的。 */
const fetches = new Map<string, Promise<void>>();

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

function newTarget(className: string, id = ''): HTMLElement {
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

const chapterKey = (call: number, span: { start: number; end: number }, version: string) => `${call}|${span.start}-${span.end}|${version}`;

/** 一个来源的一章；不给 version 时把这个来源的译本全取来。 */
async function fetchChapter(call: number, span: { start: number; end: number }, version?: string): Promise<{ entries: ChapterEntry[]; error?: string }> {
  const cached = version ? chapters.get(chapterKey(call, span, version)) : undefined;
  if (cached) return { entries: [cached] };
  const query = `start=${span.start}&end=${span.end}&call=${call}${version ? `&version=${encodeURIComponent(version)}` : ''}`;
  const part = await api<ChapterPart>(`/api/compare/chapter?${query}`).catch((error: Error) => ({ entries: [], error: error.message }));
  part.entries.filter((entry) => !entry.error).forEach((entry) => chapters.set(chapterKey(call, span, entry.version), entry));
  return part;
}

const missingHtml = (verse: Verse | undefined) => `<span class="other-missing">（${verse?.merged ? '并入上节' : '无'}）</span>`;
const headingHtml = (headings: string[] = []) => headings.map((heading) => `<div class="ptitle">${esc(heading)}</div>`).join('');

/** 逐节对照：每组（合译的几节在一组）的译文换成这几节的，多节时标节号；节内换行照译本，开头的小标题插在这组前面。 */
function fillRows(verses: Map<number, Verse>): void {
  for (const row of $$<HTMLElement>('#rows .vrow')) {
    const group = $$<HTMLElement>('.vsrc .vn[data-bcv]', row).map((vn) => Number(vn.dataset.bcv));
    let target = row.querySelector<HTMLElement>('.vzh');
    if (!target) {
      target = newTarget('vzh trans');
      row.append(target);
    }
    for (const heading of verses.get(group[0])?.parts[0]?.headings ?? []) {
      const title = newTarget('ptitle other');
      title.textContent = heading;
      row.before(title);
    }
    swap(target, group.map((bcv, at) => {
      const verse = verses.get(bcv);
      const number = group.length > 1 ? `<span class="vn">${bcv % 1000}</span>` : '';
      const text = (verse?.parts ?? []).map((part, index) => {
        if (index === 0) return `${at > 0 ? headingHtml(part.headings) : ''}${number}${esc(part.text)}`;
        return `${part.headings ? headingHtml(part.headings) : part.start ? '<br>' : ' '}${esc(part.text)}`;
      }).join('');
      return text || `${number}${missingHtml(verse)}`;
    }).join(' '));
  }
}

/** 左右两栏：照译本自己的小标题、分段、诗行；页面没有散文分段的，各节开头照原文栏的段首与诗行。 */
function fillColumns(verses: Map<number, Verse>, hasLayout: boolean): void {
  const source = $('#textCard #text');
  let target = document.querySelector<HTMLElement>('#textCard #trans');
  if (!target) {
    target = newTarget('trans', 'trans');
    source.after(target);
  }
  const sourceStart = (vn: HTMLElement): ChapterVersePart['start'] => {
    if (vn.closest('.para')?.querySelector('.tok, .vn') === vn) return 'paragraph';
    return vn.previousElementSibling?.matches('.cl') ? 'line' : undefined;
  };
  let html = '';
  const add = (text: string, start: ChapterVersePart['start'], headings?: string[]) => {
    if (!html || headings || start === 'paragraph' || start === 'stanza') {
      html += `${html ? '</p>' : ''}${headingHtml(headings)}<p class="para${start === 'stanza' || start === 'line' ? ' lines' : ''}">`;
    } else html += start === 'line' ? '<br>' : ' ';
    html += text;
  };
  for (const vn of $$<HTMLElement>('.vn[data-bcv]', source)) {
    const bcv = Number(vn.dataset.bcv);
    const verse = verses.get(bcv);
    const number = `<span class="vn" data-bcv="${bcv}">${bcv % 1000}</span>`;
    if (!verse?.parts.length) add(number + missingHtml(verse), undefined);
    verse?.parts.forEach((part, index) => {
      const start = part.start ?? (index === 0 && !hasLayout ? sourceStart(vn) : undefined);
      add(`${index === 0 ? number : ''}${esc(part.text)}`, start, part.headings);
    });
  }
  swap(target, `${html}</p>`);
}

/** 刚挂图、所选译本还没取到：译文栏先只写「载入中」，不先显示本译再换掉。 */
function fillLoading(): void {
  $$<HTMLElement>('#rows .vrow .vzh').forEach((el) => swap(el, '<span class="other-missing">载入中…</span>'));
  const target = document.querySelector<HTMLElement>('#textCard #trans');
  if (target) swap(target, '<p class="para other-missing">载入中…</p>');
}

/** 把选中的译本填进译文栏；选本译时恢复原样。mounted：刚挂图，译文栏里是本译。 */
async function apply(mounted = false): Promise<void> {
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
  if (mounted && !spans.every((span) => chapters.has(chapterKey(item.call, span, item.version)))) {
    fillLoading();
    setShown(item);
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

type ListItem = Choice & { testament: 'ot' | 'nt' };

/** 记住的译本名单（两约各一份，存在界面偏好里，重开也有）：点开菜单先列它，不等外站。 */
function readList(): ListItem[] {
  try {
    const saved = JSON.parse(getPref(LIST_PREF) ?? '[]') as ListItem[];
    return Array.isArray(saved) ? saved.filter((item) => typeof item?.version === 'string' && Number.isInteger(item.call)) : [];
  } catch {
    return [];
  }
}

/** 用一个来源刚取到的结果更新名单。整个来源取不到时不动；个别译本出错的，原来列着的照留。 */
function updateList(testament: ListItem['testament'], call: number, part: { entries: ChapterEntry[]; error?: string }): void {
  if (part.error) return;
  const failed = new Set(part.entries.filter((entry) => entry.error).map((entry) => entry.version));
  const list = readList();
  const mine = (item: ListItem) => item.testament === testament && item.call === call;
  const fresh = part.entries.filter((entry) => !entry.error).map((entry): ListItem => ({ version: entry.version, label: entry.label || entry.version, call, testament }));
  setPref(LIST_PREF, JSON.stringify([...list.filter((item) => !mine(item) || failed.has(item.version)), ...fresh]));
}

/** 一个来源的一章全部译本：正在取的不重复发；这次打开应用后取齐过的不再取，有译本出错的下次点开再试。 */
function fetchAll(call: number, span: { start: number; end: number }, testament: ListItem['testament']): Promise<void> {
  const key = chapterKey(call, span, '');
  const running = fetches.get(key);
  if (running) return running;
  const job = fetchChapter(call, span).then((part) => {
    updateList(testament, call, part);
    if (part.error || part.entries.some((entry) => entry.error)) fetches.delete(key);
  });
  fetches.set(key, job);
  return job;
}

/** 点开菜单：马上列出记住的名单（按 comparison.order 排），同时在后台取这一章的各译本并更新名单；还没有名单时才显示「载入中」。 */
async function openMenu(): Promise<void> {
  setOpen(true);
  const span = chapterSpans()[0];
  const testament = state.data?.isOT ? 'ot' : 'nt';
  const calls = state.server?.comparison?.calls ?? 0;
  const order = state.server?.comparison?.order ?? [];
  const rank = (version: string) => (order.includes(version) ? order.indexOf(version) : order.length);
  let waiting = span ? calls : 0;
  let html = '';
  const render = () => {
    const items = readList().filter((item) => item.testament === testament && item.call < calls).sort((a, b) => rank(a.version) - rank(b.version) || a.call - b.call);
    const button = (item: Choice | null, index: number) => `<button type="button" data-index="${index}" aria-pressed="${(item?.version ?? null) === (choice?.version ?? null)}">${esc(item?.label ?? '本译')}</button>`;
    const next = `${button(null, -1)}${items.map(button).join('')}${waiting > 0 && !known ? '<p class="muted small">载入中…</p>' : ''}`;
    // 名单没变就不重画，免得正要点的按钮被换掉
    if (next === html) return;
    html = next;
    pop().innerHTML = html;
    $$<HTMLButtonElement>('button', pop()).forEach((el) => el.addEventListener('click', () => {
      const item = items[Number(el.dataset.index)];
      choose(item ? { version: item.version, label: item.label, call: item.call } : null);
    }));
  };
  const known = readList().some((item) => item.testament === testament && item.call < calls);
  render();
  await Promise.all(Array.from({ length: waiting }, async (_, call) => {
    await fetchAll(call, span, testament);
    waiting -= 1;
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
    if (choice) void apply(true); else setShown(null);
  });
}
