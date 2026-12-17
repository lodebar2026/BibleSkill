/** 「子句」面板：选中子句的原文、挂接、主语 / 谓语范围、句型、状态、主线、说明，以及逻辑关系。 */
import { LOGIC_LABELS, LOGIC_RELATIONS } from '@bs/core/logic';
import type { ClauseEntity } from '@bs/core';
import { $, clauseLabel, esc } from '../dom.js';
import { edit } from '../edit.js';
import { pick } from '../diagram.js';
import { state } from '../state.js';

const panel = () => $('[data-panel="clause"]');
const STATUS = { accepted: '已确认', ambiguous: '有歧义', 'needs-review': '待复核' } as const;

function wordsText(clause: ClauseEntity, range: string | null): string {
  if (!range) return '—';
  // 谓语可分几段（a-b,c），段与段之间用 … 隔开
  const segments = range.split(',').map((part) => { const [first, last = first] = part.split('-'); return [first, last]; });
  const words = state.words(clause);
  return segments.map(([first, last]) => words.filter((word) => word.id >= first && word.id <= last).map((word) => word.text).join(' '))
    .filter(Boolean).join(' … ') || range;
}

function render(focusLogic = false): void {
  const clause = state.clause(state.selected);
  if (!clause) {
    panel().innerHTML = '<p class="muted">在结构图上点一个子句框。右键词或框有切分、合并、改挂等操作。</p>';
    return;
  }
  const source = state.words(clause).map((word) => `${word.text}${word.after}`).join('').trim();
  const parent = clause.parentId ? `${clauseLabel(clause.parentId)}${clause.modifies ? ` · 修饰「${esc(wordsText(state.clause(clause.parentId) ?? clause, clause.modifies))}」` : ''}` : '顶层';
  const logic = clause.logic ?? null;
  panel().innerHTML = `
    <h3>${esc(clauseLabel(clause.id))} <span class="tag ${clause.status}">${STATUS[clause.status]}</span> <span class="muted small">${esc(clause.sources.join(' · '))}</span></h3>
    <p class="source o">${esc(source)}</p>
    <dl class="kv">
      <dt>挂接</dt><dd>${parent} <button type="button" data-act="reparent" class="link">改挂…</button>${clause.parentId ? ' <button type="button" data-act="top" class="link">改为顶层</button>' : ''}</dd>
      <dt>主语</dt><dd class="o">${esc(wordsText(clause, clause.subjectRange))} ${clause.subjectRange ? '<button type="button" data-act="clearSubject" class="link">清除</button>' : ''}<span class="muted small">（右键词设定）</span></dd>
      <dt>谓语</dt><dd class="o">${esc(wordsText(clause, clause.verbRange))} ${clause.verbRange ? '<button type="button" data-act="clearVerb" class="link">清除</button>' : ''}</dd>
    </dl>
    <form id="clauseFields" class="fields">
      <label>句型 <input name="type" value="${esc(clause.type)}" placeholder="${state.data?.isOT ? '如 WayX、NmCl' : '新约不填'}"></label>
      <label>状态 <select name="status">${Object.entries(STATUS).map(([value, label]) => `<option value="${value}"${clause.status === value ? ' selected' : ''}>${label}</option>`).join('')}</select></label>
      <label>主线 <select name="mainline">
        <option value=""${clause.mainline == null ? ' selected' : ''}>按动词形式</option>
        <option value="true"${clause.mainline === true ? ' selected' : ''}>在主线</option>
        <option value="false"${clause.mainline === false ? ' selected' : ''}>离线</option>
      </select></label>
      <label class="inline"><input type="checkbox" name="alone"${clause.alone ? ' checked' : ''}> 独立成句（alone）</label>
      <label>说明 <textarea name="note" rows="3">${esc(clause.note)}</textarea></label>
      <label>与 Macula 不同的理由（seedDiff） <textarea name="seedDiff" rows="2">${esc(clause.seedDiff ?? '')}</textarea></label>
      <div class="actions"><button type="submit" class="primary">保存字段</button></div>
    </form>
    <form id="logicForm" class="fields">
      <h4>逻辑关系</h4>
      <label>关系 <select name="relation"><option value="">（无）</option>${LOGIC_RELATIONS.map((relation) => `<option value="${relation}"${logic?.relation === relation ? ' selected' : ''}>${LOGIC_LABELS[relation]}</option>`).join('')}</select></label>
      <label>关联到 <span class="row"><input name="target" value="${esc(logic?.target ?? '')}" placeholder="子句 id，或 首id-末id"><button type="button" data-act="pickTarget">点选</button><button type="button" data-act="pickEnd">到…</button></span></label>
      <p class="muted small">${logic ? `现为：${LOGIC_LABELS[logic.relation]} → ${esc(logic.target.split('-').map(clauseLabel).join('–'))}` : ''}</p>
      <label>说明 <input name="note" value="${esc(logic?.note ?? '')}"></label>
      <div class="actions"><button type="submit" class="primary">保存逻辑关系</button></div>
    </form>
    ${clause.reviewReasons?.length ? `<h4>复核原因</h4><ul class="small">${clause.reviewReasons.map((reason) => `<li>${esc(reason)}</li>`).join('')}</ul>` : ''}
    ${clause.alternatives.length ? `<h4>其他读法</h4><ul class="small">${clause.alternatives.map((alt) => `<li>${esc(alt.summary)}${alt.basis ? `<span class="muted">（${esc(alt.basis)}）</span>` : ''}</li>`).join('')}</ul>` : ''}`;
  bind(clause);
  if (focusLogic) {
    $('#logicForm').scrollIntoView({ block: 'start' });
    $<HTMLSelectElement>('#logicForm [name="relation"]').focus();
  }
}

function bind(clause: ClauseEntity): void {
  const id = clause.id;
  const act = (name: string, run: () => unknown) => panel().querySelector(`[data-act="${name}"]`)?.addEventListener('click', () => void run());
  act('reparent', async () => {
    const target = await pick('word', '点母句里被这一句修饰的词（Esc 取消）');
    if (target && target.clauseId !== id) await edit('clauses', id, { kind: 'setParent', clauseId: id, parentId: target.clauseId, modifies: target.wordId ?? null });
  });
  act('top', () => edit('clauses', id, { kind: 'setParent', clauseId: id, parentId: null, modifies: null }));
  act('clearSubject', () => edit('clauses', id, { kind: 'setRange', clauseId: id, field: 'subjectRange', first: null }));
  act('clearVerb', () => edit('clauses', id, { kind: 'setRange', clauseId: id, field: 'verbRange', first: null }));
  const targetInput = $<HTMLInputElement>('#logicForm [name="target"]');
  act('pickTarget', async () => {
    const target = await pick('clause', '点逻辑上关联的子句');
    if (target) targetInput.value = target.clauseId;
  });
  act('pickEnd', async () => {
    const start = targetInput.value.split('-')[0];
    if (!start) return;
    const end = await pick('clause', '点这一段的最后一个子句');
    if (end) targetInput.value = end.clauseId === start ? start : `${start}-${end.clauseId}`;
  });
  $<HTMLFormElement>('#clauseFields').addEventListener('submit', (event) => {
    event.preventDefault();
    const form = new FormData(event.target as HTMLFormElement);
    const mainline = form.get('mainline') === '' ? null : form.get('mainline') === 'true';
    void edit('clauses', id, {
      kind: 'setFields', clauseId: id, fields: {
        type: String(form.get('type') ?? ''), status: form.get('status'), mainline, alone: form.get('alone') === 'on',
        note: String(form.get('note') ?? ''), seedDiff: String(form.get('seedDiff') ?? '').trim() || null,
      },
    });
  });
  $<HTMLFormElement>('#logicForm').addEventListener('submit', (event) => {
    event.preventDefault();
    const form = new FormData(event.target as HTMLFormElement);
    const relation = String(form.get('relation') ?? '');
    const target = String(form.get('target') ?? '').trim();
    const note = String(form.get('note') ?? '').trim();
    void edit('clauses', id, { kind: 'setLogic', clauseId: id, logic: relation && target ? { relation, target, ...(note ? { note } : {}) } : null });
  });
}

export function setupClausePanel(): void {
  state.on('select', () => render());
  state.on('data', () => render());
  addEventListener('bs:tab', (event) => {
    const { tab, hint } = (event as CustomEvent).detail;
    if (tab === 'clause' && hint === 'logic') render(true);
  });
  render();
}
