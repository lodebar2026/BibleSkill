/** 结构图上的右键菜单：词上（切分、换行、主语 / 谓语范围、问 AI 这个词）与框上（合并、改挂、逻辑关系、复核、问 AI）。 */
import { $, esc, toast } from './dom.js';
import { edit } from './edit.js';
import { pick } from './diagram.js';
import { askWords } from './quote.js';
import { showReview } from './panels/review.js';
import { state } from './state.js';
import { showTab } from './tabs.js';

export type Item = { label: string; run: () => unknown; hint?: string } | 'sep';

function items(clauseId: string, wordId?: string): Item[] {
  const clause = state.clause(clauseId);
  if (!clause) return [];
  const list: Item[] = [];
  if (wordId) {
    const brs = (clause.br ?? '').split(',');
    list.push(
      { label: '在这个词前切分子句', run: () => edit('clauses', clauseId, { kind: 'split', wordId }), hint: '后半句与前半句同级' },
      { label: brs.includes(wordId) ? '取消这个词后的换行' : '在这个词后换行', run: () => edit('clauses', clauseId, { kind: 'toggleBr', wordId }) },
      { label: '主语从这个词起…', run: () => rangeFrom(clauseId, 'subjectRange', wordId) },
      { label: '谓语从这个词起…', run: () => rangeFrom(clauseId, 'verbRange', wordId) },
      ...(clause.verbRange ? [{ label: '再加一段谓语从这个词起…', run: () => rangeFrom(clauseId, 'verbRange', wordId, true), hint: '两个动词共用一个主语时（创 30:7 又怀孕、生了）' }] : []),
      'sep',
      { label: '问 AI 这个词…', run: () => askWords([wordId]), hint: '引用这个词到「对话」页；选中几个词再点浮出的「问 AI」可一起引用' },
      'sep',
    );
  }
  list.push(
    { label: '与下一句合并', run: () => edit('clauses', clauseId, { kind: 'mergeNext', clauseId }) },
    { label: '改挂到…', run: () => reparent(clauseId), hint: '点母句里被修饰的词' },
    ...(clause.parentId ? [{ label: '改为顶层（不挂）', run: () => edit('clauses', clauseId, { kind: 'setParent', clauseId, parentId: null, modifies: null }) }] : []),
    { label: '逻辑关系…', run: () => showTab('clause', 'logic') },
    ...(clause.status === 'needs-review' ? [{ label: '复核…', run: () => showReview(clauseId), hint: '看原因，写说明后复核通过' }] : []),
    'sep',
    { label: '改这句的译文', run: () => showTab('translation') },
    { label: '问 AI 这一句…', run: () => showTab('chat', 'focus') },
  );
  return list;
}

async function rangeFrom(clauseId: string, field: 'subjectRange' | 'verbRange', first: string, append = false): Promise<void> {
  const end = await pick('word', `点${field === 'subjectRange' ? '主语' : '谓语'}的最后一个词（只有一个词就点它自己）`);
  if (end?.wordId) {
    await edit('clauses', clauseId, { kind: 'setRange', clauseId, field, first, last: end.wordId, append });
  }
}

async function reparent(clauseId: string): Promise<void> {
  const target = await pick('word', '点母句里被这一句修饰的词（Esc 取消）');
  if (!target) return;
  if (target.clauseId === clauseId) {
    toast('不能挂在自己身上', 'error');
    return;
  }
  await edit('clauses', clauseId, { kind: 'setParent', clauseId, parentId: target.clauseId, modifies: target.wordId ?? null });
}

export function openMenu(at: { x: number; y: number }, clauseId: string, wordId?: string): void {
  showMenu(at, items(clauseId, wordId));
}

/** 在 at 处弹出一列菜单项（诗行视图的菜单、二级菜单也用它）。 */
export function showMenu(at: { x: number; y: number }, list: Item[]): void {
  const menu = $('#menu');
  menu.innerHTML = list.map((item, index) => (item === 'sep' ? '<hr>'
    : `<button type="button" data-index="${index}" title="${esc(item.hint ?? '')}">${esc(item.label)}</button>`)).join('');
  menu.hidden = false;
  menu.style.left = `${Math.max(8, Math.min(at.x, innerWidth - menu.offsetWidth - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(at.y, innerHeight - menu.offsetHeight - 8))}px`;
  menu.onclick = (event) => {
    const button = (event.target as Element).closest('button');
    if (!button) return;
    closeMenu();
    const item = list[Number(button.dataset.index)];
    if (item !== 'sep') void item.run();
  };
}

export function closeMenu(): void {
  $('#menu').hidden = true;
}

export function setupMenu(): void {
  addEventListener('mousedown', (event) => {
    if (!(event.target as Element).closest('#menu')) closeMenu();
  });
  addEventListener('keydown', (event) => { if (event.key === 'Escape') closeMenu(); });
  addEventListener('blur', closeMenu);
}
