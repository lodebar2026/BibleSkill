/**
 * 模型输出里常见的简单 Markdown → HTML（编辑器里显示模型的文字与思考用）：
 * 标题、无序 / 有序列表（可缩进嵌套）、引用、分隔线、代码块，行内的加粗、斜体、行内代码、链接文字。
 * 先转义再加标签，不放行任何原始 HTML。段内换行保留为 <br>。
 * 纯函数，前端也用（@bs/core/markdown）。
 */

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** 行内格式：先把行内代码换成占位，免得里面的 * _ 被当成格式。 */
export function renderInline(text: string): string {
  const codes: string[] = [];
  let html = escapeHtml(text).replace(/`([^`\n]+)`/g, (_, code: string) => `\u0000${codes.push(code) - 1}\u0000`);
  html = html
    .replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, '<strong>$1</strong>')
    .replace(/__(?=\S)(.+?)(?<=\S)__/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*(?=[^\s*])(.+?)(?<=[^\s*])\*(?!\*)/g, '$1<em>$2</em>')
    .replace(/(^|[^_\w])_(?=[^\s_])(.+?)(?<=[^\s_])_(?![_\w])/g, '$1<em>$2</em>')
    .replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, '$1');
  return html.replace(/\u0000(\d+)\u0000/g, (_, index: string) => `<code>${codes[Number(index)]}</code>`);
}

type ListFrame = { indent: number; tag: 'ul' | 'ol' };

const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const indentOf = (spaces: string) => spaces.replace(/\t/g, '  ').length;

export function renderMarkdown(text: string): string {
  const out: string[] = [];
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let paragraph: string[] = [];
  let quote: string[] = [];
  const lists: ListFrame[] = [];
  let itemOpen = false;

  const flushParagraph = () => {
    if (paragraph.length) out.push(`<p>${paragraph.map(renderInline).join('<br>')}</p>`);
    paragraph = [];
  };
  const flushQuote = () => {
    if (quote.length) out.push(`<blockquote>${renderMarkdown(quote.join('\n'))}</blockquote>`);
    quote = [];
  };
  const closeLists = (toDepth = 0) => {
    while (lists.length > toDepth) {
      if (itemOpen) out.push('</li>');
      out.push(`</${lists.pop()!.tag}>`);
      itemOpen = lists.length > 0;
    }
  };
  const flushAll = () => {
    flushParagraph();
    flushQuote();
    closeLists();
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = /^\s*(```|~~~)/.exec(line);
    if (fence) {
      flushAll();
      const body: string[] = [];
      for (i++; i < lines.length && !lines[i].trimStart().startsWith(fence[1]); i++) body.push(lines[i]);
      out.push(`<pre><code>${escapeHtml(body.join('\n'))}</code></pre>`);
      continue;
    }
    if (line.trim() === '') {
      flushParagraph();
      flushQuote();
      // 列表项之间的空行不结束列表，下一行不是列表项才结束
      const next = lines.slice(i + 1).find((item) => item.trim() !== '');
      if (!next || !LIST_ITEM.test(next)) closeLists();
      continue;
    }
    const quoted = /^\s*>\s?(.*)$/.exec(line);
    if (quoted) {
      flushParagraph();
      closeLists();
      quote.push(quoted[1]);
      continue;
    }
    flushQuote();
    const heading = /^\s*(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      flushAll();
      const level = Math.min(heading[1].length + 2, 6);
      out.push(`<h${level}>${renderInline(heading[2])}</h${level}>`);
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flushAll();
      out.push('<hr>');
      continue;
    }
    const item = LIST_ITEM.exec(line);
    if (item) {
      flushParagraph();
      const indent = indentOf(item[1]);
      const tag = /\d/.test(item[2]) ? 'ol' : 'ul';
      while (lists.length && indent < lists[lists.length - 1].indent) closeLists(lists.length - 1);
      const top = lists[lists.length - 1];
      if (!top || indent > top.indent) {
        const start = tag === 'ol' && !top ? Number.parseInt(item[2], 10) : 1;
        out.push(tag === 'ol' && start !== 1 ? `<ol start="${start}">` : `<${tag}>`);
        lists.push({ indent, tag });
      } else {
        if (itemOpen) out.push('</li>');
        if (top.tag !== tag) {
          out.push(`</${top.tag}><${tag}>`);
          top.tag = tag;
        }
      }
      out.push(`<li>${renderInline(item[3])}`);
      itemOpen = true;
      continue;
    }
    if (lists.length && /^\s+\S/.test(line)) {
      // 列表项的续行
      out.push(`<br>${renderInline(line.trim())}`);
      continue;
    }
    closeLists();
    paragraph.push(line);
  }
  flushAll();
  return out.join('');
}
