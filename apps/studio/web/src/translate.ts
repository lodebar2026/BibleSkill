/**
 * 「语法」「词典」页共用的原文 / 译文切换。每块可翻译的内容（一段语法书论述、一条词典释义）有一个 key：
 * toggle(key) 是「原文 | 译文」切换，body(key, …) 按当前选的显示原文或 AI 译文。
 * 点「译文」时服务端有存过的就直接给，没有就调对话模型译并存盘（server/src/translate.ts）；「重译」重新调模型。
 * 最后选的是原文还是译文记在界面偏好（每页各记各的）：选的是译文时，新出现的块有存过的译文就直接显示译文，不会自动调模型。
 */
import { api } from './api.js';
import { esc, toast, $$ } from './dom.js';
import { getPref, setPref } from './prefs.js';

export type TranslateKind = 'grammar' | 'lexicon';
type Translation = { text?: string; model?: string; cached?: boolean; error?: string };
type Source = { title: string; text: string };

/** 词典的 HTML 词条转成带分段的纯文本（给模型翻译用）。 */
export function htmlToText(html: string): string {
  const marked = html.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|h[1-6]|tr|blockquote|section|dd|dt)>/gi, '$&\n');
  const text = new DOMParser().parseFromString(marked, 'text/html').body.textContent ?? '';
  return text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** 已经主要是中文的内容（如简体中文版词典）不用翻译。 */
export const mostlyChinese = (text: string) => (text.match(/[一-鿿]/g)?.length ?? 0) > text.replace(/\s/g, '').length * 0.3;

export class Translations {
  /** 译文；null 表示正在译。 */
  private readonly items = new Map<string, Translation | null>();
  private readonly sources = new Map<string, Source>();
  /** 正在显示译文的块。 */
  private readonly showing = new Set<string>();
  /** 已经问过服务端有没有存过的块。 */
  private readonly asked = new Set<string>();
  private generation = 0;

  constructor(private readonly kind: TranslateKind, private readonly rerender: () => void) {}

  private get prefKey(): string {
    return `bs-${this.kind}-lang`;
  }

  /** 换了词、换了节：之前的块都作废。 */
  clear(): void {
    this.items.clear();
    this.sources.clear();
    this.showing.clear();
    this.asked.clear();
    this.generation += 1;
  }

  /** 这块切换过或带出过译文（用来在重画后保持折叠块展开）。 */
  touched(key: string): boolean {
    return this.showing.has(key) || this.items.has(key);
  }

  toggle(key: string): string {
    const on = this.showing.has(key);
    return `<span class="tr-toggle" data-tr-key="${esc(key)}"><button type="button" data-tr-show="original" aria-pressed="${!on}">原文</button>`
      + `<button type="button" data-tr-show="translation" aria-pressed="${on}">译文</button></span>`;
  }

  /** original 是原文的 HTML；format 把译文转成 HTML（默认只转义）。 */
  body(key: string, source: Source, original: string, format: (text: string) => string = esc): string {
    this.sources.set(key, source);
    if (!this.showing.has(key)) return original;
    const translation = this.items.get(key);
    if (!translation) return '<p class="muted small tr-body">AI 翻译中…</p>';
    if (translation.error) {
      return `<p class="error small tr-body" data-tr-key="${esc(key)}">${esc(translation.error)} <button type="button" class="link" data-tr-refresh>重试</button></p>`;
    }
    return `<div class="tr-body" data-tr-key="${esc(key)}"><div class="tr-text">${format(translation.text ?? '')}</div>`
      + `<p class="muted small tr-meta">AI 译文 · ${esc(translation.model ?? '')}${translation.cached ? ' · 已存' : ''}`
      + ` <button type="button" class="link" data-tr-refresh>重译</button> <button type="button" class="link" data-tr-copy>复制</button></p></div>`;
  }

  /** 渲染后调用：绑定按钮，并为新出现的块带出存过的译文（偏好是译文时）。 */
  bind(root: ParentNode): void {
    const keyOf = (element: Element) => element.closest<HTMLElement>('[data-tr-key]')!.dataset.trKey!;
    for (const button of $$<HTMLButtonElement>('[data-tr-show]', root)) {
      button.addEventListener('click', (event) => {
        event.preventDefault();
        this.show(keyOf(button), button.dataset.trShow === 'translation');
      });
    }
    for (const button of $$<HTMLButtonElement>('[data-tr-refresh]', root)) {
      button.addEventListener('click', () => void this.translate(keyOf(button), true));
    }
    for (const button of $$<HTMLButtonElement>('[data-tr-copy]', root)) {
      button.addEventListener('click', () => void navigator.clipboard.writeText(this.items.get(keyOf(button))?.text ?? '').then(() => toast('已复制')));
    }
    if (getPref(this.prefKey) === 'translation') {
      for (const key of this.sources.keys()) {
        if (!this.asked.has(key)) void this.loadSaved(key);
      }
    }
  }

  private show(key: string, translation: boolean): void {
    setPref(this.prefKey, translation ? 'translation' : 'original');
    if (!translation) {
      this.showing.delete(key);
      this.rerender();
      return;
    }
    this.showing.add(key);
    const current = this.items.get(key);
    if (current === null || (current && !current.error)) this.rerender();
    else void this.translate(key, false);
  }

  private async loadSaved(key: string): Promise<void> {
    this.asked.add(key);
    const source = this.sources.get(key);
    if (!source || this.items.has(key)) return;
    const generation = this.generation;
    const saved = await api<Translation | null>('/api/translation', { kind: this.kind, ...source }).catch(() => null);
    if (generation !== this.generation || !saved?.text || this.items.has(key)) return;
    this.items.set(key, saved);
    this.showing.add(key);
    this.rerender();
  }

  private async translate(key: string, refresh: boolean): Promise<void> {
    const source = this.sources.get(key);
    if (!source) return;
    const generation = this.generation;
    this.asked.add(key);
    this.showing.add(key);
    this.items.set(key, null);
    this.rerender();
    const result = await api<Translation>('/api/translate', { kind: this.kind, ...source, refresh })
      .catch((error: Error) => ({ error: error.message }));
    if (generation !== this.generation) return;
    this.items.set(key, result);
    this.rerender();
  }
}
