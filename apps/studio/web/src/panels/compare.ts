/**
 * 「对照」面板：选中子句所在那一节，上面是我们的译文和对照纠错的差异条目（compare-items.ts），
 * 下面是参照项目（config.json 的 reference.projects，直接读目录）与各译本（扩展工具按 config.json 的 comparison 取，先到先显示）。
 * 各译本按 comparison.order 排（列出的在前，其余按调用先后），不按哪次调用先到。版本可勾选隐藏（记在界面偏好，prefs.ts）；外站取不到的可重试。
 */
import type { ComparisonVerse } from '@bs/core/comparison-schema';
import { parseFormatted, segmentsMarkup } from '@bs/core/segments';
import { api } from '../api.js';
import { $, $$, esc, toast } from '../dom.js';
import { getPref, setPref } from '../prefs.js';
import { state } from '../state.js';
import { currentTab } from '../tabs.js';
import { bindItems, itemsSection, referenceCards, type ReferenceVerse } from './compare-items.js';

type Entry = { version: string; label: string; text: string; footnotes?: Array<{ marker: string; note: string }>; mappingNote?: string; error?: string; sourceUrl?: string };
type Part = { call: number; entries: Entry[]; reference?: string; error?: string };

const panel = () => $('[data-panel="compare"]');
const HIDDEN_KEY = 'bs-compare-hidden';
const hidden = (): Set<string> => new Set(JSON.parse(getPref(HIDDEN_KEY) ?? '[]') as string[]);
let bcv: number | null = null;
let parts: Array<Part | null> = [];
let references: ReferenceVerse[] = [];
/** undefined：还在取；null：这一节没对照过。 */
let items: ComparisonVerse | null | undefined;
let request = 0;

function currentBcv(): number | null {
  if (state.selected) return Number(state.selected.match(/^\d+/)![0]);
  return state.data?.words[0]?.bcv ?? null;
}

function ours(verse: number): string {
  const texts = state.data?.chapters.flatMap((chapter) => chapter.texts).filter((text) => text.bcv === verse && text.translationSpan > 0) ?? [];
  return texts.map((text) => segmentsMarkup(parseFormatted(text.formatted))).join(' ');
}

function card(entry: Entry, call: number): string {
  const footnotes = entry.footnotes?.length ? `<ol class="footnotes">${entry.footnotes.map((note) => `<li><b>${esc(note.marker)}</b> ${esc(note.note)}</li>`).join('')}</ol>` : '';
  return `<article class="version" data-version="${esc(entry.version)}">
    <header><b>${esc(entry.label || entry.version)}</b> <span class="muted small">${esc(entry.version)}</span>
      <span class="spacer"></span>${entry.error ? `<button type="button" data-retry="${call}" class="link">重试</button>` : `<button type="button" data-copy class="link">复制</button>`}</header>
    ${entry.error ? `<p class="error small">${esc(entry.error)}</p>` : `<p class="text">${esc(entry.text)}</p>`}
    ${entry.mappingNote ? `<p class="muted small">节号：${esc(entry.mappingNote)}</p>` : ''}${footnotes}
  </article>`;
}

/** 各次调用的条目合在一起，按 order 排；同序的保持调用先后与工具返回的先后。 */
function ordered(): Array<{ entry: Entry; call: number }> {
  const order = state.server?.comparison?.order ?? [];
  const rank = (version: string) => {
    const index = order.indexOf(version);
    return index < 0 ? order.length : index;
  };
  return parts.flatMap((part, call) => (part?.entries ?? []).map((entry) => ({ entry, call })))
    .map((item, index) => ({ ...item, index }))
    .sort((a, b) => rank(a.entry.version) - rank(b.entry.version) || a.index - b.index);
}

const hasReference = () => (state.server?.comparison?.reference.projects.length ?? 0) > 0;

function render(): void {
  const configured = state.server?.comparison?.configured;
  if (!configured && !hasReference()) {
    panel().innerHTML = '<p class="muted">没有配置译本对照。在私有 ext.json 里加 <code>comparison</code>（见 README「译本对照」）或对照纠错的 <code>reference</code>，然后重跑 install.sh。</p>';
    return;
  }
  if (bcv === null) {
    panel().innerHTML = '<p class="muted">先打开一章。</p>';
    return;
  }
  const hide = hidden();
  const versions = ordered().map((item) => item.entry);
  const reference = parts.find((part) => part?.reference)?.reference ?? `${Math.floor(bcv / 1000) % 1000}:${bcv % 1000}`;
  panel().innerHTML = `
    <div class="row nav"><button type="button" data-step="-1">‹</button><b>${esc(reference)}</b><button type="button" data-step="1">›</button>
      <span class="spacer"></span><details class="versions"><summary>版本</summary>${[...references.map((ref) => ({ version: ref.name, label: ref.label })), ...versions].map((entry) => `<label><input type="checkbox" data-toggle="${esc(entry.version)}"${hide.has(entry.version) ? '' : ' checked'}> ${esc(entry.label || entry.version)}</label>`).join('')}</details></div>
    <article class="version ours"><header><b>本译</b></header><p class="text">${esc(ours(bcv) || '（还没有译文）')}</p></article>
    ${itemsSection(items)}
    ${referenceCards(references.filter((ref) => !hide.has(ref.name)))}
    ${ordered().filter((item) => !hide.has(item.entry.version)).map((item) => card(item.entry, item.call)).join('')}
    ${parts.map((part, call) => (part?.error ? `<p class="error small">${esc(part.error)} <button type="button" data-retry="${call}" class="link">重试</button></p>` : '')).join('')}
    ${parts.includes(null) ? '<p class="muted small">载入中…</p>' : ''}`;
  bindItems(panel(), items, () => void fetchItems());
  for (const button of $$<HTMLButtonElement>('[data-step]', panel())) {
    button.addEventListener('click', () => step(Number(button.dataset.step)));
  }
  for (const box of $$<HTMLInputElement>('[data-toggle]', panel())) {
    box.addEventListener('change', () => {
      const set = hidden();
      if (box.checked) set.delete(box.dataset.toggle!); else set.add(box.dataset.toggle!);
      setPref(HIDDEN_KEY, JSON.stringify([...set]));
      render();
      ($('details.versions', panel()) as HTMLDetailsElement).open = true;
    });
  }
  for (const button of $$<HTMLButtonElement>('[data-retry]', panel())) {
    button.addEventListener('click', () => void fetchPart(Number(button.dataset.retry), true));
  }
  for (const button of $$<HTMLButtonElement>('[data-copy]', panel())) {
    button.addEventListener('click', () => {
      const text = button.closest('article')!.querySelector('.text')!.textContent ?? '';
      void navigator.clipboard.writeText(text).then(() => toast('已复制'));
    });
  }
}

function step(delta: number): void {
  if (bcv === null || !state.data) return;
  const verses = [...new Set(state.data.words.map((word) => word.bcv))];
  const next = verses[verses.indexOf(bcv) + delta];
  if (next) void load(next);
}

async function fetchPart(call: number, refresh = false): Promise<void> {
  const id = request;
  parts[call] = null;
  render();
  const part = await api<Part>(`/api/compare?bcv=${bcv}&call=${call}${refresh ? '&refresh=1' : ''}`).catch((error: Error) => ({ call, entries: [], error: error.message }));
  if (id === request) {
    parts[call] = part;
    render();
  }
}

/** 对照纠错的条目与参照项目（本地读盘，不经扩展）。 */
async function fetchItems(): Promise<void> {
  const id = request;
  const verse = bcv;
  if (verse === null) return;
  const [found, refs] = await Promise.all([
    api<ComparisonVerse | null>(`/api/compare/items?bcv=${verse}`).catch(() => null),
    hasReference() ? api<ReferenceVerse[]>(`/api/compare/reference?bcv=${verse}`).catch((error: Error) => [{ name: '?', label: '参照项目', text: '', clauses: [], error: error.message }]) : Promise.resolve([]),
  ]);
  if (id === request) {
    items = found;
    references = refs;
    render();
  }
}

async function load(verse: number | null): Promise<void> {
  bcv = verse;
  request += 1;
  parts = Array.from({ length: state.server?.comparison?.calls ?? 0 }, () => null);
  items = undefined;
  references = [];
  render();
  if (verse === null) return;
  await Promise.all([
    fetchItems(),
    ...(state.server?.comparison?.configured ? parts.map((_, call) => fetchPart(call)) : []),
  ]);
}

/** 只在对照页签打开时去取，免得每点一句都去外站。 */
function refresh(): void {
  const verse = currentBcv();
  if (currentTab() === 'compare' && verse !== bcv) void load(verse);
}

export function setupComparePanel(): void {
  state.on('select', refresh);
  // 译文改了（如接受对照差异后重译）：条目、参照也重取
  state.on('data', () => (currentTab() === 'compare' && bcv !== null ? void fetchItems() : refresh()));
  state.on('server', () => {
    bcv = null;
    refresh();
  });
  addEventListener('bs:tab', (event) => {
    if ((event as CustomEvent).detail.tab === 'compare') refresh();
  });
  render();
}
