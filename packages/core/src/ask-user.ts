/**
 * 模型问用户的确认项（bibleskill MCP 的 ask_user 工具）：1–4 个问题，每个是单选、多选或是 / 否。
 * MCP 工具用 normalizeQuestions 校验并整理参数；编辑器从这次工具调用的参数里取出问题，本轮结束后弹窗让用户选，
 * 回答（answerText）作为下一轮对话发回同一个模型会话。纯函数，前端也用（@bs/core/ask-user）。
 */

export type AskOption = { label: string; description?: string };
export type AskQuestion = {
  /** 问题全文。 */
  question: string;
  /** 简短标签（12 字以内），弹窗里作小标题。 */
  header?: string;
  type: 'single' | 'multi' | 'yesno';
  /** 单选、多选的选项（2–6 个）；是 / 否题不用给。 */
  options: AskOption[];
};

export const ASK_LIMITS = { questions: 4, minOptions: 2, maxOptions: 6 } as const;

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

function parseList(value: unknown): unknown[] {
  if (typeof value === 'string') {
    try {
      return parseList(JSON.parse(value));
    } catch {
      throw new Error('questions 要是 JSON 数组');
    }
  }
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object') return [value];
  return [];
}

function normalizeType(value: unknown, hasOptions: boolean): AskQuestion['type'] {
  const raw = text(value).toLowerCase().replace(/[-_\s]/g, '');
  if (['single', 'radio', 'one', 'singlechoice', '单选'].includes(raw)) return 'single';
  if (['multi', 'multiple', 'checkbox', 'many', 'multichoice', 'multiselect', '多选'].includes(raw)) return 'multi';
  if (['yesno', 'yn', 'boolean', 'bool', 'confirm', '是否'].includes(raw)) return 'yesno';
  if (!raw) return hasOptions ? 'single' : 'yesno';
  throw new Error(`未知的题型 ${String(value)}：用 single（单选）、multi（多选）或 yesno（是 / 否）`);
}

/** 校验并整理 ask_user 的参数；不合格时抛出说明哪里不对的错误（模型据此重发）。 */
export function normalizeQuestions(input: unknown): AskQuestion[] {
  const raw = input && typeof input === 'object' && !Array.isArray(input) && 'questions' in input ? (input as { questions: unknown }).questions : input;
  const list = parseList(raw);
  if (list.length === 0) throw new Error('缺少 questions：至少一个问题');
  if (list.length > ASK_LIMITS.questions) throw new Error(`一次最多问 ${ASK_LIMITS.questions} 个问题，这次有 ${list.length} 个`);
  return list.map((item, index) => {
    const entry = (item && typeof item === 'object' ? item : { question: item }) as Record<string, unknown>;
    const question = text(entry.question ?? entry.text ?? entry.prompt);
    if (!question) throw new Error(`第 ${index + 1} 个问题缺少 question`);
    const options = (Array.isArray(entry.options) ? entry.options : []).map((option) => {
      const value = (option && typeof option === 'object' ? option : { label: option }) as Record<string, unknown>;
      const label = text(value.label ?? value.text ?? value.value);
      const description = text(value.description ?? value.detail);
      return { label, ...(description ? { description } : {}) };
    }).filter((option) => option.label);
    const type = normalizeType(entry.type ?? (entry.multiSelect === true ? 'multi' : undefined), options.length > 0);
    if (type !== 'yesno' && (options.length < ASK_LIMITS.minOptions || options.length > ASK_LIMITS.maxOptions)) {
      throw new Error(`第 ${index + 1} 个问题（${type === 'multi' ? '多选' : '单选'}）要有 ${ASK_LIMITS.minOptions}–${ASK_LIMITS.maxOptions} 个选项，现在 ${options.length} 个`);
    }
    if (new Set(options.map((option) => option.label)).size !== options.length) throw new Error(`第 ${index + 1} 个问题的选项有重复`);
    const header = text(entry.header ?? entry.title);
    return { question, ...(header ? { header: header.slice(0, 12) } : {}), type, options: type === 'yesno' ? [] : options };
  });
}

/** 一个问题的回答：选中的选项（是 / 否题为「是」或「否」），另填的文字。 */
export type AskAnswer = { selected: string[]; other?: string };

/**
 * 用户的回答整理成发回模型的一段话：只写回答本身，不抄问题——回答发回提问的那个模型会话，问了什么它知道。
 * 一个问题时就是选的内容；几个问题时按题号列；补充说明接在后面。
 */
export function answerText(questions: AskQuestion[], answers: AskAnswer[], note?: string): string {
  const picks = questions.map((_, index) => {
    const answer = answers[index] ?? { selected: [] };
    return [...answer.selected, ...(answer.other?.trim() ? [answer.other.trim()] : [])].join('；');
  });
  const lines = picks.length === 1
    ? (picks[0] ? [picks[0]] : [])
    : picks.map((pick, index) => `${index + 1}. ${pick || '不答'}`);
  if (note?.trim()) lines.push(...(lines.length > 0 ? [''] : []), note.trim());
  return lines.join('\n');
}
