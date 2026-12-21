/** 模型用量的显示，以及服务端推来的一轮记录条目（对话页用它判断此刻在做什么）。 */
export type Usage = { input?: number; output?: number; cacheRead?: number; thinking?: number; seconds?: number; costUsd?: number };
type Base = { at: string; step?: string };
export type LogEntry = Base & (
  | { kind: 'text' | 'thinking' | 'log'; text: string }
  | { kind: 'init'; model?: string; tools?: string[] }
  | { kind: 'tool'; id: string; name: string; input?: unknown }
  | { kind: 'tool-result'; id: string; output: string; error?: boolean; seconds?: number }
  | { kind: 'usage'; usage: Usage }
  | { kind: 'prompt'; text: string; model: string }
  | { kind: 'step'; task: string; model?: string; range?: string }
);

export const tokens = (n?: number) => (n === undefined ? '' : n >= 1000 ? `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1)}k` : String(n));

/** 细分：输入（缓存）· 输出 · 思考 · 费用。 */
export function usageText(usage?: Usage): string {
  if (!usage) return '';
  return [
    usage.input !== undefined ? `输入 ${tokens(usage.input)}` : '',
    usage.cacheRead ? `（缓存 ${tokens(usage.cacheRead)}）` : '',
    usage.output !== undefined ? ` · 输出 ${tokens(usage.output)}` : '',
    usage.thinking ? ` · 思考 ${tokens(usage.thinking)}` : '',
    usage.costUsd ? ` · $${usage.costUsd.toFixed(2)}` : '',
  ].join('');
}

/** 几轮的用量相加（对话页信息栏写整个对话的合计）。 */
export function sumUsage(list: Array<Usage | undefined>): Usage | undefined {
  const items = list.filter((usage): usage is Usage => Boolean(usage));
  if (items.length === 0) return undefined;
  const total: Usage = {};
  for (const key of ['input', 'output', 'cacheRead', 'thinking', 'costUsd'] as const) {
    const sum = items.reduce((n, usage) => n + (usage[key] ?? 0), 0);
    if (sum) total[key] = sum;
  }
  return total;
}

/** 简短用量：「13k token」，有费用时加「$0.12」；细分悬停看 usageText。 */
export function usageBrief(usage?: Usage): string {
  if (!usage) return '';
  const total = (usage.input ?? 0) + (usage.output ?? 0) + (usage.thinking ?? 0);
  return [total ? `${tokens(total)} token` : '', usage.costUsd ? `$${usage.costUsd.toFixed(2)}` : ''].filter(Boolean).join(' · ');
}
