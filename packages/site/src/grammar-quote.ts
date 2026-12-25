/**
 * 语法例句的原文：把稿子里的引文逐词对到公开库，按库里的词重新写出，每个词素带 data-id 供查词。
 * 稿子的引文取自本机的库，标点可能来自校勘本；网页只用公开库的词形与标点，所以比对时不看标点，写出时用库里的。
 */
import type { Token } from '@bs/core';
import { esc } from './html.js';

/** 标记：粗体（要讲的语法）、下划线（对照着看的）。 */
export type Mark = 'key' | 'ref' | null;
type Letter = { char: string; mark: Mark };

// 比对用的字母与附加符号（先拆成 NFD，不分大小写）；标点、空格、maqaf、段落标记不算
const LETTER = /[\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7\u05d0-\u05f2\u0300-\u034e\u0350-\u036f\u0370-\u0373\u0376-\u037d\u037f\u0386\u0388-\u03ff]/;
const letters = (text: string): string[] => [...text.normalize('NFD').toLowerCase()].filter((char) => LETTER.test(char));

/** 拆开 **粗体** 与 <ins>下划线</ins>。 */
export function markedRuns(cell: string): Array<{ text: string; mark: Mark }> {
  const runs: Array<{ text: string; mark: Mark }> = [];
  let mark: Mark = null;
  for (const part of cell.split(/(\*\*|<\/?ins>)/)) {
    if (part === '**') mark = mark === 'key' ? null : 'key';
    else if (part === '<ins>') mark = 'ref';
    else if (part === '</ins>') mark = null;
    else if (part) runs.push({ text: part, mark });
  }
  return runs;
}

/** 用省略号断开的几段，各段里的字母与标记；end 是这一段末尾有没有标点。 */
function segments(cell: string): Array<{ letters: Letter[]; end: boolean }> {
  const result: Array<{ letters: Letter[]; end: boolean }> = [{ letters: [], end: false }];
  for (const run of markedRuns(cell)) {
    run.text.split(/…+/).forEach((text, index) => {
      if (index > 0) result.push({ letters: [], end: false });
      const last = result.at(-1)!;
      last.letters.push(...letters(text).map((char) => ({ char, mark: run.mark })));
      if (text.trim()) last.end = /[.,;·\u0387\u037e]$/.test(text.trim());
    });
  }
  return result.filter((segment) => segment.letters.length > 0);
}

const open = (mark: Mark) => (mark ? `<mark class="m-${mark}">` : '');
const close = (mark: Mark) => (mark ? '</mark>' : '');

/** 照正文对不上时，逐个换上这一节的异文词再对（文稿有几处照别的版本的读法）；都不行才报错。 */
export function quoteWithVariants(cell: string, verse: Token[], variants: Token[]): { html: string; tokens: Token[] } {
  try {
    return quoteHtml(cell, verse);
  } catch (error) {
    for (const variant of variants) {
      const same = verse.find((token) => token.id === variant.id);
      // 编号加 v：同一页别处可能引到这个位置上正文的词，两张词卡不能相混
      const tried = [...verse.filter((token) => token !== same), { ...variant, id: `${variant.id}v`, after: same?.after ?? variant.after }].sort((a, b) => a.id.localeCompare(b.id));
      try {
        return quoteHtml(cell, tried);
      } catch {
        // 换下一个异文
      }
    }
    throw error;
  }
}

/** 引文的 HTML 与用到的词；对不上时抛错。 */
export function quoteHtml(cell: string, verse: Token[]): { html: string; tokens: Token[] } {
  const owner: number[] = [];
  const all: string[] = [];
  verse.forEach((token, index) => letters(token.surface).forEach((char) => {
    all.push(char);
    owner.push(index);
  }));
  const whole = all.join('');
  const used: Token[] = [];
  let from = 0;
  const parts = segments(cell).map((segment) => {
    const wanted = segment.letters.map((item) => item.char).join('');
    // 只认从词头起、到词尾止的
    let at = whole.indexOf(wanted, from);
    while (at >= 0 && !((at === 0 || owner[at - 1] !== owner[at]) && owner[at + wanted.length] !== owner[at + wanted.length - 1])) at = whole.indexOf(wanted, at + 1);
    if (at < 0) throw new Error(`引文与公开库不符：${cell}`);
    from = at + wanted.length;
    const first = owner[at];
    const last = owner[from - 1];
    const marks = new Map<number, Mark>();
    segment.letters.forEach(({ mark }, index) => {
      const word = owner[at + index];
      if (marks.has(word) && marks.get(word) !== mark) throw new Error(`标记没有落在整词上：${cell}`);
      marks.set(word, mark);
    });
    let html = '';
    let current: Mark = null;
    for (let index = first; index <= last; index += 1) {
      const token = verse[index];
      const mark = marks.get(index) ?? null;
      if (mark !== current) {
        html += close(current) + open(mark);
        current = mark;
      }
      // 同一个词拆成的几个词素：相接处不留内边距（js、je 与对照阅读相同，见 diagram.css）
      const joined = `${index > first && verse[index - 1].after === '' ? ' js' : ''}${index < last && token.after === '' ? ' je' : ''}`;
      html += `<span class="tok${joined}" data-id="${token.id}">${esc(token.surface)}</span>`;
      used.push(token);
      // 段落标记 פ、ס 与收尾的 ׃ 不属于例句
      const after = token.after.replace(/ [פס׆](?= )/g, '');
      if (index === last) {
        // 省音号是词的一部分，总要带上
        const tail = segment.end ? after.trim() : after.startsWith('᾽') ? '᾽' : '';
        html += close(current) + esc(tail);
      } else if ((marks.get(index + 1) ?? null) === current) {
        html += esc(after);
      } else {
        html += close(current) + esc(after);
        current = null;
      }
    }
    return html;
  });
  return { html: parts.join(' … '), tokens: used };
}
