/**
 * briefing 的输出格式：分节纯文本。比整份 JSON 省字数（创 42:1-17 翻译 briefing 约少 13%）：
 * 字符串不转义（逐词 TSV 不再满是 \t \n），对象数组不重复键名。
 *
 * - 顶层每个字段一节。单行的值写在节名后：`## task: translate`；其余 `## 字段名` 后另起行。
 * - 多行字符串原样，只是其中二级以下的 Markdown 标题（style 正文的 `## 动词形态`）往下压到本节之下，不与节名混；
 *   一级的 `# 42:1` 是逐词 TSV 的节号行，不动。字符串数组一行一项；简单对象（值都是单行）一行一项 `键: 值`。
 * - TABLES 里列了列名的对象数组写成 TSV：表头一行，空格子为空；其余字段并进最后一列「其他」（一行 JSON，省掉空值）。
 * - 其他对象数组一行一个 JSON；嵌套对象按 `### 键` 再分一层，更深的写成一行 JSON。
 */

type Plain = Record<string, unknown>;

/** 写成 TSV 的对象数组：字段名 → 列（其余字段进「其他」）。 */
const TABLES: Record<string, string[]> = {
  clauses: ['id', 'parentId', 'type', 'modifies', 'text', 'contentTokens'],
  existingClauses: ['id', 'parentId', 'type', 'modifies', 'firstWordId', 'lastWordId'],
};

const isPlainObject = (value: unknown): value is Plain => typeof value === 'object' && value !== null && !Array.isArray(value);
const isEmpty = (value: unknown) => value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0);

/** 单行能写下的值：数字、布尔、不含换行的字符串。 */
function inline(value: unknown): string | undefined {
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (typeof value === 'string' && !value.includes('\n')) return value;
  return undefined;
}

const cell = (value: unknown) => (isEmpty(value) ? '' : (typeof value === 'string' ? value : JSON.stringify(value)).replace(/[\t\n]+/g, ' '));

function table(rows: Plain[], columns: string[]): string {
  const lines = [[...columns, '其他'].join('\t')];
  for (const row of rows) {
    const rest = Object.fromEntries(Object.entries(row).filter(([key, value]) => !columns.includes(key) && !isEmpty(value)));
    lines.push([...columns.map((key) => cell(row[key])), Object.keys(rest).length > 0 ? JSON.stringify(rest) : ''].join('\t'));
  }
  return lines.join('\n');
}

/** 字符串里的 `## 标题` 压到 depth 层之下。 */
const demote = (text: string, depth: number) => text.replace(/^(#{2,}) /gm, (_, marks: string) => `${'#'.repeat(depth)}${marks} `);

function body(key: string, value: unknown, depth: number): string {
  if (typeof value === 'string') return demote(value, depth);
  if (Array.isArray(value)) {
    if (value.every((item) => typeof item === 'string')) return value.join('\n');
    if (TABLES[key] && value.every(isPlainObject)) return table(value, TABLES[key]);
    return value.map((item) => JSON.stringify(item)).join('\n');
  }
  if (isPlainObject(value)) {
    const entries = Object.entries(value).filter(([, item]) => item !== undefined);
    if (entries.every(([, item]) => inline(item) !== undefined)) return entries.map(([name, item]) => `${name}: ${inline(item)}`).join('\n');
    if (depth >= 3) return JSON.stringify(value);
    return entries.map(([name, item]) => section(name, item, depth + 1)).join('\n');
  }
  return JSON.stringify(value);
}

function section(key: string, value: unknown, depth: number): string {
  const mark = '#'.repeat(depth);
  const single = inline(value);
  return single !== undefined ? `${mark} ${key}: ${single}` : `${mark} ${key}\n${body(key, value, depth)}`;
}

/** 整份 briefing 转成分节文本；undefined 的字段不出。 */
export function briefingText(briefing: Plain): string {
  return Object.entries(briefing)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => section(key, value, 2))
    .join('\n\n');
}
