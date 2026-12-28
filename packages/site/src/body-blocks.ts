/** 稿子正文（Markdown 的一小部分）→ HTML：段落、小标题、两级列表、表格。语法文章与结构图说明共用，各自给出行内写法、表格与特殊的行。 */
export type BlockSource = { body: string[]; firstLine: number; source: string };
export type BlockRules = {
  inline: (text: string) => string;
  /** 各行的格子；第二行是分隔线。 */
  table: (rows: string[][]) => string;
  /** 单独成行的特殊写法（带编号的标题、示例图）；不是时返回 null，照一般的段落处理。 */
  line: (text: string) => string | null;
};

const cellsOf = (line: string): string[] => line.trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim());
const kindOf = (line: string) => (line.startsWith('|') ? 'table' : /^\s*- /.test(line) ? 'list' : 'line');

/** 两级列表；续行（缩进的 -）归到上一条里。 */
function list(lines: string[], inline: BlockRules['inline']): string {
  const items: Array<{ text: string; children: string[] }> = [];
  for (const line of lines) {
    const nested = /^\s+- (.*)$/.exec(line);
    if (nested) items.at(-1)!.children.push(nested[1]);
    else items.push({ text: line.slice(2), children: [] });
  }
  const li = (text: string, children: string[]) => `<li>${inline(text)}${children.length > 0 ? `<ul>${children.map((child) => `<li>${inline(child)}</li>`).join('')}</ul>` : ''}</li>`;
  return `<ul>\n${items.map((item) => li(item.text, item.children)).join('\n')}\n</ul>`;
}

function block(lines: string[], rules: BlockRules): string {
  const [line] = lines;
  if (line.startsWith('|')) return rules.table(lines.map(cellsOf));
  if (line.startsWith('- ')) return list(lines, rules.inline);
  const special = rules.line(line);
  if (special !== null) return special;
  // 单占一行的「**经文**」是小标题
  const label = /^\*\*([^*]+)\*\*$/.exec(line);
  if (label) return `<h3>${rules.inline(label[1])}</h3>`;
  if (/^(#|>|\d+\. |\s)/.test(line)) throw new Error(`没有处理的写法：${line}`);
  return `<p>${rules.inline(line)}</p>`;
}

/** 出错时报出稿子的文件与行号。 */
export function bodyBlocks({ body, firstLine, source }: BlockSource, rules: BlockRules): string {
  const html: string[] = [];
  for (let at = 0; at < body.length;) {
    const line = body[at];
    if (line.trim() === '' || line.trim() === '---') {
      at += 1;
      continue;
    }
    let end = at + 1;
    if (kindOf(line) !== 'line') while (end < body.length && kindOf(body[end]) === kindOf(line)) end += 1;
    try {
      html.push(block(body.slice(at, end), rules));
    } catch (error) {
      throw new Error(`${source}:${firstLine + at}${end > at + 1 ? `–${firstLine + end - 1}` : ''} ${error instanceof Error ? error.message : String(error)}`);
    }
    at = end;
  }
  return html.join('\n');
}
