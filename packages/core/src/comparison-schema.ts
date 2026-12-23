/**
 * 对照纠错的结果（每章 comparison.json）与扩展译本对照工具的返回格式。纯定义，浏览器端也用（@bs/core/comparison-schema）。
 *
 * 一节一条记录：对照过就有记录（没有差异时 items 为空），重新对照整节替换，人已标过的 status 按 key 保留。
 */
import { z } from 'zod';

/** lexical 用词 / grammar 语法读法（时体、语态、人称数、格、分词与不定式的功能）/ syntax 句法（切分、挂靠、修饰对象）/ meaning 意思不同或相反 / omission 漏译 / addition 增译 */
export const COMPARISON_KINDS = ['lexical', 'grammar', 'syntax', 'meaning', 'omission', 'addition'] as const;
export const COMPARISON_SEVERITIES = ['major', 'minor'] as const;
/** ours-wrong 本项目错 / theirs-wrong 参照错（本项目对）/ both-ok 两种都成立（算解经争议）/ unsure 拿不准，要人看 */
export const COMPARISON_VERDICTS = ['ours-wrong', 'theirs-wrong', 'both-ok', 'unsure'] as const;
export const COMPARISON_STATUSES = ['open', 'accepted', 'dismissed'] as const;
export const COMPARISON_REDO = ['translate', 'analyze'] as const;

export type ComparisonKind = typeof COMPARISON_KINDS[number];
export type ComparisonVerdict = typeof COMPARISON_VERDICTS[number];
export type ComparisonStatus = typeof COMPARISON_STATUSES[number];

export const ComparisonItemSchema = z.object({
  /** 节内编号：`<bcv>-<序号>`，标状态用。 */
  id: z.string(),
  /** 本项目的子句（sub）；整节的差异不填。 */
  sub: z.string().regex(/^[a-z]+$/).optional(),
  kind: z.enum(COMPARISON_KINDS),
  severity: z.enum(COMPARISON_SEVERITIES),
  /** 参照来源：参照项目名或译本代码（如 CUVS）。 */
  source: z.string().min(1),
  ours: z.string(),
  theirs: z.string(),
  /** 涉及的原文词：id 或 id-id。 */
  tokens: z.string().optional(),
  verdict: z.enum(COMPARISON_VERDICTS),
  reason: z.string().min(1),
  /** 本项目错时的改法。 */
  fix: z.string().optional(),
  /** 本项目错时要重做哪一步：translate 重译 / analyze 重做子句分析（再重译）。 */
  redo: z.enum(COMPARISON_REDO).nullable(),
  status: z.enum(COMPARISON_STATUSES),
  /** 人标状态时写的话。 */
  note: z.string().optional(),
});

export type ComparisonItem = z.infer<typeof ComparisonItemSchema>;

export const ComparisonVerseSchema = z.object({
  bcv: z.number().int().positive(),
  /** 对照的时间（ISO）。 */
  at: z.string(),
  /** 这次对照用了哪些来源。 */
  sources: z.array(z.string()),
  items: z.array(ComparisonItemSchema),
  version: z.number().int().nonnegative(),
});

export type ComparisonVerse = z.infer<typeof ComparisonVerseSchema>;

/** 重新对照时用来认出「同一条」差异、保留人标过的状态。 */
export function comparisonKey(item: Pick<ComparisonItem, 'sub' | 'kind' | 'source' | 'tokens' | 'theirs'>): string {
  return [item.sub ?? '', item.kind, item.source, item.tokens ?? '', item.theirs.replace(/\s/g, '')].join('|');
}

/** 扩展译本对照工具（config.json 的 comparison）按节返回的一个译本。 */
export type ComparisonEntry = {
  version: string;
  label: string;
  text: string;
  footnotes?: Array<{ marker: string; note: string }>;
  mappingNote?: string;
  error?: string;
  sourceUrl?: string;
};

export type ComparisonPart = { call: number; entries: ComparisonEntry[]; reference?: string; error?: string };

/**
 * 整章取译本的工具（comparison.chapter）返回的一个译本：JSON `{ entries: [...] }`。
 * parts：照译本页面原样的几段文字，start 标另起一段（paragraph 散文、stanza 诗行）或另起一行（line），headings 是这段文字前面的小标题；
 * merged：这一节并进了前一节（parts 为空）；hasLayout：页面带散文分段（没有时各节首段没有 start 不表示「不分段」）。
 */
export type ChapterVersePart = { text: string; start?: 'paragraph' | 'stanza' | 'line'; headings?: string[] };

export type ChapterEntry = {
  version: string;
  label: string;
  verses: Array<{ bcv: number; parts: ChapterVersePart[]; merged?: boolean }>;
  hasLayout?: boolean;
  error?: string;
};

export type ChapterPart = { entries: ChapterEntry[]; error?: string };

/** 解析扩展工具的返回：JSON `{ reference?, entries }`；不是 JSON 时整段当一条。 */
export function parseComparisonResult(call: number, text: string): ComparisonPart {
  try {
    const parsed = JSON.parse(text) as { reference?: string; entries?: ComparisonEntry[] };
    if (Array.isArray(parsed.entries)) {
      return { call, reference: parsed.reference, entries: parsed.entries };
    }
  } catch {
    // 不是 JSON：整段当一条显示
  }
  return { call, entries: [{ version: `#${call + 1}`, label: '扩展返回', text }] };
}
