/**
 * 诗歌与修辞结构的工作文件（每章 chNN/poetry.json）。
 *
 * 三层单位：诗行（colon）→ 联（strophe：单行、二行、三行……）→ 诗节（stanza）。
 * - 旧约诗：spans 按范围标出哪些词是诗（起止到词，范围外按散文）；诗行在节末、诗末自动断，节内的断点记在 breaks。
 *   联的成员是诗行 id `bcv.n`（该节诗里的第 n 行，1 起）。
 * - 新约与散文中的修辞：不切诗行，联的成员是子句 id。
 *
 * 平行按成分对应来标（links：A 行哪段对 B 行哪段、是哪类词对）；同序、交错、省略等格局由代码推出
 * （poetry-pattern.ts），不让模型直接给“同义 / 反义 / 综合”这类标签。
 */
import { z } from 'zod';

const TokenRange = z.string().regex(/^[on]\d{11,12}(-[on]\d{11,12})?$/, '词范围应为 id 或 id-id');
const ClauseKey = z.string().regex(/^\d{7,}[a-z]+$/, '子句 id 应为 bcv+字母，如 19001001a');
export const COLON_ID_RE = /^(\d{7,})\.(\d+)$/;
const ColonKey = z.string().regex(COLON_ID_RE, '诗行 id 应为 bcv.n，如 19001001.2');
/** 联的成员：诗行或子句。 */
export const MemberKey = z.union([ColonKey, ClauseKey]);
/** 一个成员，或「首-末」一段成员。 */
const MemberRange = z.string().regex(/^(\d{7,}(\.\d+|[a-z]+))(-\d{7,}(\.\d+|[a-z]+))?$/, '应为诗行/子句 id 或「首id-末id」');

/** 词对类型。 */
export const WORD_PAIR_KINDS = ['synonym', 'antonym', 'correlative', 'augmented', 'epithet', 'figurative', 'repetition', 'numeric'] as const;
export type WordPairKind = (typeof WORD_PAIR_KINDS)[number];
export const WORD_PAIR_LABELS: Record<WordPairKind, string> = {
  synonym: '同义', antonym: '反义', correlative: '相关', augmented: '扩充', epithet: '称号',
  figurative: '比喻', repetition: '重复', numeric: '数字',
};

/** 联的语义关系（辅助标签，可不填）。anaphora、antithesis 多用于新约。 */
export const STROPHE_KINDS = ['restate', 'contrast', 'advance', 'simile', 'anaphora', 'antithesis'] as const;
export type StropheKind = (typeof STROPHE_KINDS)[number];
export const STROPHE_KIND_LABELS: Record<StropheKind, string> = {
  restate: '重述', contrast: '对照', advance: '推进', simile: '比喻', anaphora: '首语重复', antithesis: '对仗',
};

/** 位置上的特殊格局：阶梯式、梯田式（顶针）、枢轴式。 */
export const STROPHE_PATTERNS = ['staircase', 'terrace', 'pivot'] as const;
export type StrophePatternKind = (typeof STROPHE_PATTERNS)[number];
export const STROPHE_PATTERN_LABELS: Record<StrophePatternKind, string> = { staircase: '阶梯', terrace: '梯田', pivot: '枢轴' };

export const DEVICE_KINDS = ['inclusio', 'refrain', 'keyword', 'janus', 'merism', 'hendiadys', 'wordplay'] as const;
export type DeviceKind = (typeof DEVICE_KINDS)[number];
export const DEVICE_LABELS: Record<DeviceKind, string> = {
  inclusio: '首尾呼应', refrain: '副歌', keyword: '关键词', janus: '一词两义', merism: '两极并举', hendiadys: '重言', wordplay: '双关',
};

export const PoetryLinkSchema = z.object({
  /** 前一行（成员）里的一段词。 */
  a: TokenRange,
  /** 后一行（成员）里与它对应的一段词。 */
  b: TokenRange,
  kind: z.enum(WORD_PAIR_KINDS),
  /** b 比 a 长，是为补足诗行长度的说法（补偿成分）。 */
  ballast: z.boolean().optional(),
  note: z.string().optional(),
});
export type PoetryLink = z.infer<typeof PoetryLinkSchema>;

export const StropheSchema = z.object({
  /** 按先后排的诗行或子句 id。 */
  members: z.array(MemberKey).min(1).max(8),
  kind: z.enum(STROPHE_KINDS).optional(),
  pattern: z.enum(STROPHE_PATTERNS).optional(),
  links: z.array(PoetryLinkSchema).default([]),
  /** 引子（anacrusis）：首行开头、在平行之外的几个词，如拿 2:4 的 וַאֲנִי אָמַרְתִּי「而我说」。仍留在首行里，不参与对应。 */
  intro: TokenRange.optional(),
  note: z.string().optional(),
});
export type Strophe = z.infer<typeof StropheSchema>;

export const StanzaSchema = z.object({
  first: MemberKey,
  last: MemberKey,
  title: z.string().optional(),
});
export type Stanza = z.infer<typeof StanzaSchema>;

export const PoetryDeviceSchema = z.object({
  kind: z.enum(DEVICE_KINDS),
  ranges: z.array(TokenRange).min(1),
  note: z.string().optional(),
});
export type PoetryDevice = z.infer<typeof PoetryDeviceSchema>;

/** 交错标签：A、B、C…，对应的后半写 A′（也接受 A' ）。中心可以单独一个不带撇的字母。 */
const ChiasmLabel = z.string().regex(/^[A-Z][′']?$/, '交错标签应为 A、B…或 A′、B′…').transform((label) => label.replace("'", '′'));

export const ChiasmSchema = z.object({
  elements: z.array(z.object({ label: ChiasmLabel, range: z.union([MemberRange, TokenRange]) })).min(3),
  note: z.string().optional(),
});
export type Chiasm = z.infer<typeof ChiasmSchema>;

export const QuoteSchema = z.object({
  /** 新约里引用、暗引旧约的子句：子句 id 或「首id-末id」。 */
  clauses: z.string().regex(/^\d{7,}[a-z]+(-\d{7,}[a-z]+)?$/, '应为子句 id 或「首id-末id」'),
  /** 旧约出处，如「诗 16:8-11」。 */
  ot: z.string().min(1),
  kind: z.enum(['quote', 'allusion']),
  note: z.string().optional(),
});
export type Quote = z.infer<typeof QuoteSchema>;

const OtTokenId = z.string().regex(/^o\d{12}$/, '应为旧约词 id');

/** 诗的范围：首词到末词（可以跨节、跨章内多节）。 */
export const PoetrySpanSchema = z.object({ first: OtTokenId, last: OtTokenId });
export type PoetrySpan = z.infer<typeof PoetrySpanSchema>;

/** 提交与存盘共用的内容（存盘另有 version）。 */
export const PoetryContentSchema = z.object({
  /** 哪些词是诗（旧约）。没有标的按散文；诗前引出它的叙事（「摩西……唱歌说」）留在范围外。 */
  spans: z.array(PoetrySpanSchema).default([]),
  /** 节内的诗行断点：在这些词之后换行。节末、诗的末尾本来就断，不用写。 */
  breaks: z.array(OtTokenId).default([]),
  strophes: z.array(StropheSchema).default([]),
  stanzas: z.array(StanzaSchema).default([]),
  devices: z.array(PoetryDeviceSchema).default([]),
  chiasms: z.array(ChiasmSchema).default([]),
  quotes: z.array(QuoteSchema).default([]),
});
export type PoetryContent = z.infer<typeof PoetryContentSchema>;

export const PoetryFileSchema = PoetryContentSchema.extend({ version: z.number().int().nonnegative().default(0) });
export type PoetryFile = z.infer<typeof PoetryFileSchema>;

export function emptyPoetry(): PoetryFile {
  return { version: 0, spans: [], breaks: [], strophes: [], stanzas: [], devices: [], chiasms: [], quotes: [] };
}

export function colonId(bcv: number, index: number): string {
  return `${bcv}.${index}`;
}

export function parseColonId(id: string): { bcv: number; index: number } | null {
  const match = COLON_ID_RE.exec(id);
  return match ? { bcv: Number(match[1]), index: Number(match[2]) } : null;
}

/** 成员 id 所在的节。 */
export function memberBcv(id: string): number {
  const match = /^(\d{7,})/.exec(id);
  if (!match) {
    throw new Error(`不是诗行或子句 id: ${id}`);
  }
  return Number(match[1]);
}

/** 一段成员「首-末」→ [首, 末]。 */
export function parseMemberRange(range: string): [string, string] {
  const [first, last] = range.split('-');
  return [first, last ?? first];
}
