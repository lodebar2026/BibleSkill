/**
 * 对照阅读里选中原文词、译文文字，或点节号选整节；结构图里选中原文词（双击选一个词）：在选区上方浮出「问 AI」「改译」「查词」。
 * 「对话」页的引用跟着最后点的东西换（不切页签）：点原文词引用这个词（diagram.ts 调 quoteWords），点节号引用整节，
 * 选中子句（点结构图的框、在别的页选中）引用这个子句（quoteClause）。词与整节作为选中的文字发出（只回答、不改），
 * 子句作为针对的子句发出（照常可改）。结构图上右键一个词还有「问 AI 这个词…」（menu.ts 调 askWords，切到「对话」页）。
 * - 问 AI：把这段引用交给「对话」页（chat.ts 取 pendingQuote），模型带着它回答。
 *   换上了别的译本时（read-version.ts）引用带译本名，译文侧不给「改译」。
 * - 改译：就地写新译法，发 reviseWord 编辑，正文与用词对照一起改（@bs/core/revise）。整节只给「问 AI」。
 * - 查词（原文侧）：选区里的第一个词交给「词典」页（panels/lexicon.ts）。
 */
import { clauseOfWord } from '@bs/core/clause-words';
import { locateText, locateWords, type Revision } from '@bs/core/revise';
import { $, $$, chapterOfBcv, clauseLabel, esc, toast } from './dom.js';
import { edit } from './edit.js';
import { rowOf } from './panels/translation.js';
import { shownVersion } from './read-version.js';
import { state } from './state.js';
import { showTab } from './tabs.js';

export type Quote = { side: 'source' | 'translation'; text: string; startBcv: number; endBcv: number; wordIds?: string[]; row?: string; at?: number; version?: string };

let pending: Quote | null = null;
/** 没有选中的文字时引用选中的子句；点 × 后不引用，到下次点词、节号或选子句为止。 */
let clauseOff = false;
/** 工具条上的这段选区（整节时不给改译）。 */
let shown: { quote: Quote; wholeVerse: boolean } | null = null;

const bar = () => $('#quoteBar');
/** 对照阅读的原文译文（#textCard）与结构图（#canvas）都在 #diagram 里。 */
const card = () => document.querySelector<HTMLElement>('#diagram');

/** 「对话」页要带上的引用（选中的文字）。 */
export const pendingQuote = () => pending;

/** 没有选中的文字时，「对话」页针对的子句。 */
export const quotedClause = () => (pending || clauseOff ? null : state.selected);

const changed = () => dispatchEvent(new CustomEvent('bs:quote'));

/** 点引用条的 ×：什么都不引用，到下次点词、节号或选子句为止。 */
export function clearQuote(): void {
  pending = null;
  clauseOff = true;
  changed();
}

/** 发出一轮后：选中的文字用过即清，回到针对选中的子句。 */
export function consumeQuote(): void {
  pending = null;
  clauseOff = false;
  changed();
}

/** 引用换成选中的子句（state.select 之后调；同一个子句再点一次也换回它）。 */
export function quoteClause(): void {
  pending = null;
  clauseOff = false;
  changed();
}

/** 引用的显示：「15:1 原文「κατελθόντες」」，跨节写「15:1–2」。 */
export function quoteLabel(quote: Pick<Quote, 'side' | 'text' | 'startBcv' | 'endBcv' | 'version'>, max = 40): string {
  const ref = (bcv: number) => `${chapterOfBcv(bcv)}:${bcv % 1000}`;
  const range = quote.startBcv === quote.endBcv ? ref(quote.startBcv)
    : chapterOfBcv(quote.startBcv) === chapterOfBcv(quote.endBcv) ? `${ref(quote.startBcv)}–${quote.endBcv % 1000}` : `${ref(quote.startBcv)}–${ref(quote.endBcv)}`;
  const text = quote.text.length > max ? `${quote.text.slice(0, max)}…` : quote.text;
  return `${range} ${quote.side === 'source' ? '原文' : quote.version ?? '译文'}「${text}」`;
}

const elementOf = (node: Node) => (node instanceof Element ? node : node.parentElement);
const sourceSide = (el: Element | null) => el?.closest('#text, .vsrc, #canvas');
/** 原文词：对照阅读是 .tok，结构图是 .w。 */
const TOKENS = '#textCard .tok[data-id], #canvas .w[data-id]';
const transSide = (el: Element | null) => el?.closest('#trans, .vzh');

/** 选区边界落在元素上（container + 子节点下标）时，换成边界处的那个子节点。 */
function boundary(container: Node, offset: number, end: boolean): Node {
  if (container.nodeType === Node.TEXT_NODE) return container;
  return container.childNodes[end ? offset - 1 : offset] ?? container;
}

/** 节译文里某处所在的节：逐节对照看 .vrow，左右两栏找它前面最近的节号。 */
function verseAt(node: Node): number | null {
  const el = elementOf(node);
  const row = el?.closest<HTMLElement>('.vrow[data-bcv]');
  if (row) return Number(row.dataset.bcv);
  const column = el?.closest('#trans, #text');
  if (!column) return null;
  const before = $$<HTMLElement>('.vn[data-bcv]', column).filter((vn) => vn === el || (vn.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING));
  return before.length ? Number(before.at(-1)!.dataset.bcv) : null;
}

/** 选区里属于译文的文字（逐节对照跨节时跳过中间的原文；节号、注标不算）。 */
function translationText(range: Range): string {
  const walker = document.createTreeWalker(range.commonAncestorContainer, NodeFilter.SHOW_TEXT);
  let text = '';
  for (let node = walker.currentNode.nodeType === Node.TEXT_NODE ? walker.currentNode : walker.nextNode(); node; node = walker.nextNode()) {
    if (!range.intersectsNode(node)) continue;
    const el = node.parentElement;
    if (!transSide(el) || el?.closest('.vn, .nm, .hint')) continue;
    const value = node.textContent ?? '';
    const from = node === range.startContainer ? range.startOffset : 0;
    const to = node === range.endContainer ? range.endOffset : value.length;
    text += value.slice(from, to);
  }
  return text.trim();
}

/** 选区起点在它所在译文片段（data-row）里的偏移。 */
function offsetIn(piece: Element, range: Range): number {
  const head = document.createRange();
  head.selectNodeContents(piece);
  head.setEnd(range.startContainer, range.startOffset);
  return head.toString().length;
}

function readSelection(): Quote | null {
  const selection = getSelection();
  const box = card();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0 || !box) return null;
  const range = selection.getRangeAt(0);
  const start = elementOf(range.startContainer);
  if (!start || !box.contains(start)) return null;
  if (sourceSide(start)) {
    const scopeOf = (el: Element) => el.closest('#rows') ?? el.closest('#text') ?? el.closest('#canvas');
    const scope = scopeOf(start);
    const ids = $$<HTMLElement>(TOKENS, box).filter((tok) => scopeOf(tok) === scope && range.intersectsNode(tok)).map((tok) => tok.dataset.id!);
    return sourceQuote(ids);
  }
  if (!transSide(start)) return null;
  const text = translationText(range);
  const startBcv = verseAt(boundary(range.startContainer, range.startOffset, false));
  const endBcv = verseAt(boundary(range.endContainer, range.endOffset, true)) ?? startBcv;
  if (!text || !startBcv || !endBcv) return null;
  const piece = start.closest('[data-row]');
  const endPiece = elementOf(range.endContainer)?.closest('[data-row]');
  const sameRow = piece && endPiece && piece.getAttribute('data-row') === endPiece.getAttribute('data-row');
  return {
    side: 'translation', text, startBcv, endBcv,
    ...(shownVersion() ? { version: shownVersion()! } : {}),
    ...(piece && sameRow ? { row: piece.getAttribute('data-row')!, at: Number(piece.getAttribute('data-at')) + offsetIn(piece, range) } : {}),
  };
}

/** 针对子句的显示：「17:1a「Διοδεύσαντες δὲ …」」。 */
export function clauseQuoteLabel(clauseId: string, max = 40): string {
  const clause = state.clause(clauseId);
  const words = clause ? state.words(clause) : [];
  const text = words.map((word, i) => `${word.text}${i < words.length - 1 ? word.after : ''}`).join('').trim();
  return `${clauseLabel(clauseId)}${text ? `「${text.length > max ? `${text.slice(0, max)}…` : text}」` : ''}`;
}

/** 原文词的引用（按经文顺序，重复的只算一次）。 */
function sourceQuote(ids: string[]): Quote | null {
  const words = (state.data?.words ?? []).filter((word) => ids.includes(word.id));
  if (words.length === 0) return null;
  return {
    side: 'source', wordIds: words.map((word) => word.id), startBcv: words[0].bcv, endBcv: words.at(-1)!.bcv,
    text: words.map((word, i) => `${word.text}${i < words.length - 1 ? word.after : ''}`).join('').trim(),
  };
}

function hide(): void {
  shown = null;
  bar().hidden = true;
  bar().innerHTML = '';
}

function place(): void {
  const selection = getSelection();
  if (!selection || selection.rangeCount === 0) return;
  const rect = selection.getRangeAt(0).getBoundingClientRect();
  const el = bar();
  const top = rect.top - el.offsetHeight - 8 >= 8 ? rect.top - el.offsetHeight - 8 : rect.bottom + 8;
  el.style.top = `${top}px`;
  el.style.left = `${Math.max(8, Math.min(rect.left, innerWidth - el.offsetWidth - 8))}px`;
}

/** 查词：选区里的第一个原文词交给「词典」页。 */
function lookup(): void {
  const id = shown?.quote.wordIds?.[0];
  if (!id) return;
  hide();
  getSelection()?.removeAllRanges();
  state.setDictWord(id);
  showTab('lexicon');
}

function showButtons(quote: Quote, wholeVerse: boolean): void {
  shown = { quote, wholeVerse };
  const el = bar();
  const lookup = quote.side === 'source' && !wholeVerse ? '<button type="button" data-act="lookup">查词</button>' : '';
  el.innerHTML = `<button type="button" data-act="ask">问 AI</button>${wholeVerse || quote.version ? '' : '<button type="button" data-act="revise">改译</button>'}${lookup}`;
  el.hidden = false;
  place();
}

/** 把这几个原文词设为「对话」页的引用（点原文词时，diagram.ts）；不是原文词时不动。 */
export function quoteWords(ids: string[]): boolean {
  const quote = sourceQuote(ids);
  if (!quote) return false;
  pending = quote;
  changed();
  return true;
}

/** 引用这几个原文词并切到「对话」页（结构图右键「问 AI 这个词」）。 */
export function askWords(ids: string[]): void {
  if (quoteWords(ids)) showTab('chat', 'focus');
}

function ask(): void {
  if (!shown) return;
  pending = shown.quote;
  hide();
  changed();
  showTab('chat', 'focus');
}

/** 原文侧：选中的词所在译文行与要换掉的那段；定不到时返回原因。 */
function sourceRevision(quote: Quote): Revision | string {
  const ids = quote.wordIds ?? [];
  const clause = clauseOfWord(ids[0], state.clauses());
  const found = clause ? rowOf(clause.id) : null;
  if (!found) return '这一句还没有译文';
  const last = clauseOfWord(ids.at(-1)!, state.clauses());
  if (last && rowOf(last.id)?.row !== found.row) return '选中的词跨了两行译文：请分开改';
  try {
    return locateWords(found.row, ids);
  } catch (error) {
    return (error as Error).message;
  }
}

/** 译文侧：在这一节有译文的各行里定位（诗行分行的译文没有出处标记，按唯一出现处找）。 */
function textRevision(quote: Quote): Revision | string {
  const rows = (state.chapterOf(String(quote.startBcv))?.texts ?? []).filter((text) => text.bcv === quote.startBcv);
  if (quote.startBcv !== quote.endBcv) return '选中的文字跨了节：请在一节里选';
  try {
    return locateText(rows, quote.text, quote.row, quote.at);
  } catch (error) {
    return (error as Error).message;
  }
}

function openRevise(): void {
  if (!shown) return;
  const { quote } = shown;
  const revision = quote.side === 'source' ? sourceRevision(quote) : textRevision(quote);
  const el = bar();
  if (typeof revision === 'string') {
    el.innerHTML = `<span class="quote-error">${esc(revision)}</span>`;
    place();
    return;
  }
  const note = revision.covered.length === 1 ? revision.covered[0].note ?? '' : '';
  el.innerHTML = `<form class="quote-revise">
      ${quote.side === 'source' ? `<span class="o">${esc(quote.text)}</span>` : ''}
      <span class="muted">${quote.side === 'source' ? '现译' : ''}「${esc(revision.from)}」→</span>
      <input name="to" value="${esc(revision.from)}" size="8" required>
      ${quote.side === 'source' ? `<input name="note" value="${esc(note)}" placeholder="给读者的说明（可空）" size="14">` : ''}
      <button type="submit" class="primary">保存</button>
    </form>`;
  place();
  const form = $<HTMLFormElement>('form', el);
  const input = $<HTMLInputElement>('[name="to"]', form);
  input.focus();
  input.select();
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const to = String(data.get('to') ?? '').trim();
    if (!to || to === revision.from) {
      hide();
      return;
    }
    const op = quote.side === 'source'
      ? { kind: 'reviseWord', to, note: String(data.get('note') ?? '').trim(), tokens: quote.wordIds }
      : { kind: 'reviseWord', to, from: revision.from, bcv: quote.startBcv, key: revision.key, at: revision.at };
    hide();
    getSelection()?.removeAllRanges();
    void edit('texts', revision.key, op);
  });
}

/** 点节号：选中这一节（逐节对照是这节的原文；左右两栏是从这个节号到下一个节号）。 */
function selectVerse(vn: HTMLElement): void {
  const range = document.createRange();
  const line = vn.closest('.vsrc');
  if (line) {
    range.selectNodeContents(line);
    range.setStartAfter(vn);
  } else {
    const column = vn.closest('#trans, #text')!;
    const next = $$<HTMLElement>('.vn[data-bcv]', column).find((item) => vn.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_FOLLOWING);
    range.setStartAfter(vn);
    if (next) range.setEndBefore(next); else range.setEndAfter(column.lastChild!);
  }
  const selection = getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
}

export function setupQuote(): void {
  const diagram = $('#diagram');
  diagram.addEventListener('mouseup', (event) => {
    // 右键（macOS 会顺手选中光标下的词）只出右键菜单，不浮出工具条
    if (event.button !== 0) return;
    const vn = (event.target as Element).closest?.<HTMLElement>('#textCard .vn[data-bcv]');
    if (vn) selectVerse(vn);
    // 等浏览器定好选区（双击选词、点在选区里取消选择）再读
    setTimeout(() => {
      const quote = readSelection();
      // 点节号：引用直接换成整节（在 click 选中这节的子句之后）
      if (quote && vn) {
        pending = quote;
        changed();
      }
      if (quote) showButtons(quote, Boolean(vn)); else hide();
    });
  });
  bar().addEventListener('mousedown', (event) => {
    // 点按钮不清掉选区；输入框照常能点
    if (!(event.target as Element).closest('input')) event.preventDefault();
  });
  bar().addEventListener('click', (event) => {
    const act = (event.target as Element).closest<HTMLElement>('[data-act]')?.dataset.act;
    if (act === 'ask') ask();
    if (act === 'revise') openRevise();
    if (act === 'lookup') lookup();
  });
  document.addEventListener('selectionchange', () => {
    if (shown && !bar().contains(document.activeElement) && !readSelection()) hide();
  });
  diagram.addEventListener('scroll', () => { if (!bar().contains(document.activeElement)) hide(); });
  addEventListener('mousedown', (event) => { if (!bar().contains(event.target as Node) && !(event.target as Element).closest?.('#diagram')) hide(); });
  addEventListener('keydown', (event) => { if (event.key === 'Escape') hide(); });
  addEventListener('bs:view', hide);
  addEventListener('bs:range', () => { hide(); consumeQuote(); });
  // 别处选中子句（复核、对照、本轮改动的链接）：引用换成这个子句；结构图的点击另在 diagram.ts 里定
  state.on('select', quoteClause);
  state.on('reveal', quoteClause);  // 已选中的再点链接：引用同样换成这个子句
}
