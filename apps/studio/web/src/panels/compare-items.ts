/**
 * 「对照」页里对照纠错的部分：参照项目这一节的译文与子句切分，以及差异条目（comparison.json）。
 * 条目可以「接受」（标 accepted，把改法预填进对话，看过再发给模型重做）、「不改」（dismissed）、「问 AI」。
 */
import type { ComparisonItem, ComparisonVerse } from '@bs/core/comparison-schema';
import { api } from '../api.js';
import { diffHtml } from '../diff.js';
import { $$, esc, toast } from '../dom.js';
import { state } from '../state.js';
import { prefillChat } from './chat.js';

export type ReferenceVerse = { name: string; label: string; text: string; clauses: Array<{ id: string; type: string; words: string; text?: string }>; error?: string };

const KIND: Record<ComparisonItem['kind'], string> = { lexical: '用词', grammar: '语法', syntax: '句法', meaning: '意思', omission: '漏译', addition: '增译' };
const VERDICT: Record<ComparisonItem['verdict'], string> = { 'ours-wrong': '本译有误', 'theirs-wrong': '参照有误', 'both-ok': '两可', unsure: '待定' };
const STATUS: Record<ComparisonItem['status'], string> = { open: '', accepted: '已采纳', dismissed: '不改' };

export function referenceCards(references: ReferenceVerse[]): string {
  return references.map((ref) => `<article class="version reference" data-version="${esc(ref.name)}">
    <header><b>${esc(ref.label)}</b> <span class="muted small">参照项目</span></header>
    ${ref.error ? `<p class="error small">${esc(ref.error)}</p>` : `<p class="text">${esc(ref.text || '（没有这一节的译文）')}</p>`}
    ${ref.clauses.length > 0 ? `<details class="ref-clauses"><summary class="small">子句切分（${ref.clauses.length}）</summary>
      ${ref.clauses.map((clause) => `<div class="ref-clause"><b>${esc(clause.id)}</b> <span class="muted small">${esc(clause.type)}</span>
        <span class="src">${esc(clause.words)}</span>${clause.text ? `<span class="zh">${esc(clause.text)}</span>` : ''}</div>`).join('')}
    </details>` : ''}
  </article>`).join('');
}

function itemCard(item: ComparisonItem): string {
  const verse = item.id.split('-')[0];
  const label = `${Number(verse.slice(-6, -3))}:${Number(verse.slice(-3))}${item.sub ?? ''}`;
  return `<article class="cmp-item ${item.severity} ${item.status}" data-id="${esc(item.id)}">
    <header>
      <b>${esc(label)}</b>
      <span class="tag kind">${KIND[item.kind]}</span>
      <span class="tag verdict ${item.verdict}">${VERDICT[item.verdict]}</span>
      ${item.severity === 'major' ? '<span class="tag major">重要</span>' : ''}
      <span class="muted small">${esc(item.source)}</span>
      <span class="spacer"></span>${STATUS[item.status] ? `<span class="muted small">${STATUS[item.status]}</span>` : ''}
    </header>
    <div class="pair"><span class="muted small">本译</span> ${esc(item.ours || '—')}</div>
    <div class="pair"><span class="muted small">参照</span> ${esc(item.theirs || '—')}</div>
    ${item.ours && item.theirs ? diffHtml(item.ours, item.theirs, 'small') : ''}
    <p class="reason">${esc(item.reason)}</p>
    ${item.fix ? `<p class="fix"><span class="muted small">改法${item.redo === 'analyze' ? '（先改子句分析）' : ''}</span> ${esc(item.fix)}</p>` : ''}
    ${item.note ? `<p class="muted small">说明：${esc(item.note)}</p>` : ''}
    <div class="actions left">
      ${item.status !== 'accepted' ? '<button type="button" class="primary" data-act="accept">接受</button>' : ''}
      ${item.status !== 'dismissed' ? '<button type="button" data-act="dismiss">不改</button>' : ''}
      ${item.status !== 'open' ? '<button type="button" data-act="reopen">重新打开</button>' : ''}
      <button type="button" data-act="ask">问 AI</button>
    </div>
  </article>`;
}

/** 这一节的差异条目；没对照过时提示在「译读」里勾选对照纠错。 */
export function itemsSection(verse: ComparisonVerse | null | undefined): string {
  if (verse === undefined) return '';
  if (verse === null) {
    return '<p class="muted small">这一节还没做过对照纠错（「译读」里勾选「对照纠错」，或在对话里用 bible-compare）。</p>';
  }
  const items = [...verse.items].sort((a, b) => Number(a.status !== 'open') - Number(b.status !== 'open') || Number(a.severity !== 'major') - Number(b.severity !== 'major'));
  return `<section class="cmp-items">
    <h4>对照纠错 <span class="muted small">${esc(verse.sources.join('、'))} · ${esc(verse.at.slice(0, 10))}</span></h4>
    ${items.length === 0 ? '<p class="muted small">没有重要差异。</p>' : items.map(itemCard).join('')}
  </section>`;
}

function chatAsk(item: ComparisonItem, kind: 'redo' | 'ask'): string {
  const verse = item.id.split('-')[0];
  const ref = `${state.data?.bookName ?? ''} ${Number(verse.slice(-6, -3))}:${Number(verse.slice(-3))}`;
  const diff = `${KIND[item.kind]}：本译「${item.ours}」，${item.source}「${item.theirs}」。${item.reason}`;
  if (kind === 'ask') {
    return `对照纠错 ${item.id}（${ref}${item.sub ?? ''}）${diff}\n`;
  }
  const how = item.redo === 'analyze' ? '先按 bible-analyze 重做这一节的子句分析，再按 bible-translate 重译' : '按 bible-translate 重译这一节';
  return `对照纠错 ${item.id} 已接受，${how}（${ref}）。${diff}\n改法：${item.fix ?? '（见上）'}`;
}

/** 给条目按钮接上动作；状态改了以后 reload 重取本节。 */
export function bindItems(root: HTMLElement, verse: ComparisonVerse | null | undefined, reload: () => void): void {
  if (!verse) return;
  const byId = new Map(verse.items.map((item) => [item.id, item]));
  const setStatus = async (id: string, status: ComparisonItem['status']) => {
    await api('/api/compare/status', { ids: [id], status }).catch((error: Error) => toast(error.message, 'error'));
    reload();
  };
  for (const article of $$<HTMLElement>('article.cmp-item', root)) {
    const item = byId.get(article.dataset.id!)!;
    const select = () => {
      const clauseId = item.sub ? `${item.id.split('-')[0]}${item.sub}` : null;
      if (clauseId) state.select(clauseId);
    };
    article.querySelector('[data-act="accept"]')?.addEventListener('click', () => {
      void setStatus(item.id, 'accepted').then(() => {
        if (item.verdict === 'ours-wrong') {
          select();
          prefillChat(chatAsk(item, 'redo'));
        }
      });
    });
    article.querySelector('[data-act="dismiss"]')?.addEventListener('click', () => void setStatus(item.id, 'dismissed'));
    article.querySelector('[data-act="reopen"]')?.addEventListener('click', () => void setStatus(item.id, 'open'));
    article.querySelector('[data-act="ask"]')?.addEventListener('click', () => {
      select();
      prefillChat(chatAsk(item, 'ask'));
    });
  }
}
