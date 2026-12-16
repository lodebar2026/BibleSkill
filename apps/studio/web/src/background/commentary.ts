/**
 * 「背景」页的背景注释（扩展的 background.commentary）：小节展开时才取，比较慢，单独载入。
 * 每段可切换「原文 | 译文」（translate.ts，AI 译成中文并存盘）。
 */
import { api } from '../api.js';
import { esc } from '../dom.js';
import { state } from '../state.js';
import { Translations } from '../translate.js';
import { bg } from './store.js';

type Commentary = { reference?: string; sections: Array<{ ref: string; text: string }>; error?: string };

let key: string | null = null;
let data: Commentary | null = null;
let rerender: () => void = () => {};
const translations = new Translations('background', () => rerender());

const paragraphs = (text: string) => text.split(/\n\s*\n|\n/).map((line) => line.trim()).filter(Boolean).map((line) => `<p>${esc(line)}</p>`).join('');

function ensure(): void {
  const range = bg.range;
  if (!range) return;
  const current = `${range.start}-${range.end}`;
  if (current === key) return;
  key = current;
  data = null;
  translations.clear();
  void api<Commentary>(`/api/background/commentary?start=${range.start}&end=${range.end}`)
    .catch((error: Error) => ({ sections: [], error: error.message }))
    .then((result) => {
      if (key !== current) return;
      data = result;
      rerender();
    });
}

export const commentaryConfigured = () => Boolean(state.server?.background?.commentary);

export function commentaryHtml(onChange: () => void): string {
  rerender = onChange;
  if (!commentaryConfigured()) return '<p class="muted small">背景注释需要扩展（ext.json 的 background.commentary）。</p>';
  ensure();
  if (!data) return '<p class="muted small">载入中…</p>';
  if (data.error) return `<p class="muted small">${esc(data.error)}</p>`;
  if (!data.sections.length) return '<p class="muted small">本段没有背景注释。</p>';
  const title = data.reference ? `背景注释 · ${data.reference}` : '背景注释';
  return data.sections.map((section, i) => {
    const trKey = `${key}|${i}`;
    return `<article class="bg-comm"><header><b>${esc(section.ref)}</b><span class="spacer"></span>${translations.toggle(trKey)}</header>`
      + translations.body(trKey, { title, text: section.text, context: `${title} ${section.ref}` }, paragraphs(section.text), paragraphs) + '</article>';
  }).join('');
}

export const bindCommentary = (root: HTMLElement) => translations.bind(root);
