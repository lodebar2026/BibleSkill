/**
 * 模型工具调用的展示：agy 把 MCP 工具包成 call_mcp_tool（ServerName / ToolName / Arguments），
 * 拆成与 claude 相同的 mcp__<服务器>__<工具> 形式；工具显示中文名，参数给一行可读的摘要。
 * 纯函数，前端也用（@bs/core/tool-call）。
 */


type AgyMcpCall = { ServerName?: unknown; ToolName?: unknown; Arguments?: unknown };

/**
 * agy 预先载入的 MCP 工具（antigravity/alwaysLoad）直接以 mcp_<服务器>_<工具> 调用；服务器名不带下划线，
 * 经 ACP 传入的会带 _<8 位十六进制> 后缀（bibleskill_b4acc8ea）。
 */
const AGY_EAGER = /^mcp_([a-z0-9-]+(?:_[0-9a-f]{8})?)_([a-z][a-z0-9_]*)$/;

/** agy 的 call_mcp_tool 与预先载入的 mcp_<服务器>_<工具> → mcp__<服务器>__<工具> 与真正的参数；其他调用原样返回。 */
export function unwrapToolCall(name: string, input: unknown): { name: string; input: unknown } {
  const eager = AGY_EAGER.exec(name);
  if (eager) return { name: `mcp__${eager[1]}__${eager[2]}`, input };
  if (name !== 'call_mcp_tool' || !input || typeof input !== 'object') return { name, input };
  const call = input as AgyMcpCall;
  if (typeof call.ServerName !== 'string' || typeof call.ToolName !== 'string') return { name, input };
  let args = call.Arguments;
  if (typeof args === 'string') {
    try {
      args = JSON.parse(args);
    } catch {
      // 不是 JSON 就按字符串显示
    }
  }
  return { name: `mcp__${call.ServerName}__${call.ToolName}`, input: args };
}

/** 工具的中文名：本项目 MCP 工具、常见扩展工具，以及 agy / claude 自带的工具。没列出的显示原名。 */
const TOOL_NAMES: Record<string, string> = {
  get_passage: '取经文',
  lookup_lexicon: '查词典',
  build_analysis_briefing: '取分析资料',
  submit_clause_analysis: '提交子句分析',
  build_translation_briefing: '取翻译资料',
  submit_translation: '提交译文',
  upsert_glossary: '写术语表',
  consistency_report: '查用词统一',
  review_report: '审校报告',
  update_style: '改个人风格',
  update_term_preferences: '改术语偏好',
  upsert_rule: '写规则',
  revision_report: '汇总修改历史',
  replace_rendering: '批量替换译法',
  build_comparison_briefing: '取对照资料',
  submit_comparison: '提交对照差异',
  comparison_report: '对照差异清单',
  set_comparison_status: '标对照差异',
  lookup_web_translations: '查译本对照',
  ask_user: '问用户',
  // agy 自带
  read_file: '读文件',
  view_file: '读文件',
  list_dir: '列目录',
  grep_search: '搜索文件内容',
  find_by_name: '找文件',
  run_command: '运行命令',
  write_to_file: '写文件',
  replace_file_content: '改文件',
  multi_replace_file_content: '改文件',
  search_web: '搜网页',
  read_url_content: '读网页',
  // claude 自带
  Read: '读文件',
  Grep: '搜索文件内容',
  Glob: '找文件',
  Bash: '运行命令',
  Edit: '改文件',
  Write: '写文件',
  WebFetch: '读网页',
  WebSearch: '搜网页',
};

/** 显示用的工具名：只写中文名，不带服务器名（原名悬停可见，见 toolRawName）。 */
export function toolLabel(name: string): string {
  const tool = /^mcp__(.+?)__(.+)$/.exec(name)?.[2] ?? name;
  return TOOL_NAMES[tool] ?? tool;
}

/** 工具的原名（去掉 mcp__服务器__ 前缀），中文名旁边悬停显示。 */
export const toolRawName = (name: string) => name.replace(/^mcp__.+?__/, '');

/** 参数的一行摘要：key=value；数组写项数，对象与长字符串截断，路径去掉工作目录前缀。 */
export function toolArgsSummary(input: unknown, workdir?: string, max = 200): string {
  if (input === undefined || input === null) return '';
  const value = (item: unknown, limit: number): string => {
    if (Array.isArray(item)) return `[${item.length} 项]`;
    let text = typeof item === 'string' ? item : JSON.stringify(item) ?? '';
    if (workdir && text.startsWith(`${workdir}/`)) text = text.slice(workdir.length + 1);
    return text.length > limit ? `${text.slice(0, limit)}…` : text;
  };
  if (typeof input !== 'object' || Array.isArray(input)) return value(input, max);
  const text = Object.entries(input as Record<string, unknown>)
    .map(([key, item]) => `${key}=${value(item, 80)}`)
    .join(' ');
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** 读文件类工具的路径与行号参数（agy：Path / AbsolutePath、StartLine / EndLine；claude：file_path、offset / limit）。 */
function readFileArgs(input: unknown): { path: string; lines?: string; byteOffset?: number } | null {
  if (!input || typeof input !== 'object') return null;
  const args = input as Record<string, unknown>;
  const path = [args.Path, args.AbsolutePath, args.file_path, args.path].find((item): item is string => typeof item === 'string');
  if (!path) return null;
  const num = (item: unknown) => (typeof item === 'number' ? item : typeof item === 'string' && /^\d+$/.test(item) ? Number(item) : undefined);
  const start = num(args.StartLine) ?? num(args.offset);
  const end = num(args.EndLine) ?? (start !== undefined && num(args.limit) !== undefined ? start + num(args.limit)! - 1 : undefined);
  const lines = start === undefined ? undefined : end === undefined ? `第 ${start} 行起` : `第 ${start}–${end} 行`;
  const byteOffset = num(args.ByteOffset);
  return { path, lines, byteOffset: byteOffset ? byteOffset : undefined };
}

const READ_TOOLS = new Set(['read_file', 'view_file', 'Read']);

/**
 * 对话输出里的一行工具调用（⚙ 后面那段）：「动作：对象」。前端把相邻、冒号前相同的几行合成一行（mergeToolLines）。
 * - 读 skill 文件只写文件名：「读 skill bible-analyze：SKILL.md」
 * - agy 读 MCP 工具的定义（antigravity-cli/mcp/<服务器>/<工具>.json）：「查工具说明：取分析资料」
 * - agy 把太长的工具返回存成 brain/<会话>/.system_generated/steps/<步号>/output.txt，让模型分次读；步号就是那次工具调用的 id。
 *   给了 stepTool（id → 那次调用的「动作：对象」）时写成「读工具输出：取翻译资料「尼 2:1-10」」，ByteOffset 不为 0 是续读，标「续，45 KB 起」；
 *   查不到时写「读工具输出：第 12 步」
 * - claude 把太长的工具返回存成 ~/.claude/projects/<项目>/<会话>/tool-results/<工具调用 id>.json（或 .txt），同样写「读工具输出：取翻译资料「创 42:1-17」」，
 *   分段读时带行号；查不到那次调用时写「读工具输出：超长输出」
 * - 其他读文件写相对工作目录的路径；只有一个参数的工具只写参数值；多个参数照 toolArgsSummary。
 */
export function toolCallLine(name: string, input: unknown, workdir?: string, stepTool?: (id: string) => string | undefined): string {
  const label = toolLabel(name);
  const tool = name.replace(/^mcp__.+?__/, '');
  const file = READ_TOOLS.has(tool) ? readFileArgs(input) : null;
  if (file) {
    const range = file.lines ? `（${file.lines}）` : '';
    const schema = /\/\.gemini\/antigravity-cli\/mcp\/([^/]+)\/([^/]+)\.json$/.exec(file.path);
    if (schema) return `查工具说明：${toolLabel(`mcp__${schema[1]}__${schema[2]}`)}`;
    const brain = /\/\.gemini\/antigravity-cli\/brain\/.*?(?:\/steps\/(\d+)\/output\.txt)?$/.exec(file.path);
    if (brain) {
      const source = brain[1] ? stepTool?.(brain[1]) : undefined;
      const what = source ? source.replace(/：(.+)$/, '「$1」') : brain[1] ? `第 ${brain[1]} 步` : '';
      const more = file.byteOffset ? `（续，${Math.round(file.byteOffset / 1024)} KB 起）` : '';
      return `读工具输出：${what || file.lines || '全部'}${more}`;
    }
    const persisted = /\/\.claude\/projects\/[^/]+\/[^/]+\/tool-results\/([^/]+?)\.\w+$/.exec(file.path);
    if (persisted) {
      const source = stepTool?.(persisted[1]);
      return `读工具输出：${source ? source.replace(/：(.+)$/, '「$1」') : '超长输出'}${range}`;
    }
    const skill = /(?:^|\/)\.(?:agents|claude)\/skills\/([^/]+)\/(.+)$/.exec(file.path);
    if (skill) return `读 skill ${skill[1]}：${skill[2].split('/').at(-1)}${range}`;
    const relative = workdir && file.path.startsWith(`${workdir}/`) ? file.path.slice(workdir.length + 1) : file.path;
    return `${label}：${relative}${range}`;
  }
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    const entries = Object.entries(input as Record<string, unknown>).filter(([, item]) => item !== undefined && item !== null && item !== '');
    if (entries.length === 0) return label;
    if (entries.length === 1) return `${label}：${toolArgsSummary(entries[0][1], workdir, 120)}`;
  }
  const args = toolArgsSummary(input, workdir);
  return args ? `${label} ${args}` : label;
}

/**
 * 相邻、冒号前相同的工具行合成一行：「⚙ 读 skill bible-analyze：SKILL.md」「⚙ 读 skill bible-analyze：principles.md」
 * → 「⚙ 读 skill bible-analyze：SKILL.md、principles.md」。同一对象重复出现（如分两次读回同一份超长输出）只留一个。
 * lines 是 ⚙ 开头的行，其余行原样，且会打断合并。
 */
export function mergeToolLines(lines: string[]): string[] {
  const result: string[] = [];
  let head: string | null = null;
  for (const line of lines) {
    const match = /^(⚙ [^：]+)：(.+)$/.exec(line);
    if (match && match[1] === head) {
      const items = result[result.length - 1].slice(head.length + 1).split('、');
      if (!items.includes(match[2])) result[result.length - 1] += `、${match[2]}`;
      continue;
    }
    head = match ? match[1] : null;
    result.push(line);
  }
  return result;
}
