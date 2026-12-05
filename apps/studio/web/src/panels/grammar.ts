/**
 * 「语法」页：选中子句所在那一节在语法书里被讨论的地方（扩展工具按 config.json 的 grammar 取），按讨论主题分组。
 * 本机有的书可以「展开」看正文：默认只显示提到本节的小节（如 § 113 r），「显示整篇」看全篇；本节的「章:节」高亮。
 * 正文头上「原文 | 译文」切换（translate.ts）：译文由 AI 译成中文并存盘，只看本节与整篇各译各的。
 */
import { grammarExcerpt, verseRefPattern, type GrammarExcerpt } from '@bs/core/grammar';
import { api } from '../api.js';
import { $, $$, esc, toast } from '../dom.js';
import { state } from '../state.js';
import { currentTab } from '../tabs.js';
import { Translations } from '../translate.js';

type Item = { type: string; group?: string; resourceId: string; resourceTitle?: string; articleName: string; articleTitle?: string; count: number; owned: boolean };
type Result = { reference?: string; items: Item[]; glossary: Record<string, string>; error?: string };
type Article = { title: string; text: string; error?: string };
type Open = { article: Article | null; excerpt?: GrammarExcerpt; full: boolean };

const TYPE_NAMES: Record<string, string> = { Morphology: '词法', Syntax: '句法', Discourse: '话语', Vocabulary: '词汇', Phonology: '语音', Semantics: '语义' };

const panel = () => $('[data-panel="grammar"]');
let bcv: number | null = null;
let result: Result | null = null;
let request = 0;
/** 展开了的条目（resourceId|articleName）；换节时清空。 */
const opened = new Map<string, Open>();
const translations = new Translations('grammar', () => render());

const keyOf = (item: Item) => `${item.resourceId}|${item.articleName}`;

function currentBcv(): number | null {
  if (state.selected) return Number(state.selected.match(/^\d+/)![0]);
  return state.data?.words[0]?.bcv ?? null;
}

/** 按主题分组，组按首次出现的先后；组内本机有的在前，再按讨论密度。 */
function groups(items: Item[]): Array<[string, Item[]]> {
  const map = new Map<string, Item[]>();
  for (const item of items) map.set(item.type, [...(map.get(item.type) ?? []), item]);
  return [...map].map(([type, list]) => [type, list.sort((a, b) => Number(b.owned) - Number(a.owned) || b.count - a.count)]);
}

/** 转义后把本节的「章:节」包成 <mark>（转义不动数字与冒号，可以直接在转义后的文本上找）。 */
function highlighted(text: string): string {
  return esc(text).replace(verseRefPattern(bcv!), (match) => `<mark>${match}</mark>`);
}

/** 当前显示的小节（只看本节时是提到本节的那几节）。 */
function visibleSections(open: Open): GrammarExcerpt['sections'] {
  const { excerpt } = open;
  return excerpt?.matched && !open.full ? excerpt.sections.filter((part) => part.hit) : excerpt?.sections ?? [];
}

function visibleText(open: Open): string {
  return visibleSections(open).map((part) => (part.label ? `${part.label}\n\n${part.text}` : part.text)).join('\n\n');
}

function articleBody(open: Open, item: Item): string {
  if (!open.article) return '<p class="muted small">载入中…</p>';
  const { article, excerpt } = open;
  if (article.error) return `<p class="error small">${esc(article.error)} <button type="button" class="link" data-reload>重试</button></p>`;
  const section = (label: string | null, text: string, hit: boolean) => `<div class="grammar-section${hit ? ' hit' : ''}">${label ? `<b class="label">${esc(label)}</b>` : ''}<p class="text">${highlighted(text)}</p></div>`;
  const original = visibleSections(open).map((part) => section(part.label, part.text, part.hit && open.full)).join('');
  const key = `${keyOf(item)}|${open.full ? 'full' : 'excerpt'}`;
  const toggle = excerpt?.matched
    ? `<button type="button" class="link" data-full>${open.full ? '只看本节' : '显示整篇'}</button>`
    : '<span class="muted small">没找到提到本节的小节，显示整篇</span>';
  return `<div class="grammar-article">
    <header class="row"><b class="small">${esc(article.title || item.articleTitle || item.articleName)}</b><span class="spacer"></span>${toggle} <button type="button" class="link" data-copy>复制</button> ${translations.toggle(key)}</header>
    ${translations.body(key, { title: article.title || item.articleTitle || '', text: visibleText(open) }, original, highlighted)}
  </div>`;
}

function card(item: Item): string {
  const open = opened.get(keyOf(item));
  const canOpen = item.owned && state.server?.grammar?.article;
  const title = item.resourceTitle ?? item.resourceId;
  return `<article class="grammar-item${item.owned ? '' : ' unowned'}" data-key="${esc(keyOf(item))}">
    <header>${canOpen ? `<button type="button" class="res-title" data-open title="${open ? '收起' : '展开'}正文"><b>${esc(title)}</b></button>` : `<b>${esc(title)}</b>`}<span class="spacer"></span>${item.count > 1 ? `<span class="muted small" title="这篇里讨论本节的次数">×${item.count}</span>` : ''}
      ${canOpen ? `<button type="button" class="link" data-open>${open ? '收起' : '展开'}</button>` : ''}</header>
    <p class="small">${esc(item.articleTitle || item.articleName)}</p>
    ${item.owned ? '' : '<p class="muted small">本机没有这部书</p>'}
    ${open ? articleBody(open, item) : ''}
  </article>`;
}

function render(scrollTo?: string): void {
  if (!state.server?.grammar?.configured) {
    panel().innerHTML = '<p class="muted">没有配置语法书反查。在私有 ext.json 里加 <code>grammar</code>（见 README「扩展 MCP」），然后重跑 install.sh。</p>';
    return;
  }
  if (bcv === null) {
    panel().innerHTML = '<p class="muted">先打开一章。</p>';
    return;
  }
  const scrollTop = panel().scrollTop;
  const reference = result?.reference ?? `${Math.floor(bcv / 1000) % 1000}:${bcv % 1000}`;
  const body = !result
    ? '<p class="muted small">载入中…</p>'
    : result.error
      ? `<p class="error small">${esc(result.error)} <button type="button" class="link" data-retry>重试</button></p>`
      : result.items.length === 0
        ? '<p class="muted">语法书里没有讨论这一节的地方。</p>'
        : groups(result.items).map(([type, items]) => `<section class="grammar-group">
            <h4 title="${esc(result!.glossary[type] ?? '')}">${esc(TYPE_NAMES[type] ? `${TYPE_NAMES[type]}（${type}）` : type)}</h4>
            ${items.map(card).join('')}</section>`).join('');
  panel().innerHTML = `<div class="row nav"><button type="button" data-step="-1">‹</button><b>${esc(reference)}</b><button type="button" data-step="1">›</button></div>${body}`;
  panel().scrollTop = scrollTop;
  bind();
  if (scrollTo) {
    $(`[data-key="${CSS.escape(scrollTo)}"] .grammar-section.hit`, panel())?.scrollIntoView({ block: 'start' });
  }
}

function itemOf(element: Element): Item {
  const key = element.closest<HTMLElement>('[data-key]')!.dataset.key!;
  return result!.items.find((item) => keyOf(item) === key)!;
}

function bind(): void {
  for (const button of $$<HTMLButtonElement>('[data-step]', panel())) {
    button.addEventListener('click', () => step(Number(button.dataset.step)));
  }
  $<HTMLButtonElement>('[data-retry]', panel())?.addEventListener('click', () => void load(bcv, true));
  for (const button of $$<HTMLButtonElement>('[data-open]', panel())) {
    button.addEventListener('click', () => {
      const item = itemOf(button);
      if (opened.delete(keyOf(item))) render(); else void fetchArticle(item);
    });
  }
  for (const button of $$<HTMLButtonElement>('[data-reload]', panel())) {
    button.addEventListener('click', () => void fetchArticle(itemOf(button)));
  }
  for (const button of $$<HTMLButtonElement>('[data-full]', panel())) {
    button.addEventListener('click', () => {
      const item = itemOf(button);
      const open = opened.get(keyOf(item))!;
      open.full = !open.full;
      render(open.full ? keyOf(item) : undefined);
    });
  }
  for (const button of $$<HTMLButtonElement>('[data-copy]', panel())) {
    button.addEventListener('click', () => {
      const text = $$('.grammar-section', button.closest('.grammar-article')!).map((part) => part.textContent ?? '').join('\n\n');
      void navigator.clipboard.writeText(text).then(() => toast('已复制'));
    });
  }
  translations.bind(panel());
}

async function fetchArticle(item: Item): Promise<void> {
  const id = request;
  const key = keyOf(item);
  opened.set(key, { article: null, full: false });
  render();
  const article = await api<Article>(`/api/grammar/article?resource=${encodeURIComponent(item.resourceId)}&ref=${encodeURIComponent(item.articleName)}`)
    .catch((error: Error) => ({ title: '', text: '', error: error.message }));
  if (id !== request || !opened.has(key)) return;
  opened.set(key, { article, excerpt: article.error ? undefined : grammarExcerpt(article.text, bcv!), full: false });
  render();
}

function step(delta: number): void {
  if (bcv === null || !state.data) return;
  const verses = [...new Set(state.data.words.map((word) => word.bcv))];
  const next = verses[verses.indexOf(bcv) + delta];
  if (next) void load(next);
}

async function load(verse: number | null, refresh = false): Promise<void> {
  bcv = verse;
  request += 1;
  const id = request;
  result = null;
  opened.clear();
  translations.clear();
  render();
  if (verse === null || !state.server?.grammar?.configured) return;
  const next = await api<Result>(`/api/grammar?bcv=${verse}${refresh ? '&refresh=1' : ''}`)
    .catch((error: Error) => ({ items: [], glossary: {}, error: error.message }));
  if (id === request) {
    result = next;
    render();
  }
}

/** 只在语法页签打开时去取。 */
function refresh(): void {
  const verse = currentBcv();
  if (currentTab() === 'grammar' && verse !== bcv) void load(verse);
}

export function setupGrammarPanel(): void {
  state.on('select', refresh);
  state.on('data', refresh);
  state.on('server', () => {
    bcv = null;
    refresh();
  });
  addEventListener('bs:tab', (event) => {
    if ((event as CustomEvent).detail.tab === 'grammar') refresh();
  });
  render();
}
