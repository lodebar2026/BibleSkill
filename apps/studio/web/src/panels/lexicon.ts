/**
 * 「词典」面板：点原文词（对照阅读、结构图）或浮出栏「查词」后显示这个词的词典。
 * - 表头：原形、音译、Strong、本处词形、词法。
 * - UBS 语义：逐义项（语义域、简义、LN 号），本处用的义项标「本处」，列前几处出处，点了打开那一章。
 * - STEPBible 简明词典：折叠。
 * - 扩展词典（config.json 有 lexicon 时）：简义 / 释义 / 详细三档，详细档每部词典「展开全文」，在沙箱 iframe 里显示。
 * - 英文的释义、全文与 STEPBible 释义有「原文 | 译文」切换（translate.ts），译文由 AI 译成中文并存盘；中文版词典不加。
 * 面板只在可见时去取；词变了丢掉过期的结果。
 */
import { bookById, bookFromBcv } from '@bs/core/ref';
import { api } from '../api.js';
import { $, $$, chapterOfBcv, esc } from '../dom.js';
import { ORIGINAL_FONT_FACES, ORIGINAL_FONTS } from '../fonts.js';
import { getPref, setPref } from '../prefs.js';
import { state } from '../state.js';
import { currentTab } from '../tabs.js';
import { Translations, htmlToText, mostlyChinese } from '../translate.js';

type Sense = { id: string; code: string; gloss: string; def: string; domains: string[]; subDomains: string[]; coreDomains: string[]; refs: string[]; here: boolean; places: Array<{ bcv: number }>; verses: number };
type Local = {
  id: string; bcv: number; surface: string; lemma: string; translit: string; strong: string; morph: string; morphExpansion: string | null;
  glossZh: string | null; glossEn: string; sense: string | null;
  ubs: { lemma: string; pos: string | null; senses: Sense[] } | null;
  step: Array<{ strong: string; lemma: string; gloss: string; definition: string }>;
};
type ExtEntry = { resource: string; title: string; glosses: string[]; definition?: string };
type ExtResult = { lexicons: ExtEntry[]; error?: string };
type Article = { resource: string; title: string; html: string; error?: string };
type Detail = 'gloss' | 'definition' | 'full';

const DETAILS: Array<[Detail, string]> = [['gloss', '简义'], ['definition', '释义'], ['full', '详细']];
const DETAIL_KEY = 'bs-lexicon-detail';
/** 简体中文版的代号后缀：有中文版时不再列同一部的英文版。 */
const ZH_SUFFIX = '-zh-hans';

const panel = () => $('[data-panel="lexicon"]');
let shownId: string | null = null;
let local: Local | null = null;
let localError: string | null = null;
let ext: ExtResult | null = null;
const articles = new Map<string, Article | null>();
let request = 0;
const translations = new Translations('lexicon', () => render());

/** 词条标题带上词，同一部词典里不同词的同样释义也分开存。 */
const sourceTitle = (dictionary: string) => `${dictionary} · ${local?.lemma ?? ''} ${local?.strong ?? ''}`.trim();

/** 可翻译的一块：返回切换按钮与正文；已经是中文的不加切换。 */
function translatable(key: string, dictionary: string, text: string, original: string): { toggle: string; body: string } {
  if (!text.trim() || mostlyChinese(text)) return { toggle: '', body: original };
  return { toggle: translations.toggle(key), body: translations.body(key, { title: sourceTitle(dictionary), text }, original) };
}

const detail = (): Detail => {
  const value = getPref(DETAIL_KEY);
  return value === 'definition' || value === 'full' ? value : 'gloss';
};

/** UBS 释义里的内联标记：{L:词<…>} 留词，{D:33.70} 写成 LN 号，{N:001} 注号去掉。 */
function cleanDef(text: string): string {
  return esc(text.replace(/\{L:([^<}]+)<[^>]*>\}/g, '$1').replace(/\{N:\d+\}/g, ''))
    .replace(/\{D:([^}]+)\}/g, '<span class="muted">（LN $1）</span>');
}

function dedupe(list: ExtEntry[]): ExtEntry[] {
  const codes = new Set(list.map((entry) => entry.resource));
  return list.filter((entry) => !codes.has(`${entry.resource}${ZH_SUFFIX}`));
}

const isHebrew = (id: string) => id.startsWith('o');
const verseLabel = (bcv: number) => `${chapterOfBcv(bcv)}:${bcv % 1000}`;

/** 出处：与本词同卷只写章节，别卷加上书卷简称（取最短的中文写法，如「路」）。 */
function placeLabel(bcv: number, home: number): string {
  if (bookFromBcv(bcv) === bookFromBcv(home)) return verseLabel(bcv);
  const book = bookById(bookFromBcv(bcv));
  const short = book.names.filter((name) => /^[\u4e00-\u9fff]+$/.test(name)).sort((a, b) => a.length - b.length)[0] ?? book.name;
  return `${short} ${verseLabel(bcv)}`;
}

function header(word: Local): string {
  const dir = isHebrew(word.id) ? ' dir="rtl"' : '';
  return `<header class="lx-head">
    <div><span class="o lx-lemma"${dir}>${esc(word.lemma)}</span> <span class="muted">${esc(word.translit)} · ${esc(word.strong)}</span></div>
    <dl class="lx-meta">
      <dt>本处</dt><dd><span class="o"${dir}>${esc(word.surface)}</span> <span class="muted small">${esc(verseLabel(word.bcv))}</span></dd>
      <dt>词法</dt><dd>${esc(word.morph)} <span class="muted small">${esc((word.morphExpansion ?? '').replace(/\b[A-Za-z]+=/g, ''))}</span></dd>
      <dt>词义</dt><dd>${esc(word.glossZh ?? '—')} · ${esc(word.glossEn)}</dd>
    </dl>
  </header>`;
}

function senseRow(sense: Sense, index: number, home: number): string {
  const tags = [...sense.subDomains, ...sense.coreDomains].map((tag) => `<span class="lx-tag">${esc(tag)}</span>`).join('');
  const more = sense.verses > sense.places.length ? `<span class="muted small">…</span>` : '';
  const count = sense.verses === sense.refs.length ? `出现 ${sense.refs.length} 处` : `出现 ${sense.refs.length} 次，${sense.verses} 节`;
  const places = sense.places.length
    ? `<div class="lx-places"><span class="muted small">${count}</span>${sense.places.map((place) => `<button type="button" class="link small" data-bcv="${place.bcv}">${esc(placeLabel(place.bcv, home))}</button>`).join('')}${more}</div>`
    : '';
  return `<li class="lx-sense${sense.here ? ' here' : ''}">
    <div class="lx-sense-head"><span class="muted small">${index + 1}.</span>
      ${sense.domains.length ? `<span class="lx-domain">${esc(sense.domains.join('、'))}</span>` : ''}
      <b>${esc(sense.gloss)}</b>${sense.code ? ` <span class="muted small">LN ${esc(sense.code)}</span>` : ''}${sense.here ? ' <span class="lx-here">本处</span>' : ''}</div>
    ${sense.def ? `<div class="lx-def">${cleanDef(sense.def)}</div>` : ''}
    ${tags ? `<div class="lx-tags">${tags}</div>` : ''}${places}
  </li>`;
}

function ubsSection(word: Local): string {
  if (!word.ubs) return '<section class="lx-sec"><h3>UBS 语义</h3><p class="muted small">UBS 词典里没有这个词。</p></section>';
  return `<section class="lx-sec"><h3>UBS 语义 <span class="muted small">${esc(word.ubs.pos ?? '')}</span></h3>
    <ol class="lx-senses">${word.ubs.senses.map((sense, index) => senseRow(sense, index, word.bcv)).join('')}</ol></section>`;
}

function stepSection(word: Local): string {
  if (word.step.length === 0) return '';
  return `<section class="lx-sec"><h3>STEPBible 简明词典</h3>${word.step.map((entry) => {
    const part = translatable(`step:${entry.strong}`, 'STEPBible', entry.definition, `<div class="lx-def">${esc(entry.definition)}</div>`);
    return `<details${translations.touched(`step:${entry.strong}`) ? ' open' : ''}><summary><span class="o">${esc(entry.lemma)}</span> <span class="muted small">${esc(entry.strong)}</span> ${esc(entry.gloss)}</summary>`
      + `${part.toggle ? `<div class="lx-tr-row">${part.toggle}</div>` : ''}${part.body}</details>`;
  }).join('')}</section>`;
}

function extEntry(entry: ExtEntry, level: Detail): string {
  const glosses = entry.glosses.length ? esc(entry.glosses.join('；')) : '<span class="muted">—</span>';
  let body = '';
  let toggle = '';
  if (level === 'full') {
    const article = articles.get(entry.resource);
    if (!articles.has(entry.resource)) {
      body = `<button type="button" class="link small" data-article="${esc(entry.resource)}">展开全文</button>`;
    } else if (article === null) {
      body = '<p class="muted small">载入中…</p>';
    } else if (article!.error) {
      body = `<p class="error small">${esc(article!.error)}</p>`;
    } else {
      ({ toggle, body } = translatable(`full:${entry.resource}`, entry.title, htmlToText(article!.html), `<iframe class="lx-frame" sandbox="allow-same-origin" data-frame="${esc(entry.resource)}"></iframe>`));
      body += `<button type="button" class="link small" data-article="${esc(entry.resource)}">收起全文</button>`;
    }
  } else if (level === 'definition' && entry.definition) {
    const text = [entry.glosses.join('; '), entry.definition].filter(Boolean).join('\n\n');
    ({ toggle, body } = translatable(`def:${entry.resource}`, entry.title, entry.resource.endsWith(ZH_SUFFIX) ? '' : text, `<div class="lx-def">${esc(entry.definition)}</div>`));
  }
  const name = level === 'full'
    ? `<button type="button" class="res-title" data-article="${esc(entry.resource)}" title="${articles.has(entry.resource) ? '收起' : '展开'}全文"><b>${esc(entry.title)}</b></button>`
    : `<b>${esc(entry.title)}</b>`;
  return `<article class="lx-ext"><div class="lx-ext-head">${name} <span class="lx-glosses">${glosses}</span>${toggle}</div>${body}</article>`;
}

function extSection(): string {
  if (!state.server?.lexicon?.configured) {
    return '<section class="lx-sec"><p class="muted small">没有配置扩展词典。在私有 ext.json 里加 <code>lexicon</code>（见 README「词典」），然后重跑 install.sh。</p></section>';
  }
  const level = detail();
  const tabs = DETAILS.map(([key, label]) => `<button type="button" data-detail="${key}" aria-pressed="${key === level}">${label}</button>`).join('');
  let body: string;
  if (!ext) body = '<p class="muted small">载入中…</p>';
  else if (ext.error) body = `<p class="error small">${esc(ext.error)} <button type="button" class="link" data-ext-retry>重试</button></p>`;
  else if (ext.lexicons.length === 0) body = '<p class="muted small">扩展词典里没有这个词。</p>';
  else body = dedupe(ext.lexicons).map((entry) => extEntry(entry, level)).join('');
  return `<section class="lx-sec"><h3>扩展词典 <span class="lx-levels">${tabs}</span></h3>${body}</section>`;
}

function render(): void {
  if (!shownId) {
    panel().innerHTML = '<p class="muted">点原文词查词典；也可以选中原文后点「查词」。</p>';
    return;
  }
  if (localError) {
    panel().innerHTML = `<p class="error">${esc(localError)}</p>`;
    return;
  }
  if (!local) {
    panel().innerHTML = '<p class="muted">载入中…</p>';
    return;
  }
  panel().innerHTML = `${header(local)}${ubsSection(local)}${extSection()}${stepSection(local)}`;
  bind();
}

function bind(): void {
  for (const button of $$<HTMLButtonElement>('[data-bcv]', panel())) {
    button.addEventListener('click', () => openVerse(Number(button.dataset.bcv)));
  }
  for (const button of $$<HTMLButtonElement>('[data-detail]', panel())) {
    button.addEventListener('click', () => {
      const before = detail();
      setPref(DETAIL_KEY, button.dataset.detail!);
      // 简义与释义是两次不同的调用；详细档沿用简义的列表
      if ((before === 'definition') !== (detail() === 'definition')) void loadExt();
      else render();
    });
  }
  $('[data-ext-retry]', panel())?.addEventListener('click', () => void loadExt());
  for (const button of $$<HTMLButtonElement>('[data-article]', panel())) {
    button.addEventListener('click', () => {
      // 已展开（或正在载入）时收起；展开全文的按钮只在没展开时出现
      const resource = button.dataset.article!;
      if (articles.delete(resource)) render(); else void loadArticle(resource);
    });
  }
  for (const frame of $$<HTMLIFrameElement>('iframe[data-frame]', panel())) {
    const article = articles.get(frame.dataset.frame!);
    if (!article) continue;
    frame.addEventListener('load', () => {
      const doc = frame.contentDocument;
      const height = Math.max(doc?.body?.scrollHeight ?? 0, doc?.documentElement?.scrollHeight ?? 0);
      if (height > 0) frame.style.height = `${height + 8}px`;
    });
    frame.srcdoc = `<!doctype html><html><head><meta charset="utf-8"><base target="_blank"><style>${ORIGINAL_FONT_FACES}
body{font:14px/1.6 ${ORIGINAL_FONTS},-apple-system,"PingFang SC",sans-serif;margin:0;color:${getComputedStyle(document.body).color}}</style></head><body>${article.html}</body></html>`;
  }
  translations.bind(panel());
}

/** 打开出处所在的那一章（已在当前范围里时只滚到那一节）。 */
function openVerse(bcv: number): void {
  dispatchEvent(new CustomEvent('bs:open-verse', { detail: { bcv } }));
}

async function loadExt(): Promise<void> {
  if (!shownId || !state.server?.lexicon?.configured) return;
  const id = request;
  const word = shownId;
  ext = null;
  articles.clear();
  render();
  const level = detail() === 'definition' ? 'definition' : 'gloss';
  const result = await api<ExtResult>(`/api/lexicon/ext?id=${encodeURIComponent(word)}&detail=${level}`).catch((error: Error) => ({ lexicons: [], error: error.message }));
  if (id !== request) return;
  ext = result;
  render();
}

async function loadArticle(resource: string): Promise<void> {
  if (!shownId) return;
  const id = request;
  articles.set(resource, null);
  render();
  const article = await api<Article>(`/api/lexicon/article?id=${encodeURIComponent(shownId)}&resource=${encodeURIComponent(resource)}`)
    .catch((error: Error) => ({ resource, title: resource, html: '', error: error.message }));
  if (id !== request) return;
  articles.set(resource, article);
  render();
}

async function load(wordId: string): Promise<void> {
  shownId = wordId;
  request += 1;
  const id = request;
  local = null;
  localError = null;
  ext = null;
  articles.clear();
  translations.clear();
  render();
  try {
    const result = await api<Local>(`/api/lexicon?id=${encodeURIComponent(wordId)}`);
    if (id !== request) return;
    local = result;
  } catch (error) {
    if (id !== request) return;
    localError = (error as Error).message;
  }
  render();
  if (local) await loadExt();
}

/** 只在词典页签打开时去取。 */
function refresh(): void {
  if (currentTab() === 'lexicon' && state.dictWord && state.dictWord !== shownId) void load(state.dictWord);
}

export function setupLexiconPanel(): void {
  state.on('dict', refresh);
  state.on('server', () => {
    shownId = null;
    render();
    refresh();
  });
  addEventListener('bs:tab', (event) => {
    if ((event as CustomEvent).detail.tab === 'lexicon') refresh();
  });
  render();
}
