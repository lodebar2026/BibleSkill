/**
 * 模型工具调用的展示：agy 把 MCP 工具包成 call_mcp_tool（ServerName / ToolName / Arguments），
 * 拆成与 claude 相同的 mcp__<服务器>__<工具> 形式；工具名与参数各给一行可读的摘要。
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

/** 显示用的工具名：本项目的 MCP 工具只写工具名，别的服务器写“工具（服务器）”，免得同名工具分不清。 */
export function toolLabel(name: string): string {
  const match = /^mcp__(.+?)__(.+)$/.exec(name);
  if (!match) return name;
  return match[1] === OWN_SERVER ? match[2] : `${match[2]}（${match[1]}）`;
}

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
