/**
 * 「复核」面板：本范围待复核、有歧义的子句，各自的原因（模型的理由、推翻的 Macula 检查）。
 * 待复核的句子下面直接有说明输入框（可空）与「复核通过」按钮，点按钮（或在输入框里回车）就写入。
 * 同 pnpm clause-review 的 --note：status 改为 accepted，sources 加 human，之后重提不再降级。
 */
import { api } from '../api.js';
import { $, $$, clauseLabel, esc, toast } from '../dom.js';
import { reloadDiagram } from '../diagram.js';
import { state } from '../state.js';
import { showTab } from '../tabs.js';

const panel = () => $('[data-panel="review"]');

export async function acceptReview(clauseId: string, note?: string): Promise<void> {
  if (!state.data) return;
  try {
    await api('/api/review/accept', { bookName: state.data.bookName, clauseId, note });
    toast(`${clauseLabel(clauseId)} 复核通过`);
    await state.reload();
    reloadDiagram();
  } catch (error) {
    toast((error as Error).message, 'error');
  }
}

function render(): void {
  const clauses = state.clauses().filter((clause) => clause.status !== 'accepted');
  const pending = clauses.filter((clause) => clause.status === 'needs-review').length;
  const badge = $('#reviewCount');
  badge.hidden = pending === 0;
  badge.textContent = String(pending);
  if (!state.data) {
    panel().innerHTML = '<p class="muted">先打开一章。</p>';
    return;
  }
  if (clauses.length === 0) {
    panel().innerHTML = '<p class="muted">本范围没有待复核或有歧义的子句。</p>';
    return;
  }
  panel().innerHTML = clauses.map((clause) => {
    const source = state.words(clause).map((word) => `${word.text}${word.after}`).join('').trim();
    const review = clause.status === 'needs-review';
    return `<article class="review${clause.id === state.selected ? ' cur' : ''}" data-id="${clause.id}">
      <h4><button type="button" class="link" data-act="go">${esc(clauseLabel(clause.id))}</button> <span class="tag ${clause.status}">${review ? '待复核' : '有歧义'}</span></h4>
      <p class="source o small">${esc(source)}</p>
      ${clause.seedDiff ? `<p class="small"><b>模型的理由：</b>${esc(clause.seedDiff)}</p>` : ''}
      ${(clause.reviewReasons ?? []).map((reason) => `<p class="small"><b>推翻的检查：</b>${esc(reason)}</p>`).join('')}
      ${clause.alternatives.map((alt) => `<p class="small"><b>另一读法：</b>${esc(alt.summary)}</p>`).join('')}
      ${review ? '<input class="review-note" data-field="note" placeholder="复核说明（可空）">' : ''}
      <div class="actions left">
        ${review ? '<button type="button" class="primary" data-act="accept">复核通过</button>' : ''}
        <button type="button" data-act="ask">问 AI</button>
      </div>
    </article>`;
  }).join('');
  for (const article of $$('article.review', panel())) {
    const id = article.dataset.id!;
    article.querySelector('[data-act="go"]')!.addEventListener('click', () => state.select(id));
    const note = article.querySelector<HTMLInputElement>('[data-field="note"]');
    const accept = () => {
      const text = note!.value.trim() || undefined;
      (document.activeElement as HTMLElement | null)?.blur();  // 焦点留在面板里时数据刷新不重画，通过的这句会留在列表里
      void acceptReview(id, text);
    };
    article.querySelector('[data-act="accept"]')?.addEventListener('click', accept);
    note?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) accept();
    });
    article.querySelector('[data-act="ask"]')!.addEventListener('click', () => {
      state.select(id);
      showTab('chat', 'focus');
    });
  }
}

/** 打开「复核」页并定位到这一句（只显示原因，不复核）。 */
export function showReview(clauseId: string): void {
  state.select(clauseId);
  showTab('review');
  const article = panel().querySelector<HTMLElement>(`article.review[data-id="${clauseId}"]`);
  article?.scrollIntoView({ block: 'nearest' });
}

export function setupReviewPanel(): void {
  state.on('data', () => {
    if (!panel().contains(document.activeElement)) render();
  });
  state.on('select', () => $$('article.review', panel()).forEach((article) => article.classList.toggle('cur', article.dataset.id === state.selected)));
  render();
}
