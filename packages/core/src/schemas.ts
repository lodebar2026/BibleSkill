/**
 * 工作文件 schema。ClauseEntity、ClauseText 的既有字段保持稳定（编辑器等下游依赖它们），新功能只**追加**字段。
 */
import { z } from 'zod';
import { VERB_STEM_NAMES } from './clause-type.js';
import { isTokenId } from './ids.js';
import { LOGIC_RELATIONS } from './logic.js';
import { segmentsMarkup } from './segments.js';

const TokenId = z.string().refine(isTokenId, { message: '不是合法词 id' });
const TokenRange = z.string().regex(/^[on]\d{11,12}(-[on]\d{11,12})?$/, '词范围应为 id 或 id-id');
/** 可分几段的词范围，逗号隔开（谓语是隔开的两个动词时：创 30:7 וַתַּהַר עוֹד וַתֵּלֶד）。 */
const TokenRanges = z.string().regex(/^[on]\d{11,12}(-[on]\d{11,12})?(,[on]\d{11,12}(-[on]\d{11,12})?)*$/, '词范围应为 id、id-id，多段用逗号隔开');
const ClauseKey = z.string().regex(/^\d{7,}[a-z]+$/, '子句 id 应为 bcv+sub，如 1001001a');
/** 关联读法组：几个子句的可选读法要连起来才成立时，标同一个 R1、R2…（本章内唯一）。 */
const ReadingLabel = z.string().regex(/^R\d+$/, '关联读法组应写 R1、R2…');

export const CLAUSE_STATUSES = ['accepted', 'ambiguous', 'needs-review'] as const;

/** 逻辑上关联的子句：单个子句 id，或连续一段「首id-末id」。 */
export const ClauseLogicSchema = z.object({
  relation: z.enum(LOGIC_RELATIONS),
  target: z.string().regex(/^\d{7,}[a-z]+(-\d{7,}[a-z]+)?$/, 'logic.target 应为子句 id 或「首id-末id」，如 1030025d-1030026c'),
  note: z.string().optional(),
});

export type ClauseLogic = z.infer<typeof ClauseLogicSchema>;

export const ClauseAlternativeSchema = z.object({
  /** 另一种读法的简述，如「2b 挂到 2a 作时间状语」。 */
  summary: z.string().min(1),
  /** 依据：语法、标点传统、版本、学者意见等。 */
  basis: z.string().optional(),
  parentId: ClauseKey.nullable().optional(),
  modifies: TokenRange.nullable().optional(),
  firstWordId: TokenId.optional(),
  lastWordId: TokenId.optional(),
  reading: ReadingLabel.optional(),
});

export const ClauseEntitySchema = z.object({
  id: ClauseKey,
  type: z.string(),
  parentId: ClauseKey.nullable(),
  /** 父句中被本句修饰的词，或「首id-末id」一段（如并列的先行词 Πέτρον καὶ Ἰωάννην）；结构图连线指向这些词。 */
  modifies: TokenRange.nullable(),
  firstWordId: TokenId,
  lastWordId: TokenId,
  verbRange: TokenRanges.nullable(),
  verbPerson: z.string().nullable(),
  verbStem: z.string().nullable(),
  subjectRange: TokenRange.nullable(),
  /** 逗号分隔的词 id，在这些词之后换行显示。 */
  br: z.string().nullable(),
  alone: z.boolean(),
  // ↓ 本项目追加
  status: z.enum(CLAUSE_STATUSES),
  alternatives: z.array(ClauseAlternativeSchema),
  /** 与 Macula 种子不一致时的说明；一致为 null。 */
  seedDiff: z.string().nullable(),
  /** needs-review 的来由：seedDiff 推翻了哪些 Macula 检查（校验写入，模型不能提交）。复核后仍保留，供日后查看。 */
  reviewReasons: z.array(z.string()).optional(),
  /** 判断依据来源：macula / ai / human / ext:<能力>。 */
  sources: z.array(z.string()),
  note: z.string(),
  version: z.number().int().nonnegative(),
  /** 逻辑关系与句法挂接不同、或需要点明时才有；没有就按句法关系看。 */
  logic: ClauseLogicSchema.nullable().optional(),
  /** 叙事主线的人工判断，覆盖按动词形式的默认（旧约 wayyiqtol、新约不定过去式直说语气为主线）；只用于顶层子句，理由写在 note。 */
  mainline: z.boolean().nullable().optional(),
});

export type ClauseEntity = z.infer<typeof ClauseEntitySchema>;

export const TranslationSegmentSchema = z.object({
  text: z.string(),
  styleName: z.string().optional(),
  note: z.string().optional(),
});

export type TranslationSegment = z.infer<typeof TranslationSegmentSchema>;

/** 原文词 → 中文译词的对照（词级对齐），用于用词统一检查、译法记忆与视图里的原文↔译文高亮。 */
export const RenderingSchema = z.object({
  /** 单个词 id 或 `首-末` 范围（短语整体译为一个中文词时）。 */
  tokens: TokenRange,
  zh: z.string().min(1),
  /** 偏离术语表 preferred 或既有主导译法时必须说明理由。 */
  note: z.string().optional(),
  /** zh 在本行译文中的起始位置（UTF-16 下标）。提交时可省，存盘时由 resolveAlignment 定位补上。 */
  at: z.number().int().nonnegative().optional(),
});

export type Rendering = z.infer<typeof RenderingSchema>;

export const DISPUTE_KINDS = ['textual', 'punctuation', 'syntax', 'lexical', 'other'] as const;

/** 争议处的另一种译法：主译放在 text，其余读法放这里，各自写依据。 */
export const TranslationAlternativeSchema = z.object({
  text: z.string().min(1),
  /** textual 经文异文 / punctuation 断句 / syntax 句法 / lexical 词义 / other */
  kind: z.enum(DISPUTE_KINDS),
  /** 依据：哪个版本、哪种语法分析、哪类译本或学者采此读法。 */
  basis: z.string().min(1),
  /** 与其他子句的可选译法属同一关联读法组时填（与子句分析的 reading 同一套编号）。 */
  reading: ReadingLabel.optional(),
});

export type TranslationAlternative = z.infer<typeof TranslationAlternativeSchema>;

export const ClauseTextSchema = z.object({
  bcv: z.number().int().positive(),
  sub: z.string().regex(/^[a-z]+$/),
  /** 未合并为 1；合并时首句为 N、被合并的后续子句为 0。 */
  translationSpan: z.number().int().nonnegative(),
  /** JSON 字符串：TranslationSegment[]（存字符串而非数组）。 */
  formatted: z.string(),
  /** JSON 字符串：段落标题的 TranslationSegment[]；非 null 即段首。 */
  paraTitle: z.string().nullable(),
  // ↓ 本项目追加
  /** 合并子句（span=0）的对照记在首句上。 */
  renderings: z.array(RenderingSchema),
  /** 争议处的其他译法；主译的取舍理由写在 formatted 的 note 里。 */
  alternatives: z.array(TranslationAlternativeSchema).default([]),
  sources: z.array(z.string()),
  version: z.number().int().nonnegative(),
  /** 写入时的翻译档位（style.md 的 literalness）；旧数据没有，按 2（直译）算。 */
  literalness: z.number().int().min(1).max(5).optional(),
});

export type ClauseText = z.infer<typeof ClauseTextSchema>;

export const GLOSSARY_LEVELS = ['locked', 'preferred'] as const;

export const GlossaryEntrySchema = z.object({
  /** 扩展 Strong（如 H0430G）。扩展 Strong 已区分同形词与专名个体。 */
  strong: z.string().regex(/^[HAG]\d{4}[A-Za-z]?$/),
  /** 只对某一义项生效时填 senseKey（见 senseKey()）；null 表示该 Strong 的所有义项。 */
  senseKey: z.string().nullable(),
  /**
   * 只在这个搭配里生效（见 frame.ts）：介词原形或 obj、obj2，几项用 + 连（「obj2+לְ」「עַל」）。
   * 词的搭配含这几项时，搭配条目优先于同一词的普通条目。没有（null 或不写）为不限搭配。
   */
  frame: z.string().nullish(),
  /**
   * 只对这个词干生效（希伯来、亚兰文动词，见 verbStem()：qal、piel、hiphil、peal…）。
   * 同一词根不同词干分开定译法（יָחַם Qal「交配」、Piel「使…交配」）；有词干的条目优先于同一词的普通条目。没有为不限词干。
   */
  stem: z.string().nullish().refine((value) => !value || VERB_STEM_NAMES.has(value), { message: '词干名不对（qal、niphal、piel、pual、hiphil、hophal、hithpael、peal、pael、haphel…）' }),
  lemma: z.string(),
  /** 被隔开的几段用「…」连接；写成三个点的改过来，否则与译文里的写法对不上。 */
  zh: z.string().min(1).transform((zh) => zh.replace(/\.{3,}/g, '…')),
  /** locked 必须照用；preferred 为默认译法，偏离须写理由。 */
  level: z.enum(GLOSSARY_LEVELS),
  note: z.string(),
  /** 适用范围：all 或书卷名。 */
  scope: z.string(),
  version: z.number().int().nonnegative(),
});

/**
 * 用词统一的归并键：扩展 Strong + Macula 义项（旧约 SDBH、新约 Louw-Nida）。
 * 没有义项标注时只用 Strong。Macula 给一个词标了几个义项（空格分隔，如创 41:40 נָשַׁק
 * `004944001001000 004944001003000`）时只取第一个：整串作键会自成一类，没有既有译法，
 * 偏离检查就漏掉了（41:40 由前文的“亲吻”改作“服从”没被拦下）。
 */
export function senseKey(strong: string, sense: string | null | undefined): string {
  const primary = sense?.trim().split(/\s+/)[0];
  return primary ? `${strong}|${primary}` : strong;
}

/** 术语表里旧的多义项键（`G1100|33.2 33.3`）按 senseKey() 的规则归一，便于与词的键比较。 */
export function normalizeSenseKey<T extends string | null | undefined>(key: T): T {
  if (!key) {
    return key;
  }
  const bar = key.indexOf('|');
  return (bar < 0 ? key : senseKey(key.slice(0, bar), key.slice(bar + 1))) as T;
}

export type GlossaryEntry = z.infer<typeof GlossaryEntrySchema>;

/** 术语偏好、批量替换里的 Strong：带后缀的（H5647H）只配这一个；不带后缀的基本号（H5647）配所有后缀变体。 */
export function strongMatches(pattern: string, strong: string): boolean {
  return pattern === strong || (!/[A-Za-z]$/.test(pattern) && strong.replace(/[A-Za-z]$/, '') === pattern);
}

export const RuleSchema = z.object({
  id: z.string().min(1),
  /** analyze | translate */
  task: z.enum(['analyze', 'translate']),
  pattern: z.string().min(1),
  resolution: z.string().min(1),
  examples: z.array(z.string()),
  version: z.number().int().nonnegative(),
});

export type Rule = z.infer<typeof RuleSchema>;

/** 个人风格的结构化选项（style.md 的 frontmatter）。 */
export const CLAUSE_ORDERS = ['fluent', 'source'] as const;
export const DISPUTE_MODES = ['off', 'on'] as const;

/** 翻译档位：1 最贴近原文形式，5 最偏意义。详细规则见 prompts/literalness.md。 */
export const LITERALNESS_LEVELS = {
  1: { name: '逐字', summary: '尽量保留原文语序与词数，一个原文词对应一个译词；不合并子句；补出的词都放进 [ ]' },
  2: { name: '直译', summary: '形式对等：保留子句划分、语序中的强调、重复与修辞；只在中文不能成句时调整语序或合并子句；补词放进 [ ]；严格统一用词' },
  3: { name: '平衡', summary: '保留原文意象与重要结构，句式可按中文调整，原因、目的从句也可合并；用词统一照旧；只有带实质内容的补词放进 [ ]' },
  4: { name: '意义对等', summary: '按意思用自然的中文重组句子；比喻、成语、度量衡、修辞问句可译出其意；可补名词主语；不用 [ ]；用词统一只作提示' },
  5: { name: '意译', summary: '释义：用当代中文说清原文的意思，可补出读者理解所需的隐含信息（指代、文化背景），但不加原文没有的论断；不用 [ ]' },
} as const satisfies Record<number, { name: string; summary: string }>;

export type Literalness = keyof typeof LITERALNESS_LEVELS;

/** 默认档位：直译（本项目原有的规则）。 */
export const DEFAULT_LITERALNESS: Literalness = 2;

export const StyleOptionsSchema = z.object({
  /** 后置状语与简短限制性关系从句：fluent = 中文不通顺时合并前置（默认）；source = 时间、“直到”从句保留原文语序，关系从句不合并。只在第 2、3 档生效。 */
  clauseOrder: z.enum(CLAUSE_ORDERS).default('fluent'),
  /** 翻译档位 1–5，见 LITERALNESS_LEVELS。 */
  literalness: z.coerce.number().int().min(1).max(5).default(DEFAULT_LITERALNESS).transform((value) => value as Literalness),
  /** 解经争议：off = 不处理（默认，省 token）；on = 标出 ambiguous、给 alternatives、不列经文异文。单次请求可用工具参数 disputes 临时打开。 */
  disputes: z.enum(DISPUTE_MODES).default('off'),
});

export type StyleOptions = z.infer<typeof StyleOptionsSchema>;

/** 实际生效的 clauseOrder：第 1 档总是保留原文语序，第 4、5 档总是按中文语序。 */
export function effectiveClauseOrder(options: StyleOptions): (typeof CLAUSE_ORDERS)[number] {
  if (options.literalness === 1) {
    return 'source';
  }
  return options.literalness >= 4 ? 'fluent' : options.clauseOrder;
}

/** 第 4、5 档：用词统一只作提示，不用 [ ] 标补词。 */
export function isMeaningBased(level: number): boolean {
  return level >= 4;
}

export type Style = { options: StyleOptions; text: string };

/** 术语偏好（terms.yaml）：比术语表弱，只作选词提示；需要强制时升级为 glossary 的 preferred。 */
export const TermPreferenceSchema = z.object({
  lemma: z.string().min(1),
  strong: z.string().regex(/^[HAG]\d{4}[A-Za-z]?$/).optional(),
  senseKey: z.string().optional(),
  zh: z.string().min(1),
  /** 不要用的译法（通常是修改历史里被改掉的）。 */
  avoid: z.array(z.string()).default([]),
  note: z.string().optional(),
});

export type TermPreference = z.infer<typeof TermPreferenceSchema>;

export const HISTORY_ORIGINS = ['ai', 'human', 'replace', 'import'] as const;

export type HistoryOrigin = (typeof HISTORY_ORIGINS)[number];

/**
 * 译文修改历史（<书名>/chNN/history.jsonl 的一行）。工具写入时 before/after 是 ClauseText；
 * 从外部导入的历史只有文本（字符串），没有 renderings。新增的子句 before 为 null，删掉的子句 after 为 null。
 */
export const HistoryEntrySchema = z.object({
  bcv: z.number().int().positive(),
  /** 外部导入按整节记录时为空串。 */
  sub: z.string(),
  at: z.string(),
  origin: z.enum(HISTORY_ORIGINS),
  before: z.union([ClauseTextSchema, z.string(), z.null()]),
  after: z.union([ClauseTextSchema, z.string(), z.null()]),
});

export type HistoryEntry = z.infer<typeof HistoryEntrySchema>;

export function parseSegments(formatted: string): TranslationSegment[] {
  return z.array(TranslationSegmentSchema).parse(JSON.parse(formatted));
}

/** 纯文本（补词不带括号）；rendering 的 zh、at 按它算。 */
export function segmentsText(formatted: string): string {
  return parseSegments(formatted).map((segment) => segment.text).join('');
}

/** 标记文本（补词带 [ ]）；给模型看、给人编辑用。 */
export function formattedMarkup(formatted: string): string {
  return segmentsMarkup(parseSegments(formatted));
}
