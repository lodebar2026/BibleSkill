/**
 * 「语法」页：选中子句所在那一节在语法书里被讨论的地方（扩展工具按 config.json 的 grammar 取），按讨论主题分组。
 * 本机有的书可以「展开」看正文：默认只显示提到本节的小节（如 § 113 r），「显示整篇」看全篇；本节的「章:节」高亮。
 * 扩展给了带格式的 HTML 时照原样排版（斜体、经文出处、原文字体），没有时按纯文本分段显示，两者都按段落块切小节。
 * 正文头上「原文 | 译文」切换（translate.ts）：译文由 AI 译成中文并存盘，翻译时格式标签换成占位符、译完还原（rich-text.ts），
 * 只看本节与整篇各译各的。
 */
import { grammarSections, verseRefPattern, type BlockSection } from '@bs/core/grammar';
import { bcvToLabel } from '@bs/core/ref';
import { api } from '../api.js';
import { $, $$, esc, toast } from '../dom.js';
import { state } from '../state.js';
import { currentTab } from '../tabs.js';
import { blocksOf, highlightRefs, sanitize, stripMarks, toMarked } from '../rich-text.js';
import { Translations } from '../translate.js';

type Item = { type: string; group?: string; resourceId: string; resourceTitle?: string; articleName: string; articleTitle?: string; count: number; owned: boolean };
type Result = { reference?: string; items: Item[]; glossary: Record<string, string>; error?: string };
type Article = { title: string; text: string; html?: string; error?: string };
/** blocks：正文的段落块（清理过、未高亮）；shown：各块高亮后的 HTML；sections：按小节字母切好的小节。 */
type Body = { blocks: Element[]; shown: string[]; sections: BlockSection[]; matched: boolean };
type Open = { article: Article | null; body?: Body; full: boolean };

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

/** 正文转成段落块：有 HTML 用 HTML（清理过），没有时纯文本按空行分段，每段一个 <p>。 */
function bodyOf(article: Article): Body {
  let root: Element;
  if (article.html) {
    root = sanitize(article.html);
  } else {
    root = document.createElement('div');
    for (const paragraph of article.text.split(/\n\s*\n/).map((item) => item.trim()).filter(Boolean)) {
      root.append(Object.assign(document.createElement('p'), { className: 'plain', textContent: paragraph }));
    }
  }
  const blocks = blocksOf(root);
  const sections = grammarSections(blocks.map((block) => block.textContent ?? ''), bcv!);
  const shown = blocks.map((block) => {
    const copy = block.cloneNode(true) as Element;
    highlightRefs(copy, verseRefPattern(bcv!));
    return copy.outerHTML;
  });
  return { blocks, shown, sections, matched: sections.some((section) => section.hit) };
}

/** 当前显示的小节（只看本节时是提到本节的那几节）。 */
function visibleSections(open: Open): BlockSection[] {
  const body = open.body!;
  return body.matched && !open.full ? body.sections.filter((section) => section.hit) : body.sections;
}

/** 交给模型翻译的内容：显示着的各小节（小节字母单独一段），格式标签换成占位符。 */
const marked = new Map<string, ReturnType<typeof toMarked>>();
function markedOf(key: string, open: Open): ReturnType<typeof toMarked> {
  let value = marked.get(key);
  if (!value) {
    const root = document.createElement('div');
    for (const section of visibleSections(open)) {
      if (section.label) root.append(Object.assign(document.createElement('p'), { textContent: section.label }));
      root.append(...section.blocks.map((index) => open.body!.blocks[index].cloneNode(true)));
    }
    value = toMarked(root);
    marked.set(key, value);
  }
  return value;
}

/** 译文还原成带格式的 HTML 并高亮本节；占位符对不上时退回纯文字。 */
function translatedHtml(key: string, open: Open, text: string): string {
  const restored = markedOf(key, open).restore(text);
  if (restored === null) return `<p class="plain">${esc(stripMarks(text))}</p><p class="muted small">（模型改动了格式标记，只显示文字）</p>`;
  const root = document.createElement('div');
  root.innerHTML = restored;
  highlightRefs(root, verseRefPattern(bcv!));
  return root.innerHTML;
}

/** 给模型的上下文：哪部语法书、正在读哪一节。 */
const grammarContext = (item: Item) => `语法书：${item.resourceTitle ?? item.resourceId}${bcv ? `；正在读：${bcvToLabel(bcv)}` : ''}`;

function articleBody(open: Open, item: Item): string {
  if (!open.article) return '<p class="muted small">载入中…</p>';
  const { article, body } = open;
  if (article.error || !body) return `<p class="error small">${esc(article.error ?? '取不到正文')} <button type="button" class="link" data-reload>重试</button></p>`;
  const original = visibleSections(open).map((section) => `<div class="grammar-section${section.hit && open.full ? ' hit' : ''}">${section.label ? `<b class="label">${esc(section.label)}</b>` : ''}${section.blocks.map((index) => body.shown[index]).join('')}</div>`).join('');
  const key = `${keyOf(item)}|${open.full ? 'full' : 'excerpt'}`;
  const toggle = body.matched
    ? `<button type="button" class="link" data-full>${open.full ? '只看本节' : '显示整篇'}</button>`
    : '<span class="muted small">没找到提到本节的小节，显示整篇</span>';
  return `<div class="grammar-article">
    <header class="row"><b class="small">${esc(article.title || item.articleTitle || item.articleName)}</b><span class="spacer"></span>${toggle} <button type="button" class="link" data-copy>复制</button> ${translations.toggle(key)}</header>
    <div class="grammar-body">${translations.body(key, { title: article.title || item.articleTitle || '', text: markedOf(key, open).text, context: grammarContext(item) }, original, (text) => translatedHtml(key, open, text))}</div>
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
  opened.set(key, { article, body: article.error ? undefined : bodyOf(article), full: false });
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
  marked.clear();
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
