/** 一章语法稿的正文 → HTML：标题、段落、列表、表格。例句表里的原文逐词对到公开库（grammar-quote.ts）。 */
import type { Token } from '@bs/core';
import { esc } from './html.js';
import { inline, type InlineContext, REFERENCE } from './grammar-inline.js';
import { quoteWithVariants } from './grammar-quote.js';
import { anchorOf, childCodes, type GrammarChapter } from './grammar-source.js';

export type BodyContext = InlineContext & {
  /** 书卷简称、章、节 → 这一节的词；没有这一节时为空。 */
  verse: (book: string, chapter: number, verse: number) => { tokens: Token[]; variants: Token[] };
};
export type GrammarBody = { html: string; tokens: Token[] };

const SOURCE_SCRIPT = /[\u0590-\u05ff\u0370-\u03ff\u1f00-\u1fff]/;
const cellsOf = (line: string): string[] => line.trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim());
/** 各列的类名，样式按它定宽度与方向。 */
const COLUMN: Record<string, string> = { 编号: 'code', 类型: 'kind', 经文: 'ref', 原文: 'src', 直译: 'zh', 可能: 'name' };

export function grammarBody(chapter: GrammarChapter, context: BodyContext): GrammarBody {
  const html: string[] = [];
  const tokens: Token[] = [];
  const { isOT } = chapter.language;

  const table = (rows: string[][]): string => {
    const [head, , ...body] = rows;
    const conclusion = head[0] === '编号';
    const examples = head.includes('原文') && head.includes('经文');
    const row = (cells: string[]): string => {
      if (cells.length !== head.length) throw new Error(`表格的格数不对：${cells.join(' | ')}`);
      const code = conclusion && /^[HG][\d.]+$/.test(cells[0]) ? cells[0] : null;
      const columns = cells.map((cell, index) => {
        const name = head[index];
        const kind = COLUMN[name] ?? 'text';
        const attributes = ` class="g-${kind}" data-label="${esc(name)}"`;
        if (code && index === 0) return `<td${attributes}><a href="#${anchorOf(code)}">${code}</a></td>`;
        if (!examples || name !== '原文' || !SOURCE_SCRIPT.test(cell)) return `<td${attributes}>${inline(cell, context, { marks: true })}</td>`;
        const reference = REFERENCE.exec(cells[head.indexOf('经文')]);
        if (!reference) throw new Error(`认不出的经文出处：${cells[head.indexOf('经文')]}`);
        const verse = context.verse(reference[1], Number(reference[2]), Number(reference[3]));
        const quote = quoteWithVariants(cell, verse.tokens, verse.variants);
        tokens.push(...quote.tokens);
        return `<td${attributes}><div class="quote o" lang="${isOT ? 'hbo' : 'grc'}" dir="${isOT ? 'rtl' : 'ltr'}">${quote.html}</div></td>`;
      });
      let line = columns.join('');
      for (const child of code ? childCodes(cells.join('|'), code) : []) line = line.replace(new RegExp(`<a (?=href="[^"]*#${anchorOf(child)}")`), `<a id="${anchorOf(child)}" `);
      return `<tr${code ? ` id="${anchorOf(code)}"` : ''}>${line}</tr>`;
    };
    return `<div class="g-table"><table class="${conclusion ? 'g-conclusion' : examples ? 'g-examples' : 'g-other'}">
<thead><tr>${head.map((name) => `<th scope="col" class="g-${COLUMN[name] ?? 'text'}">${esc(name)}</th>`).join('')}</tr></thead>
<tbody>
${body.map(row).join('\n')}
</tbody></table></div>`;
  };

  /** 两级列表；续行（缩进的 -）归到上一条里。 */
  const list = (lines: string[]): string => {
    const items: Array<{ text: string; children: string[] }> = [];
    for (const line of lines) {
      const nested = /^\s+- (.*)$/.exec(line);
      if (nested) items.at(-1)!.children.push(nested[1]);
      else items.push({ text: line.slice(2), children: [] });
    }
    const li = (text: string, children: string[]) => `<li>${inline(text, context)}${children.length > 0 ? `<ul>${children.map((child) => `<li>${inline(child, context)}</li>`).join('')}</ul>` : ''}</li>`;
    return `<ul>\n${items.map((item) => li(item.text, item.children)).join('\n')}\n</ul>`;
  };

  const block = (lines: string[]): string => {
    const [line] = lines;
    if (line.startsWith('|')) return table(lines.map(cellsOf));
    if (line.startsWith('- ')) return list(lines);
    const heading = /^## ([HG]\d+\.\d+) (.+)$/.exec(line);
    if (heading) return `<h2 id="${anchorOf(heading[1])}"><a class="g-no" href="#${anchorOf(heading[1])}">${heading[1]}</a> ${inline(heading[2], context, { linked: false })}</h2>`;
    // 单占一行的「**经文**」是小标题
    const label = /^\*\*([^*]+)\*\*$/.exec(line);
    if (label) return `<h3>${esc(label[1])}</h3>`;
    if (/^(#|>|\d+\. |\s)/.test(line)) throw new Error(`没有处理的写法：${line}`);
    return `<p${line.startsWith('**出处**') ? ' class="g-source"' : ''}>${inline(line, context)}</p>`;
  };

  const kindOf = (line: string) => (line.startsWith('|') ? 'table' : /^\s*- /.test(line) ? 'list' : 'line');
  for (let at = 0; at < chapter.body.length;) {
    const line = chapter.body[at];
    if (line.trim() === '' || line.trim() === '---') {
      at += 1;
      continue;
    }
    let end = at + 1;
    if (kindOf(line) !== 'line') while (end < chapter.body.length && kindOf(chapter.body[end]) === kindOf(line)) end += 1;
    try {
      html.push(block(chapter.body.slice(at, end)));
    } catch (error) {
      throw new Error(`${chapter.source}:${chapter.firstLine + at}${end > at + 1 ? `–${chapter.firstLine + end - 1}` : ''} ${error instanceof Error ? error.message : String(error)}`);
    }
    at = end;
  }
  return { html: html.join('\n'), tokens };
}
