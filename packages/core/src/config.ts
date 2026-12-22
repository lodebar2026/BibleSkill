/**
 * 运行配置：工作目录（翻译项目）与数据库路径。
 *
 * - 工作目录：环境变量 BS_WORKDIR；未设置时用当前目录（CLI 启动 MCP 时 cwd 即项目目录）
 * - 数据库：环境变量 BS_DATA_DB，否则读 `<workdir>/config.json` 的 `dataDb`
 * - 模型：`config.json` 的 `models`，缺的项用 DEFAULT_MODELS
 * - sessionReuseMinutes：studio 对话接着用上次模型会话的期限（分钟，即模型的提示词缓存期），过了默认开新会话。
 *   可以是一个数（两家都用），或按家写 {"claude": 60, "agy": 5}；没写的：claude 按登录方式自动取（订阅 60、API key 5，acp-host.ts），agy 用 5
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { LexiconClass, WordLanguage } from './content-word.js';

/**
 * 能取新约校勘本（UBS5 / NA28）原文的扩展工具，由私有扩展配置声明（install.sh --ext）。
 * ext.json 里可以是按优先级排的数组（每项带 source），运行时 briefing 用第一个。
 */
export type CriticalTextTool = { server: string; tool: string; args?: Record<string, unknown>; source?: string };

/**
 * 按词类分工的词典（ext.json 的 lexicon.briefingBy）：按顺序取第一条对得上的规则，这个词的本处义项按 resources 的顺序从这几部取，
 * 第一部是主力、后面的是辅助校准（代替 briefing 的那几部）。testament、lang、pos 不写为不限；pos 可以是一个或几个词类（见 LexiconClass）。
 * 虚词（介词、连词、小品词、否定词、代词等）本来不进 terms，有规则对上、且词典里列了本节出处时才给。
 */
export type LexiconRule = { testament?: 'ot' | 'nt'; lang?: WordLanguage; pos?: LexiconClass | LexiconClass[]; resources: string[] };

/**
 * 学术词典（ext.json 的 lexicon）：写法同 CriticalTextTool。
 * briefing：翻译 briefing 里给哪几部词典的简义（扩展返回的 resource 代号，按此顺序）；不写就不进 briefing，只在编辑器「词典」页用。
 * briefingBy：按词类分工的词典（见 LexiconRule）；没有规则对上的词照 briefing。
 * full：给本处义项全文（含支配格、介词搭配、所引经文，去掉死海古卷、便西拉等圣经以外的出处）的词典；其余的只给简义。
 * guide：模型按需自己查时可选的词典与各自的用处（{ 代号: 什么时候查 }），写进翻译 briefing 的 lexiconTool。
 */
export type LexiconTool = CriticalTextTool & { briefing?: string[]; briefingBy?: LexiconRule[]; full?: string[]; guide?: Record<string, string> };

/**
 * 译本对照：扩展里能按节取各译本的工具（install.sh --ext 的 comparison）。calls 是几次并行调用（如按来源拆开，先到先显示），
 * 每次的参数会补上 { bcv }；工具返回 JSON：{ entries: [{ version, label, text, footnotes?, mappingNote?, error? }] }。
 */
export type ComparisonTool = {
  server: string;
  /** testament 限定只在旧约（ot）或新约（nt）调用，如只有希伯来圣经译本的来源。 */
  calls: Array<{ tool: string; args?: Record<string, unknown>; testament?: 'ot' | 'nt' }>;
  /** 界面里各译本的先后（version 码）：列出的按此顺序排在前面，没列出的按调用先后排在后面。 */
  order?: string[];
  /**
   * 整章取译本的工具（同一个 server），对照阅读里换译本用；没有就不能换（不逐节去凑一章）。
   * 每次的参数是 calls 里那一次的 args，加上这里的 args 与 { startBcv, endBcv, versions? }（一章之内，真实的首末节）；返回见 ChapterEntry。
   */
  chapter?: { tool: string; args?: Record<string, unknown> };
};

/**
 * 对照纠错的参照（ext.json 的 reference）：
 * - projects：参照项目，与本项目目录布局相同的另一个翻译工作目录（见 reference-project.ts），逐子句比译文与子句分析；
 * - versions：送去比较的译本（comparison 返回的 version 码，如 CUVS、ESV），只比整节译文的意思。
 */
export type ReferenceProject = { name: string; root: string; label?: string };
export type ReferenceConfig = { projects: ReferenceProject[]; versions: string[] };

function referenceConfig(value: unknown, workdir: string): ReferenceConfig | undefined {
  const given = (value && typeof value === 'object' ? value : {}) as { projects?: unknown; versions?: unknown };
  const projects = (Array.isArray(given.projects) ? given.projects : [])
    .filter((item): item is ReferenceProject => !!item && typeof item.name === 'string' && typeof item.root === 'string' && !!item.name && !!item.root)
    .map((item) => ({ ...item, root: path.resolve(workdir, item.root.replace(/^~(?=\/|$)/, process.env.HOME ?? '~')) }));
  const versions = (Array.isArray(given.versions) ? given.versions : []).filter((item): item is string => typeof item === 'string' && !!item);
  return projects.length > 0 || versions.length > 0 ? { projects, versions } : undefined;
}

/**
 * 语法书反查：扩展里能按节列出语法书中讨论这一节之处的工具（install.sh --ext 的 grammar）。
 * 列表工具参数补上 { bcv }（英文节号编码），article 是取某篇正文的工具，参数补上 { resource, ref }；格式见 README「扩展 MCP」。
 */
export type GrammarTool = {
  server: string;
  tool: string;
  args?: Record<string, unknown>;
  article?: { tool: string; args?: Record<string, unknown> };
};

/**
 * 背景面板：扩展里按经文范围取地点、人物、事件与年代的工具（install.sh --ext 的 background）。
 * 参数补上 { startBcv, endBcv }；entity 取某个人物或地点的详情，参数补上 { id }；commentary 取背景注释，参数同 tool。
 * 没配置或扩展不可用时，面板退回数据库里的公开专名数据（TIPNR）。格式见 README「扩展 MCP」。
 */
export type BackgroundTool = {
  server: string;
  tool: string;
  args?: Record<string, unknown>;
  entity?: { tool: string; args?: Record<string, unknown> };
  commentary?: { tool: string; args?: Record<string, unknown> };
};

/**
 * 各任务用哪个 CLI 与模型，写法 `<cli>:<模型>[@思考级别]`，cli 为 claude 或 agy（core/agent.ts 按它调用）。
 * chat 是结构图编辑器（studio）里对话用的模型，没写时同 analyze；compare 是对照纠错用的，没写时同 translate。
 */
export type TaskModels = { analyze: string; translate: string; compare: string; chat: string };

/** 测试中 Argon 找争议最全，Opus 译文最好（创 30:32-33、徒 7:16 对比）。 */
export const DEFAULT_MODELS: TaskModels = { analyze: 'agy:gemini-helium-medium', translate: 'agy:gemini-helium-medium', compare: 'agy:gemini-helium-medium', chat: 'agy:gemini-helium-medium' };

export type ModelSpec = { cli: 'claude' | 'agy'; model: string; effort?: string };

/** claude 没写 @思考级别时用 medium（Claude Code 自己的默认更高，翻译一段的思考常比要提交的内容还长）；agy 的级别写在模型名里。 */
export const DEFAULT_CLAUDE_EFFORT = 'medium';

export function parseModelSpec(spec: string): ModelSpec {
  const match = /^(claude|agy):([^@\s]+)(?:@(low|medium|high|xhigh|max))?$/.exec(spec.trim());
  if (!match) {
    throw new Error(`模型写法不对：${spec}（应为 claude:<模型>[@思考级别] 或 agy:<模型>，如 claude:opus@high、agy:gemini-4-argon-medium）`);
  }
  const cli = match[1] as ModelSpec['cli'];
  return { cli, model: match[2], effort: match[3] ?? (cli === 'claude' ? DEFAULT_CLAUDE_EFFORT : undefined) };
}

/**
 * lxx：能按经文范围取七十士译本的扩展工具（ext.json 的 lxx，写法同 criticalText）；新约引用旧约时 briefing 点名让模型调用。
 * lexicon：能按词查学术词典的扩展工具（写法同 lxx），结构图编辑器的「词典」页用；写了 briefing 时翻译 briefing 也用。
 * grammar：按节反查语法书的扩展工具，分析 briefing、编辑器「语法」页与对话用。
 * background：编辑器「背景」页与地图用的扩展工具。
 */
export type RuntimeConfig = {
  workdir: string; dataDb: string; criticalText?: CriticalTextTool; lxx?: CriticalTextTool; lexicon?: LexiconTool; comparison?: ComparisonTool; grammar?: GrammarTool; background?: BackgroundTool; reference?: ReferenceConfig; models: TaskModels;
  /** 只含 config.json 里写了的（没写的自动取，见上）。 */
  sessionReuseMinutes: SessionReuseMinutes;
};

export type SessionReuseMinutes = Partial<Record<ModelSpec['cli'], number>>;

/** agy（Gemini 的隐式缓存没有承诺的期限）与推断不出登录方式时的期限。 */
export const DEFAULT_SESSION_REUSE_MINUTES = 5;

function sessionReuseMinutes(value: unknown): SessionReuseMinutes {
  const valid = (item: unknown): item is number => typeof item === 'number' && Number.isFinite(item) && item >= 0;
  if (valid(value)) return { claude: value, agy: value };
  const given = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  return Object.fromEntries((['claude', 'agy'] as const).filter((cli) => valid(given[cli])).map((cli) => [cli, given[cli]]));
}

function taskModels(value: unknown): TaskModels {
  const given = (value ?? {}) as Partial<Record<keyof TaskModels, unknown>>;
  const pick = (key: keyof TaskModels) => (typeof given[key] === 'string' && given[key] ? given[key] as string : DEFAULT_MODELS[key]);
  const analyze = pick('analyze');
  const translate = pick('translate');
  const orDefault = (key: keyof TaskModels, fallback: string) => (typeof given[key] === 'string' && given[key] ? given[key] as string : fallback);
  return { analyze, translate, compare: orDefault('compare', translate), chat: orDefault('chat', analyze) };
}

export function resolveConfig(env: NodeJS.ProcessEnv = process.env): RuntimeConfig {
  const workdir = path.resolve(env.BS_WORKDIR ?? process.cwd());
  const configPath = path.join(workdir, 'config.json');
  const config = existsSync(configPath)
    ? JSON.parse(readFileSync(configPath, 'utf8')) as { dataDb?: unknown; criticalText?: CriticalTextTool | CriticalTextTool[]; lxx?: CriticalTextTool; lexicon?: LexiconTool; comparison?: ComparisonTool; grammar?: GrammarTool; background?: BackgroundTool; reference?: unknown; models?: unknown; sessionReuseMinutes?: unknown }
    : {};
  const criticalText = [config.criticalText ?? []].flat().find((item) => item?.server && item.tool);
  const lxx = config.lxx?.server && config.lxx.tool ? config.lxx : undefined;
  const lexicon = config.lexicon?.server && config.lexicon.tool ? config.lexicon : undefined;
  const comparison = config.comparison?.server && Array.isArray(config.comparison.calls) && config.comparison.calls.length > 0 ? config.comparison : undefined;
  const grammar = config.grammar?.server && config.grammar.tool
    ? { ...config.grammar, article: config.grammar.article?.tool ? config.grammar.article : undefined }
    : undefined;
  const background = config.background?.server && config.background.tool
    ? { ...config.background, entity: config.background.entity?.tool ? config.background.entity : undefined, commentary: config.background.commentary?.tool ? config.background.commentary : undefined }
    : undefined;
  const reference = referenceConfig(config.reference, workdir);
  const models = taskModels(config.models);
  const reuse = sessionReuseMinutes(config.sessionReuseMinutes);
  if (env.BS_DATA_DB) {
    return { workdir, dataDb: path.resolve(env.BS_DATA_DB), criticalText, lxx, lexicon, comparison, grammar, background, reference, models, sessionReuseMinutes: reuse };
  }
  if (!existsSync(configPath)) {
    throw new Error(`工作目录 ${workdir} 下没有 config.json，也没有设置 BS_DATA_DB：请先运行 scripts/install.sh`);
  }
  if (typeof config.dataDb !== 'string' || config.dataDb.length === 0) {
    throw new Error(`${configPath} 缺少 dataDb`);
  }
  return { workdir, dataDb: path.resolve(workdir, config.dataDb), criticalText, lxx, lexicon, comparison, grammar, background, reference, models, sessionReuseMinutes: reuse };
}
