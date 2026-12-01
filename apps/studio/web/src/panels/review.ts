/**
 * 「复核」面板：本范围待复核、有歧义的子句，各自的原因（模型的理由、推翻的 Macula 检查）。
 * 复核通过要两步：点「复核通过…」展开确认区（可写说明），再点「确认复核通过」才写入，免得误点。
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
      <div class="actions left">
        ${review ? '<button type="button" data-act="arm">复核通过…</button>' : ''}
        <button type="button" data-act="ask">问 AI</button>
      </div>
      ${review ? `<div class="confirm" hidden>
        <p class="small">看过上面的理由，确认 ${esc(clauseLabel(clause.id))} 的分析成立？</p>
        <input data-field="note" placeholder="复核说明（可空）">
        <div class="actions left"><button type="button" class="primary" data-act="accept">确认复核通过</button><button type="button" data-act="disarm">取消</button></div>
      </div>` : ''}
    </article>`;
  }).join('');
  for (const article of $$('article.review', panel())) {
    const id = article.dataset.id!;
    article.querySelector('[data-act="go"]')!.addEventListener('click', () => state.select(id));
    const confirmBox = article.querySelector<HTMLElement>('.confirm');
    article.querySelector('[data-act="arm"]')?.addEventListener('click', () => {
      confirmBox!.hidden = false;
      $<HTMLInputElement>('[data-field="note"]', article).focus();
    });
    article.querySelector('[data-act="disarm"]')?.addEventListener('click', () => { confirmBox!.hidden = true; });
    article.querySelector('[data-act="accept"]')?.addEventListener('click', () => void acceptReview(id, $<HTMLInputElement>('[data-field="note"]', article).value.trim() || undefined));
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
