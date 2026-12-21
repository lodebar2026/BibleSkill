/**
 * 对话、译读一轮的输出（runner 拼成的纯文本）切段，给「对话」页按段显示：
 * - 模型的文字（Markdown）；
 * - 连续的工具行（⚙ 调用、⚠ 出错）合成一段，界面上压成一行摘要，点开逐项列出；
 * - 译读里「=== 分析 · Helium ===」这类小标题；
 * - 模型的思考：runner 把每段思考用 \u0001 … \u0002 包起来接进输出（thinkingChunk），相邻的几段合成一段。
 * 读 skill、查工具说明、读工具输出、问用户（问题另有卡片）算准备步骤：摘要里不列，展开时淡色显示。
 * 旧会话的输出开头有「↻ 接着模型会话…」一行，现在挪到了 turn.agentNote，这里丢掉。
 * 纯函数，前端也用（@bs/core/chat-output）。
 */
import { mergeToolLines } from './tool-call.js';

export type ToolItem = {
  /** ⚙ 后面那段，如「提交译文 range=徒 17:3 translations=[4 项]」。 */
  line: string;
  /** 冒号或空格前的动作，如「提交译文」「查词典（bibletranslation）」。 */
  action: string;
  /** 准备步骤（读 skill、查工具说明、读工具输出）。 */
  prep: boolean;
  /** 相邻、完全相同的调用合成一项后的次数。 */
  count: number;
  /** 这项之后报的出错（⚠ 后面那段）。 */
  errors: string[];
};

export type Segment =
  | { kind: 'text'; markdown: string }
  | { kind: 'tools'; items: ToolItem[] }
  | { kind: 'section'; title: string }
  /** 不属于某次工具调用的 ⚠ 提示（如模型那边报额度用完）。 */
  | { kind: 'notice'; text: string }
  /** 模型的思考（Markdown）。 */
  | { kind: 'thinking'; markdown: string };

const THINK_START = '\u0001';
const THINK_END = '\u0002';

/** 一段思考接进输出时的写法：前后加标记（思考里本来就有的标记字符去掉）。 */
export const thinkingChunk = (text: string) => `${THINK_START}${text.replace(/[\u0001\u0002]/g, '')}${THINK_END}`;

/**
 * 输出切成普通文字与思考交替的几段。输出过长时从开头截断，开头可能落在一段思考中间：
 * 第一个结束标记前没有开始标记时，前面那截算思考。
 */
function splitThinking(text: string): Array<{ thinking: boolean; text: string }> {
  const parts: Array<{ thinking: boolean; text: string }> = [];
  let rest = text;
  const firstEnd = rest.indexOf(THINK_END);
  if (firstEnd >= 0 && !rest.slice(0, firstEnd).includes(THINK_START)) {
    parts.push({ thinking: true, text: rest.slice(0, firstEnd) });
    rest = rest.slice(firstEnd + 1);
  }
  for (;;) {
    const start = rest.indexOf(THINK_START);
    if (start < 0) {
      parts.push({ thinking: false, text: rest });
      return parts;
    }
    parts.push({ thinking: false, text: rest.slice(0, start) });
    const end = rest.indexOf(THINK_END, start + 1);
    parts.push({ thinking: true, text: rest.slice(start + 1, end < 0 ? undefined : end) });
    if (end < 0) return parts;
    rest = rest.slice(end + 1);
  }
}

/** 去掉输出里的思考（给模型的前几轮要点、步骤输出用）。 */
export const stripThinking = (text: string) => splitThinking(text).filter((part) => !part.thinking).map((part) => part.text).join('');

const PREP = /^(读 skill |查工具说明|读工具输出|问用户)/;

const actionOf = (line: string) => (line.startsWith('读 skill ') ? '读 skill' : line.split(/[：\s]/)[0]);

/** 旧输出里工具名后面带的服务器名（「查词典（bibletranslation）」）：现在只显示中文名，旧轮次显示时也去掉。 */
const SERVER_TAG = /^([⚙⚠]\s*[^\s（：]+)（[A-Za-z][\w-]*）/;
/** 「查工具说明：写术语表（bibleskill_b4acc8ea）」这类写在行中间的本项目与扩展服务器名。 */
const KNOWN_SERVER_TAG = /（(?:bibleskill|bibletranslation)(?:_[0-9a-f]{8})?）/g;
const dropServer = (line: string) => line.replace(SERVER_TAG, '$1').replace(KNOWN_SERVER_TAG, '');

/** 一段工具行（⚙ / ⚠ 开头，已去掉空行）→ 各项。 */
function toolItems(lines: string[]): ToolItem[] {
  const items: ToolItem[] = [];
  for (const raw of mergeToolLines(lines.map(dropServer))) {
    const last = items.at(-1);
    if (raw.startsWith('⚠')) {
      last?.errors.push(raw.replace(/^⚠\s*/, ''));
      continue;
    }
    const line = raw.replace(/^⚙\s*/, '');
    if (last && last.line === line) {
      last.count += 1;
      continue;
    }
    items.push({ line, action: actionOf(line), prep: PREP.test(line), count: 1, errors: [] });
  }
  return items;
}

export function parseTurnOutput(text: string): Segment[] {
  const segments: Segment[] = [];
  let thinking = '';
  const flushThinking = () => {
    if (thinking.trim()) segments.push({ kind: 'thinking', markdown: thinking.trim() });
    thinking = '';
  };
  for (const part of splitThinking(text)) {
    if (part.thinking) {
      thinking += part.text;
    } else if (part.text.trim()) {
      // 两段思考之间只隔空白时合成一段
      flushThinking();
      parseLines(part.text, segments);
    }
  }
  flushThinking();
  return segments;
}

/** 不含思考的一段输出按行切段，接到 segments 后面。 */
function parseLines(text: string, segments: Segment[]): void {
  let prose: string[] = [];
  let tools: string[] = [];
  const flushProse = () => {
    const markdown = prose.join('\n');
    if (markdown.trim()) segments.push({ kind: 'text', markdown: markdown.replace(/^\n+|\n+$/g, '') });
    prose = [];
  };
  const flushTools = () => {
    if (tools.length) segments.push({ kind: 'tools', items: toolItems(tools) });
    tools = [];
  };
  for (const line of text.split('\n')) {
    if (line.startsWith('↻ ')) continue;
    // runner 报的工具出错（「⚠ 提交译文 出错：…」）紧跟在工具行后；别的 ⚠ 单独成段
    if (line.startsWith('⚠') && (tools.length === 0 || !/ 出错：/.test(line))) {
      flushTools();
      flushProse();
      segments.push({ kind: 'notice', text: line.replace(/^⚠\s*/, '') });
      continue;
    }
    if (/^[⚙⚠]/.test(line)) {
      // 工具行之间只隔空行时仍算同一段
      if (prose.join('').trim()) {
        flushTools();
        flushProse();
      }
      prose = [];
      tools.push(line);
      continue;
    }
    const section = /^=== (.+) ===$/.exec(line);
    if (section) {
      flushTools();
      flushProse();
      segments.push({ kind: 'section', title: section[1] });
      continue;
    }
    if (tools.length && line.trim()) {
      flushTools();
    }
    prose.push(line);
  }
  flushTools();
  flushProse();
}

/**
 * 一段工具的一行摘要：只列非准备步骤，同一动作合并计数，如「取翻译资料 · 查词典 ×2 · 提交译文 ×3（2 次出错）」；
 * 全是准备步骤时写「准备 3 步」。
 */
export function toolsSummary(items: ToolItem[]): string {
  const groups = new Map<string, { count: number; errors: number }>();
  let prep = 0;
  let prepErrors = 0;
  for (const item of items) {
    if (item.prep) {
      prep += item.count;
      prepErrors += item.errors.length;
      continue;
    }
    const group = groups.get(item.action) ?? { count: 0, errors: 0 };
    group.count += item.count;
    group.errors += item.errors.length;
    groups.set(item.action, group);
  }
  const errorsText = (n: number) => (n ? `（${n} 次出错）` : '');
  if (groups.size === 0) return `准备 ${prep} 步${errorsText(prepErrors)}`;
  return [...groups].map(([action, group]) => `${action}${group.count > 1 ? ` ×${group.count}` : ''}${errorsText(group.errors)}`).join(' · ')
    + errorsText(prepErrors);
}
