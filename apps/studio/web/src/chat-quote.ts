/**
 * 「对话」页里引用文字：在对话记录（模型回复、自己发的话）里选中词句，浮出「引用」，
 * 点一下把它放进输入框光标处——一行的写成「…」，多行的写成 Markdown 引用块（> …）。
 */
import { $ } from './dom.js';

const bar = () => $('#chatQuoteBar');
const turns = () => document.querySelector<HTMLElement>('[data-panel="chat"] #turns');
let picked = '';
/** 输入框失焦时的光标（WebKit 失焦后 selectionStart 不可靠）；没有记下时插到末尾。 */
let caret: { box: HTMLTextAreaElement; start: number; end: number } | null = null;

/** 选区在对话记录里时取它的文字。 */
function readSelection(): string {
  const selection = getSelection();
  const box = turns();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0 || !box) return '';
  const range = selection.getRangeAt(0);
  if (!box.contains(range.commonAncestorContainer)) return '';
  return selection.toString().replace(/\u00a0/g, ' ').trim();
}

function hide(): void {
  picked = '';
  bar().hidden = true;
}

function show(text: string): void {
  picked = text;
  const el = bar();
  el.innerHTML = '<button type="button">引用</button>';
  el.hidden = false;
  const rect = getSelection()!.getRangeAt(0).getBoundingClientRect();
  const top = rect.top - el.offsetHeight - 8 >= 8 ? rect.top - el.offsetHeight - 8 : rect.bottom + 8;
  el.style.top = `${top}px`;
  el.style.left = `${Math.max(8, Math.min(rect.left, innerWidth - el.offsetWidth - 8))}px`;
}

/** 插进输入框：一行的用「」括起；多行的每行加「> 」，另起一行开始、后面空一行。 */
function insert(text: string): void {
  const textarea = document.querySelector<HTMLTextAreaElement>('#chatForm textarea');
  if (!textarea) return;
  const lines = text.split(/\n+/).map((line) => line.trim()).filter(Boolean);
  const [start, end] = caret?.box === textarea ? [caret.start, caret.end] : [textarea.value.length, textarea.value.length];
  const before = textarea.value.slice(0, start);
  let piece: string;
  if (lines.length > 1) {
    piece = `${before && !before.endsWith('\n') ? '\n' : ''}${lines.map((line) => `> ${line}`).join('\n')}\n\n`;
  } else {
    piece = `「${lines[0]}」`;
  }
  textarea.focus();
  textarea.setRangeText(piece, start, end, 'end');
  textarea.dispatchEvent(new Event('input'));
}

export function setupChatQuote(): void {
  const panel = $('[data-panel="chat"]');
  panel.addEventListener('mouseup', (event) => {
    if (!(event.target as Element).closest?.('#turns')) return;
    // 等浏览器定好选区（双击选词、点在选区里取消选择）再读
    setTimeout(() => {
      const text = readSelection();
      if (text) show(text); else hide();
    });
  });
  panel.addEventListener('focusout', (event) => {
    const box = event.target as HTMLTextAreaElement;
    if (box.matches?.('#chatForm textarea')) caret = { box, start: box.selectionStart, end: box.selectionEnd };
  });
  // 点按钮不清掉选区
  bar().addEventListener('mousedown', (event) => event.preventDefault());
  bar().addEventListener('click', () => {
    const text = picked;
    hide();
    getSelection()?.removeAllRanges();
    if (text) insert(text);
  });
  document.addEventListener('selectionchange', () => { if (picked && !readSelection()) hide(); });
  // 对话记录滚动（含模型回复框里的滚动）时收起
  panel.addEventListener('scroll', () => { if (picked) hide(); }, true);
  addEventListener('keydown', (event) => { if (event.key === 'Escape' && picked) hide(); });
}
