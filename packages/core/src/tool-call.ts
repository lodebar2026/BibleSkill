/**
 * 模型工具调用的展示：agy 把 MCP 工具包成 call_mcp_tool（ServerName / ToolName / Arguments），
 * 拆成与 claude 相同的 mcp__<服务器>__<工具> 形式；工具显示中文名，参数给一行可读的摘要。
 * 纯函数，前端也用（@bs/core/tool-call）。
 */

/** 本项目自己的 MCP 服务器：显示时不标服务器名。 */
const OWN_SERVER = 'bibleskill';

type AgyMcpCall = { ServerName?: unknown; ToolName?: unknown; Arguments?: unknown };

/** agy 的 call_mcp_tool → mcp__<服务器>__<工具> 与真正的参数；其他调用原样返回。 */
export function unwrapToolCall(name: string, input: unknown): { name: string; input: unknown } {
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
  lookup_web_translations: '查译本对照',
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

/** 显示用的工具名：用中文名；扩展服务器的工具后面注明服务器，免得与本项目的同名工具分不清。 */
export function toolLabel(name: string): string {
  const match = /^mcp__(.+?)__(.+)$/.exec(name);
  const tool = match ? match[2] : name;
  const label = TOOL_NAMES[tool] ?? tool;
  return match && match[1] !== OWN_SERVER ? `${label}（${match[1]}）` : label;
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
