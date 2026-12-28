/** 「译文」面板：选中子句所在译文行的文字（补词用 [ ]）、说明、补词说明、段落标题、对照，合并 / 拆分行，改动记录。 */
import { clauseBrief, clauseLog, clauseNote, parseFormatted, segmentsMarkup, suppliedNotes } from '@bs/core/segments';
import type { ClauseText } from '@bs/core';
import { api } from '../api.js';
import { $, $$, clauseLabel, esc, time } from '../dom.js';
import { diffHtml } from '../diff.js';
import { edit } from '../edit.js';
import { state } from '../state.js';

const panel = () => $('[data-panel="translation"]');
const keyOf = (text: ClauseText) => `${text.bcv}${text.sub}`;
const markupOf = (formatted: string) => segmentsMarkup(parseFormatted(formatted));

/** 子句所在的译文行（合并时是首句那一行）。 */
export function rowOf(clauseId: string): { row: ClauseText; verse: ClauseText[] } | null {
  const bcv = Number(clauseId.match(/^\d+/)![0]);
  const verse = (state.chapterOf(clauseId)?.texts ?? []).filter((text) => text.bcv === bcv).sort((a, b) => a.sub.localeCompare(b.sub));
  const index = verse.findIndex((text) => keyOf(text) === clauseId);
  for (let i = index; i >= 0; i -= 1) {
    if (verse[i].translationSpan > 0) {
      return i + verse[i].translationSpan > index ? { row: verse[i], verse } : null;
    }
  }
  return null;
}

type HistoryEntry = { at: string; origin: string; before: ClauseText | string | null; after: ClauseText | string | null };
const historyText = (value: ClauseText | string) => (typeof value === 'string' ? value : value.translationSpan === 0 ? '（并入上一句）' : markupOf(value.formatted));

async function renderHistory(key: string): Promise<void> {
  const box = $('#textHistory');
  if (!box || !state.data) return;
  const entries = await api<HistoryEntry[]>(`/api/history?book=${encodeURIComponent(state.data.bookName)}&key=${key}`).catch(() => []);
  // 只列译文真有变化的记录：只动了说明、来源等、显示出来前后一样的不列
  const items = entries.map((entry) => ({ entry, diff: diffHtml(entry.before === null ? null : historyText(entry.before), entry.after === null ? null : historyText(entry.after)) }))
    .filter((item) => item.diff).slice(0, 30);
  box.innerHTML = items.length === 0 ? '<p class="muted small">没有改动记录。</p>' : `<ol class="history">${items.map(({ entry, diff }) => `
    <li><span class="tag ${entry.origin}">${entry.origin === 'human' ? '人工' : entry.origin === 'ai' ? 'AI' : esc(entry.origin)}</span> <span class="muted small">${time(entry.at)}</span>
      ${diff}</li>`).join('')}</ol>`;
}

function render(): void {
  const clauseId = state.selected;
  if (!clauseId || !state.clause(clauseId)) {
    panel().innerHTML = '<p class="muted">在结构图上点一个子句框。</p>';
    return;
  }
  const found = rowOf(clauseId);
  if (!found) {
    panel().innerHTML = `<p class="muted">${esc(clauseLabel(clauseId))} 还没有译文：用「译读」只勾「翻译」，或在「对话」里让 AI 翻译。</p>`;
    return;
  }
  const { row, verse } = found;
  const key = keyOf(row);
  const segments = parseFormatted(row.formatted);
  const supplied = suppliedNotes(segments);
  const words = new Map((state.data?.words ?? []).map((word) => [word.id, word.text]));
  const tokensText = (tokens: string) => {
    // 隔开的几段（动词 + 它带的介词）用「…」连接
    return tokens.split(',').map((part) => {
      const [first, last = first] = part.split('-');
      return (state.data?.words ?? []).filter((word) => word.id >= first && word.id <= last).map((word) => word.text).join(' ') || words.get(first) || part;
    }).join(' … ');
  };
  const covered = verse.slice(verse.indexOf(row), verse.indexOf(row) + row.translationSpan).map((text) => clauseLabel(keyOf(text)));
  panel().innerHTML = `
    <h3>${esc(covered.join('、'))} <span class="muted small">${esc(row.sources.join(' · '))}</span></h3>
    <p class="verse">${verse.filter((text) => text.translationSpan > 0).map((text) => `<span class="${text === row ? 'cur' : ''}">${esc(markupOf(text.formatted))}</span>`).join(' ')}</p>
    <form id="textForm" class="fields">
      <label>译文（补出的词用 [ ] 标出） <textarea name="markup" rows="3">${esc(segmentsMarkup(segments))}</textarea></label>
      <div id="suppliedNotes">${supplied.map((item) => `<label>补词「${esc(item.text)}」的说明（给读者） <input data-supplied="${esc(item.text)}" value="${esc(item.note ?? '')}"></label><label>补词「${esc(item.text)}」的翻译记录 <input data-supplied-log="${esc(item.text)}" value="${esc(item.log ?? '')}"></label>`).join('')}</div>
      <label>短注（译文里用括号直接显示，15 字内） <input name="brief" value="${esc(clauseBrief(segments))}"></label>
      <label>说明（给读者看，点开才显示） <textarea name="note" rows="2">${esc(clauseNote(segments))}</textarea></label>
      <label>翻译记录（为什么这样译，不公开） <textarea name="log" rows="2">${esc(clauseLog(segments))}</textarea></label>
      <div class="actions"><button type="submit" class="primary">保存译文</button></div>
    </form>
    <form id="titleForm" class="fields row">
      <label>段落标题 <input name="title" value="${esc(row.paraTitle ? parseFormatted(row.paraTitle).map((segment) => segment.text).join('') : '')}" placeholder="（不是段首就空着）"></label>
      <button type="submit">保存</button>
    </form>
    <div class="actions left">
      <button type="button" data-act="merge">与下一行合并</button>
      ${row.translationSpan > 1 ? '<button type="button" data-act="split">拆出最后一句…</button>' : ''}
    </div>
    <form id="splitForm" class="fields" hidden>
      <label>留给前面几句 <textarea name="kept" rows="2">${esc(segmentsMarkup(segments))}</textarea></label>
      <label>拆出的最后一句 <textarea name="detached" rows="2"></textarea></label>
      <div class="actions"><button type="submit" class="primary">拆分</button></div>
    </form>
    <h4>用词对照</h4>
    ${row.renderings.length === 0 ? '<p class="muted small">没有对照。</p>' : `<table class="renderings"><tbody>${row.renderings.map((rendering) => `
      <tr data-tokens="${esc(rendering.tokens)}"><td class="o">${esc(tokensText(rendering.tokens))}</td>
        <td><input data-field="zh" value="${esc(rendering.zh)}"></td>
        <td><input data-field="brief" value="${esc(rendering.brief ?? '')}" placeholder="短注" title="短注：在译文里用括号直接显示，15 字内"><input data-field="note" value="${esc(rendering.note ?? '')}" placeholder="给读者的说明" title="给读者的说明"><input data-field="log" value="${esc(rendering.log ?? '')}" placeholder="翻译记录" title="翻译记录：为什么这样选词，不公开"></td>
        <td><button type="button" data-act="saveRendering" title="保存">✓</button><button type="button" data-act="dropRendering" title="删除这条">×</button></td></tr>`).join('')}</tbody></table>`}
    ${row.alternatives.length ? `<h4>其他译法</h4><ul class="small">${row.alternatives.map((alt) => `<li>${esc(alt.text)} <span class="muted">（${esc(alt.kind)}：${esc(alt.basis)}）</span></li>`).join('')}</ul>` : ''}
    <h4>改动记录</h4><div id="textHistory"><p class="muted small">载入中…</p></div>`;
  bind(key);
  void renderHistory(key);
}

function bind(key: string): void {
  $<HTMLFormElement>('#textForm').addEventListener('submit', (event) => {
    event.preventDefault();
    const form = new FormData(event.target as HTMLFormElement);
    const supplied = $$<HTMLInputElement>('[data-supplied]').map((input) => ({ text: input.dataset.supplied!, note: input.value.trim(),
      log: $$<HTMLInputElement>('[data-supplied-log]').find((other) => other.dataset.suppliedLog === input.dataset.supplied)?.value.trim() ?? '' }));
    void edit('texts', key, { kind: 'updateText', key, markup: String(form.get('markup') ?? ''), note: String(form.get('note') ?? ''), log: String(form.get('log') ?? ''), brief: String(form.get('brief') ?? ''), supplied });
  });
  $<HTMLFormElement>('#titleForm').addEventListener('submit', (event) => {
    event.preventDefault();
    const title = String(new FormData(event.target as HTMLFormElement).get('title') ?? '').trim();
    void edit('texts', key, { kind: 'paraTitle', key, title: title || null });
  });
  panel().querySelector('[data-act="merge"]')?.addEventListener('click', () => void edit('texts', key, { kind: 'mergeText', key }));
  panel().querySelector('[data-act="split"]')?.addEventListener('click', () => { $('#splitForm').hidden = false; });
  $<HTMLFormElement>('#splitForm').addEventListener('submit', (event) => {
    event.preventDefault();
    const form = new FormData(event.target as HTMLFormElement);
    void edit('texts', key, { kind: 'splitText', key, kept: String(form.get('kept') ?? ''), detached: String(form.get('detached') ?? '') });
  });
  for (const row of $$('tr[data-tokens]', panel())) {
    const tokens = row.dataset.tokens!;
    row.querySelector('[data-act="saveRendering"]')!.addEventListener('click', () => {
      const zh = $<HTMLInputElement>('[data-field="zh"]', row).value;
      const note = $<HTMLInputElement>('[data-field="note"]', row).value.trim();
      const brief = $<HTMLInputElement>('[data-field="brief"]', row).value.trim();
      const log = $<HTMLInputElement>('[data-field="log"]', row).value.trim();
      void edit('texts', key, { kind: 'updateRendering', key, tokens, patch: { zh, note, log, brief } });
    });
    row.querySelector('[data-act="dropRendering"]')!.addEventListener('click', () => void edit('texts', key, { kind: 'updateRendering', key, tokens, patch: null }));
  }
}

export function setupTranslationPanel(): void {
  state.on('select', render);
  state.on('data', () => {
    if (!panel().contains(document.activeElement)) render();
  });
  render();
}
