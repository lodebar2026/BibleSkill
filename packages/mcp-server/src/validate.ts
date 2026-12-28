/**
 * 提交校验。以"节"为单位：通过的节写盘，未通过的节在 errors 里返回 clauseIds，要求整节重提。
 */
import {
  chapterFromBcv,
  paraTitleText,
  segmentsText,
  type ParagraphStart,
  ClauseAlternativeSchema,
  ClauseLogicSchema,
  LOGIC_RELATIONS,
  clauseOfWord,
  containerOf,
  displayClauseType,
  validateBasicType,
  verbInfoFromMorph,
  RenderingSchema,
  TranslationAlternativeSchema,
  isContentWord,
  isTokenId,
  markupToSegments,
  parseClauseId,
  parseTokenRange,
  parseTokenRanges,
  containsRendering,
  briefProblem,
  renderingReason,
  resolveAlignment,
  DISPUTE_KINDS,
  type ClauseEntity,
  type ClauseText,
  type SeedClause,
  type Token,
} from '@bs/core';
import { z } from 'zod';
import { tokensOfRendering } from './consistency.js';
import type { ClauseDisputes } from './disputes.js';

export type VerseError = { bcv: number; clauseIds: string[]; messages: string[] };

function subOrdinal(sub: string): number {
  return [...sub].reduce((value, char) => value * 26 + (char.charCodeAt(0) - 96), 0);
}

function letterOf(index: number): string {
  let value = index + 1;
  let result = '';
  while (value > 0) {
    value -= 1;
    result = String.fromCharCode(97 + (value % 26)) + result;
    value = Math.floor(value / 26);
  }
  return result;
}

/** 空串、undefined 与字符串 "null" / "none"（模型常把 null 写成字符串）都算没填。 */
function isNullish(value: unknown): boolean {
  return value === undefined || (typeof value === 'string' && ['', 'null', 'none'].includes(value.trim().toLowerCase()));
}

const nullableString = z.preprocess((value) => (isNullish(value) ? null : value), z.string().nullable());

/** 子句 id 去掉前导零：模型有时照词 id 的定宽格式写成 09009011a，而 bcv 是 9009011。 */
export function canonicalClauseId(value: unknown): unknown {
  return typeof value === 'string' ? value.trim().replace(/^0+(?=\d{7,}[a-z]+$)/, '') : value;
}

const clauseIdString = z.preprocess(canonicalClauseId, z.string());
const nullableClauseId = z.preprocess((value) => (isNullish(value) ? null : canonicalClauseId(value)), z.string().nullable());

/** 格式错误时按出错字段附上正确写法，免得模型反复猜。 */
const FORMAT_HINTS: Record<string, string> = {
  span: 'span 是整数，不是原文：不合并为 1；合并 N 个连续子句时首句写 N，其后各句写 0、text 为 ""（只有下一节开头没有谓词的子句可以并进本节末句，两节一起提交）',
  merge: 'merge 是合并理由（只写在 span>1 的首句上）：reorder（中文调换了语序）、constituent（断开会切在一个成分中间，note 写明切在哪两个成分之间）',
  tokens: 'tokens 是一个字符串：单个词 id（如 o010010010012、n40001001001）或连续范围「首id-末id」；动词与它带的介词合译成一个中文词、中间隔着别的词时用逗号连接（「动词id,介词id」）；别的不连续的词分成几条 rendering，不要用数组',
  zh: 'zh 是这个（些）词在本行译文里的中文，必须原样出现在去掉 [ ] 的 text 中；被别的词隔开时用「…」连接各段（παθεῖν 在「受多少苦」里写「受…苦」）',
  kind: `kind 只能是 ${DISPUTE_KINDS.join('、')}`,
  firstWordId: 'firstWordId / lastWordId 是 briefing 里的词 id 字符串，如 o010010010011',
  lastWordId: 'firstWordId / lastWordId 是 briefing 里的词 id 字符串，如 o010010010011',
  parentId: 'parentId 是母句的子句 id（bcv+字母，如 1001001a），独立句为 null',
  status: 'status 只能是 accepted、ambiguous 或 needs-review',
  relation: `logic.relation 只能是 ${LOGIC_RELATIONS.join('、')}`,
  target: 'logic.target 是本章的子句 id 或「首id-末id」，如 1030025d-1030026c',
};

function formatMessage(error: z.ZodError): string {
  const keys = new Set(error.issues.map((issue) => [...issue.path].reverse().find((part) => typeof part === 'string')).filter((key) => key !== undefined));
  const hints = [...new Set([...keys].map((key) => FORMAT_HINTS[key as string]).filter(Boolean))];
  return `${z.prettifyError(error)}${hints.length ? `\n正确写法：\n- ${hints.join('\n- ')}` : ''}`;
}

function formatError(label: string, index: number, error: z.ZodError): Error {
  return new Error(`第 ${index + 1} 条${label}格式不对: ${formatMessage(error)}`);
}

/** 每项都应是对象；模型有时先用 [true, false]、[0, 1] 之类的占位值试探格式，直接给出完整写法。 */
export function requireObjects(raw: unknown[], label: string, example: string): void {
  const bad = raw.findIndex((item) => item === null || typeof item !== 'object' || Array.isArray(item));
  if (bad >= 0) {
    throw new Error(`第 ${bad + 1} 条${label}是 ${JSON.stringify(raw[bad])}，不是对象：每项是一个完整的${label}对象，如 ${example}。`
      + '直接提交全部内容，不要用占位值试探格式');
  }
}

export const CLAUSE_EXAMPLE = '{"id":"16008001a","firstWordId":"o160080010011","lastWordId":"o160080010072","type":"wayyiqtol"}';
const TRANSLATION_EXAMPLE = '{"clauseId":"16008001a","text":"……","renderings":[{"tokens":"o160080010012","zh":"……"}]}';

/** 模型提交的子句：必填结构字段，其余可省（取空值）。 */
export const SubmittedClauseSchema = z.object({
  id: clauseIdString,
  firstWordId: z.string(),
  lastWordId: z.string(),
  /** 旧约基础句型全称（wayyiqtol / qatal …），写盘时换算成展示码；新约不填。 */
  type: z.string().default(''),
  parentId: nullableClauseId.default(null),
  modifies: nullableString.default(null),
  subjectRange: nullableString.default(null),
  verbRange: nullableString.default(null),
  verbPerson: nullableString.default(null),
  verbStem: nullableString.default(null),
  br: nullableString.default(null),
  alone: z.boolean().default(false),
  status: z.enum(['accepted', 'ambiguous', 'needs-review']).default('accepted'),
  alternatives: z.array(ClauseAlternativeSchema).default([]),
  seedDiff: nullableString.default(null),
  sources: z.array(z.string()).default(['ai']),
  note: z.string().default(''),
  logic: ClauseLogicSchema.nullable().default(null),
  mainline: z.boolean().nullable().default(null),
}).loose();

/** 子句 id 按节、再按字母序比较。 */
function compareClauseIds(a: string, b: string): number {
  const x = parseClauseId(a);
  const y = parseClauseId(b);
  return x.bcv - y.bcv || subOrdinal(x.sub) - subOrdinal(y.sub);
}

/** ancestor 是否在 clause 的 parentId 链上（clause 自己不算）。 */
function hasAncestor(clause: ClauseEntity, ancestor: string, all: Map<string, ClauseEntity>): boolean {
  const seen = new Set<string>();
  for (let parent = clause.parentId; parent && !seen.has(parent); parent = all.get(parent)?.parentId ?? null) {
    if (parent === ancestor) {
      return true;
    }
    seen.add(parent);
  }
  return false;
}

/**
 * 交叉挂接（非投射）：本句与父句之间（按原文顺序）夹着的子句都应在父句之下；
 * 有一句不在（挂在别处或是顶层），连线就会交叉。返回第一个被越过的子句。
 */
function skippedOver(clause: ClauseEntity, all: Map<string, ClauseEntity>): ClauseEntity | undefined {
  const parent = clause.parentId;
  if (!parent || !all.has(parent)) {
    return undefined;
  }
  const [from, to] = compareClauseIds(parent, clause.id) < 0 ? [parent, clause.id] : [clause.id, parent];
  return [...all.values()].filter((item) => compareClauseIds(item.id, from) > 0 && compareClauseIds(item.id, to) < 0)
    .sort((a, b) => compareClauseIds(a.id, b.id))
    .find((item) => !hasAncestor(item, parent, all));
}

function formsCycle(clause: ClauseEntity, all: Map<string, ClauseEntity>): boolean {
  const seen = new Set<string>();
  let current: ClauseEntity | undefined = clause;
  while (current?.parentId) {
    if (seen.has(current.id)) {
      return true;
    }
    seen.add(current.id);
    if (current.parentId === clause.id) {
      return true;
    }
    current = all.get(current.parentId);
  }
  return false;
}

export type SeedOverride = { clauseId: string; seedDiff: string; overridden: string[] };

export type AnalysisCheck = { accepted: ClauseEntity[]; errors: VerseError[]; overrides: SeedOverride[]; readingWarnings: string[] };

/** 关联读法组 → 涉及的子句 id（按 alternatives 的 reading 归并）。 */
export function readingGroups(items: Array<{ id: string; alternatives: Array<{ reading?: string }> }>): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  for (const item of items) {
    for (const label of new Set(item.alternatives.map((alt) => alt.reading).filter((label): label is string => Boolean(label)))) {
      groups.set(label, [...(groups.get(label) ?? []), item.id]);
    }
  }
  return groups;
}

/** 只落在一个子句上的读法组：多半是漏标了另一半，或者本不需要分组。 */
function loneReadingWarnings(groups: Map<string, string[]>, scope: string): string[] {
  return [...groups].filter(([, ids]) => ids.length === 1).map(([label, [id]]) =>
    `关联读法 ${label} 在${scope}只出现在 ${id}：关联读法要标在两个以上子句上；另一半漏标就补上，不需要关联就去掉 reading`);
}

function inSpan(id: string, first: string, last: string): boolean {
  return id >= first && id <= last;
}

/** 区间字段的首末词都要是本句自身的词（中间可以跨过嵌入的子句，如主语名词短语里嵌着关系从句）。 */
function checkRangeField(value: string | null, label: string, owns: (id: string) => boolean, messages: string[], multi = false): void {
  if (value === null) {
    return;
  }
  try {
    const segments = multi ? parseTokenRanges(value) : [parseTokenRange(value)];
    if (segments.some(([start, end]) => !owns(start) || !owns(end) || start > end)) {
      messages.push(`${label} ${value} 不在本子句范围内`);
    }
    if (segments.some(([, end], index) => index > 0 && segments[index - 1][1] >= segments[index][0])) {
      messages.push(`${label} ${value} 的几段有重叠`);
    }
  } catch (error) {
    messages.push(`${label}: ${(error as Error).message}`);
  }
}

/**
 * 子句切分校验：
 * - 子句 id 的 bcv 必须在提交范围内，sub 按 a,b,c… 连续（按首词先后）
 * - 每节的子句首尾相接、恰好覆盖该节全部主干词（不重叠、不遗漏）；子句可以嵌在另一子句中间（范围严格落在其内），不能交叉
 * - 嵌入子句的 parentId 链要经过包含它的子句
 * - parentId 指向本章子句且不成环；modifies（词或一段）是父句自身的词
 * - 挂接不交叉：本句与父句之间夹着的子句都要在父句之下（写了 seedDiff 的放行并标 needs-review）
 * - subjectRange / verbRange / br 落在本句自身的词上；ambiguous 必须给 alternatives
 */
/** 校验提示里教模型怎么写 seedDiff 的后半句；记进 reviewReasons 给人看时去掉。 */
const OVERRIDE_HINT = /；(只是逻辑上针对较远的子句时|若确实不同意 Macula).*$/;

/** 被推翻的检查写给人看：去掉教模型写 seedDiff 的半句，词 id 换成原文，子句 id 换成「章:节字母」。 */
export function reviewReasonText(issue: string): string {
  return issue.replace(OVERRIDE_HINT, '')
    .replace(/[no]\d{11,12}(?:-[no]\d{11,12})?（([^）]+)）/g, '$1')
    .replace(/，其中 [no\d,]+ 落在本句之外/g, '，有词落在本句之外')
    .replace(/\b(\d{7,8})([a-z]+)\b/g, (_, bcv: string, sub: string) => `${chapterFromBcv(Number(bcv))}:${Number(bcv) % 1000}${sub}`);
}

/**
 * seedDiff 推翻了 Macula 检查的子句降为 needs-review，并把被推翻的检查记进 reviewReasons（结构图、pnpm clause-review 显示）。
 * 人工改过的子句本身就是复核结论，不再降级。
 */
export function flagForReview(clause: ClauseEntity, issues: string[]): void {
  if (clause.status === 'accepted' && !clause.sources.includes('human')) {
    clause.status = 'needs-review';
  }
  if (clause.status === 'needs-review') {
    clause.reviewReasons = [...new Set([...(clause.reviewReasons ?? []), ...issues.map(reviewReasonText)])];
  }
}

/**
 * 主语检查：以 Macula 种子为证据（谓词落在本句内、且标出了主语的种子）。
 * - 主语有词落在本句之外 → 切分可能把主语切走了
 * - 本句没填 subjectRange → 漏标主语
 * - subjectRange 与 Macula 主语完全不重叠 → 主语可能标错（如把表语当主语）
 * 不同意 Macula 时可在 seedDiff 写明理由放行，但该句会被标为 needs-review 交人工复核（理由好坏机器判断不了）。
 */
function checkSubject(
  clause: ClauseEntity,
  seeds: SeedClause[],
  surfaceOf: (id: string) => string,
  owns: (id: string) => boolean,
  movedOut: (id: string) => boolean = () => false,
): string[] {
  // 谓词要是本句自身的词；主语可以跨过嵌在中间的子句（主语里嵌着关系从句），只看是否在本句范围内
  const inClause = (id: string) => inSpan(id, clause.firstWordId, clause.lastWordId);
  const messages: string[] = [];
  for (const seed of seeds) {
    if (!seed.predicateToken || !owns(seed.predicateToken) || seed.subjectTokens.length === 0) {
      continue;
    }
    // 按切分规则归入下一子句的 אֲשֶׁר / 冠词不算切走；主语只剩这些词（无先行词关系从句作主语）时整条不查
    const subjectTokens = seed.subjectTokens.filter((id) => inClause(id) || !movedOut(id));
    if (subjectTokens.length === 0) {
      continue;
    }
    const subject = `${seed.subjectTokens[0]}-${seed.subjectTokens[seed.subjectTokens.length - 1]}（${seed.subjectTokens.map(surfaceOf).join(' ')}）`;
    const hint = '；若确实不同意 Macula，在 seedDiff 写明句法理由（该句会标为 needs-review 交人工复核）';
    const outside = subjectTokens.filter((id) => !inClause(id));
    if (outside.length > 0) {
      messages.push(`Macula 以 ${surfaceOf(seed.predicateToken)} 为谓词的主语是 ${subject}，其中 ${outside.join(',')} 落在本句之外，切分可能把主语切走了${hint}`);
    } else if (!clause.subjectRange) {
      messages.push(`Macula 标出主语 ${subject}，本句没有填 subjectRange${hint}`);
    } else {
      const [start, end] = parseTokenRange(clause.subjectRange);
      if (!seed.subjectTokens.some((id) => id >= start && id <= end)) {
        messages.push(`subjectRange ${clause.subjectRange} 与 Macula 主语 ${subject} 不重叠，可能把表语或宾语当成了主语${hint}`);
      }
    }
  }
  return messages;
}

/** 带不定式作主语的无人称动词（按 Strong，原形的重音写法不一）：δοκέω（ἔδοξέν μοι 我认为好、决定）、δεῖ、ἔξεστιν、συμφέρει、πρέπει。 */
const IMPERSONAL = new Set(['G1380', 'G1163', 'G1832', 'G4851', 'G4241']);

/**
 * 不定式作主语：Macula 把不定式句标为上一层谓词的主语（role s），或上一层谓词是带不定式的无人称动词（种子的 role 有时没标，徒 15:22）。
 * 这种不定式是谓词的论元，与谓词同句；中间夹着的分词句嵌在里面单列（⟨⟩）。分开切会让译文断在谓词与主语之间：
 * 徒 15:25 曾译“我们便认为好，｜既一致起来，｜拣选人，｜派到你们那里去”。只查新约（旧约没有这种结构）。
 */
function checkInfinitiveSubjects(
  clauses: ClauseEntity[],
  seeds: SeedClause[],
  morphOf: Map<string, string>,
  strongOf: Map<string, string>,
  surfaceOf: (id: string) => string,
): Array<{ clause: ClauseEntity; issue: string }> {
  const seedById = new Map(seeds.map((seed) => [seed.seedId, seed]));
  const issues: Array<{ clause: ClauseEntity; issue: string }> = [];
  for (const seed of seeds) {
    const infinitive = seed.predicateToken;
    const head = seed.parentSeedId ? seedById.get(seed.parentSeedId)?.predicateToken : undefined;
    if (!infinitive || !head || !/^V-\w*N$/.test(morphOf.get(infinitive) ?? '') || !morphOf.has(head)) continue;
    if (seed.role !== 's' && !IMPERSONAL.has((strongOf.get(head) ?? '').replace(/^(G\d+).*$/, '$1'))) continue;
    const own = clauseOfWord(infinitive, clauses);
    const headClause = clauseOfWord(head, clauses);
    if (!own || !headClause || own.id === headClause.id) continue;
    issues.push({
      clause: own,
      issue: `${surfaceOf(infinitive)}（${infinitive}）是 ${surfaceOf(head)}（${head}）的主语（不定式作主语），要与它同在 ${headClause.id}：`
        + `把这一句并进 ${headClause.id}，夹在中间的分词句嵌在里面单列（parentId 指 ${headClause.id}）；若确实不同意 Macula，在 seedDiff 写明句法理由（该句会标为 needs-review 交人工复核）`,
    });
  }
  return issues;
}

export function checkClauseAnalysis(
  rawClauses: unknown[],
  versesInRange: Map<number, Token[]>,
  existingOutsideRange: ClauseEntity[],
  seeds: SeedClause[] = [],
): AnalysisCheck {
  const surfaces = new Map([...versesInRange.values()].flat().map((token) => [token.id, token.surface]));
  const morphOf = new Map([...versesInRange.values()].flat().map((token) => [token.id, token.morph]));
  const overrides: SeedOverride[] = [];
  const surfaceOf = (id: string) => surfaces.get(id) ?? id;
  const byVerse = new Map<number, ClauseEntity[]>();
  const errors = new Map<number, VerseError>();
  const fail = (bcv: number, clauseId: string | null, message: string) => {
    const error = errors.get(bcv) ?? { bcv, clauseIds: [], messages: [] };
    if (clauseId && !error.clauseIds.includes(clauseId)) {
      error.clauseIds.push(clauseId);
    }
    error.messages.push(message);
    errors.set(bcv, error);
  };

  requireObjects(rawClauses, '子句', CLAUSE_EXAMPLE);
  rawClauses.forEach((raw, index) => {
    const parsed = SubmittedClauseSchema.safeParse(raw);
    if (!parsed.success) {
      throw formatError('子句', index, parsed.error);
    }
    const clause = parsed.data;
    let bcv: number;
    try {
      bcv = parseClauseId(clause.id).bcv;
    } catch (error) {
      throw new Error(`第 ${index + 1} 条: ${(error as Error).message}`);
    }
    if (!versesInRange.has(bcv)) {
      throw new Error(`子句 ${clause.id} 不在本次提交范围内（或该节无经文）`);
    }
    const entity: ClauseEntity = {
      id: clause.id,
      type: clause.type,
      parentId: clause.parentId,
      modifies: clause.modifies,
      firstWordId: clause.firstWordId,
      lastWordId: clause.lastWordId,
      verbRange: clause.verbRange,
      verbPerson: clause.verbPerson,
      verbStem: clause.verbStem,
      subjectRange: clause.subjectRange,
      br: clause.br,
      alone: clause.alone,
      status: clause.status,
      alternatives: clause.alternatives,
      seedDiff: clause.seedDiff,
      sources: clause.sources,
      note: clause.note,
      version: 0,
      ...(clause.logic ? { logic: clause.logic } : {}),
      ...(clause.mainline !== null ? { mainline: clause.mainline } : {}),
    };
    byVerse.set(bcv, [...(byVerse.get(bcv) ?? []), entity]);
  });

  for (const [bcv, tokens] of versesInRange) {
    const clauses = (byVerse.get(bcv) ?? []).sort((a, b) => subOrdinal(parseClauseId(a.id).sub) - subOrdinal(parseClauseId(b.id).sub));
    byVerse.set(bcv, clauses);
    if (clauses.length === 0) {
      fail(bcv, null, '该节没有提交任何子句');
      continue;
    }
    clauses.forEach((clause, index) => {
      const expectedSub = letterOf(index);
      if (parseClauseId(clause.id).sub !== expectedSub) {
        fail(bcv, clause.id, `子句字母应按 a、b、c… 连续，第 ${index + 1} 句应为 ${bcv}${expectedSub}`);
      }
    });
    const ids = tokens.map((token) => token.id);
    let cursor = 0;
    // 嵌套中的子句（外层在前）；新子句起点落在栈顶范围内就是嵌在它中间
    const open: Array<{ clause: ClauseEntity; start: number; end: number }> = [];
    let previousStart = -1;
    for (const clause of clauses) {
      if (!isTokenId(clause.firstWordId) || !isTokenId(clause.lastWordId)) {
        fail(bcv, clause.id, `firstWordId/lastWordId 不是合法词 id`);
        continue;
      }
      const start = ids.indexOf(clause.firstWordId);
      const end = ids.indexOf(clause.lastWordId);
      if (start < 0 || end < 0) {
        fail(bcv, clause.id, `首末词不是本节主干词（${clause.firstWordId}-${clause.lastWordId}）`);
        continue;
      }
      if (end < start) {
        fail(bcv, clause.id, '首词在末词之后');
        continue;
      }
      while (open.length > 0 && open.at(-1)!.end < start) {
        open.pop();
      }
      const outer = open.at(-1);
      if (start <= previousStart) {
        fail(bcv, clause.id, `与前一子句重叠（从 ${clause.firstWordId} 起）；子句字母按首词先后排`);
      } else if (outer) {
        if (end >= outer.end) {
          fail(bcv, clause.id, `与 ${outer.clause.id} 重叠交叉：嵌在句中的子句要整个落在它中间（首末词都不贴边），否则与它首尾相接`);
        }
      } else if (start !== cursor) {
        fail(bcv, clause.id, start > cursor
          ? `与前一子句之间漏了词 ${ids.slice(cursor, start).join(',')}`
          : `与前一子句重叠（从 ${clause.firstWordId} 起）`);
      }
      previousStart = start;
      open.push({ clause, start, end });
      cursor = Math.max(cursor, end + 1);
      const owns = (id: string) => clauseOfWord(id, clauses)?.id === clause.id;
      const messages: string[] = [];
      checkRangeField(clause.subjectRange, 'subjectRange', owns, messages);
      checkRangeField(clause.verbRange, 'verbRange', owns, messages, true);
      // 多段谓语（两个 wayyiqtol 共用后置主语合成一句，创 30:7）：每段都从动词起
      if (clause.verbRange?.includes(',')) {
        for (const [first] of parseTokenRanges(clause.verbRange)) {
          const head = tokens.find((token) => token.id === first);
          if (head && !/^([HA]V|V-)/.test(head.morph)) {
            messages.push(`verbRange 分段时每段都要从动词起：${head.surface}（${head.id}）不是动词`);
          }
        }
      }
      for (const brId of clause.br ? clause.br.split(',') : []) {
        if (!owns(brId.trim())) {
          messages.push(`br 中的 ${brId} 不在本子句内`);
        }
      }
      if (clause.status === 'ambiguous' && clause.alternatives.length === 0) {
        messages.push('status=ambiguous 时必须给出 alternatives');
      }
      // 主语不能包含本句谓词（结构规则，不能用 seedDiff 豁免）
      if (clause.subjectRange && clause.verbRange) {
        const [subjectStart, subjectEnd] = parseTokenRange(clause.subjectRange);
        if (parseTokenRanges(clause.verbRange).some(([verbStart, verbEnd]) => subjectStart <= verbEnd && verbStart <= subjectEnd)) {
          messages.push(`subjectRange ${clause.subjectRange} 包含了谓词 ${clause.verbRange}；主语只标主语名词短语本身`);
        }
      }
      // 并列表语的后一项不能当谓语（创 30:33c אֵינֶנּוּ נָקֹד וְטָלוּא 曾把 טָלוּא 标成谓语，结构图的表语就断在 וְ 上）
      if (clause.verbRange) {
        const verbAt = ids.indexOf(parseTokenRanges(clause.verbRange)[0][0]);
        const [before, conj, verb] = [tokens[verbAt - 2], tokens[verbAt - 1], tokens[verbAt]];
        if (verb && conj && before && verbAt - 1 > start && /^H[Cc]$/.test(conj.morph) && /^HV\w[rs]/.test(verb.morph) && /^H(A|V\w[rs])/.test(before.morph)) {
          messages.push(`verbRange ${verb.surface}（${verb.id}）与前面的 ${before.surface} 用 וְ 并列，是并列表语的后一项，不是谓语：`
            + '名词句（如 אֵין 带表语）type 用 nominal、不填 verbRange；表语由分词充当时 verbRange 指到并列的第一项');
        }
      }
      // לֵאמֹר 一律单独成句（创世记 47 处里有 12 处曾并进说话动词或引语，如 41:16a וַיַּעַן יוֹסֵף אֶת־פַּרְעֹה לֵאמֹר）
      const own = tokens.slice(start, end + 1).filter((token) => owns(token.id));
      const lemor = own.findIndex((token, index) => /^H0559/.test(token.strong) && token.morph === 'HVqcc' && own[index - 1]?.strong === 'H9005');
      // 后面只跟介词带代词后缀（לֵאמֹר לוֹ、לֵאמֹר אֵלָיו“对他说”）的，算在 לֵאמֹר 这一句里
      const tail = lemor > 0 ? own.slice(lemor + 1) : [];
      if (lemor > 0 && (lemor > 1 || !(tail.length === 0 || (tail.length === 2 && /^HR/.test(tail[0].morph) && /^HS/.test(tail[1].morph))))) {
        messages.push(`לֵאמֹר（${own[lemor].id}）要单独成句：type 用 infinitive_construct，parentId 指说话动词所在的子句，modifies 指说话动词；`
          + '不并入前面的说话动词，也不并入后面的引语（引语另起子句，挂在 לֵאמֹר 下）');
      }
      if (messages.length === 0) {
        // אֲשֶׁר（HTr）、冠词（HTd）是挂在本句下的子句的首词：按规则归那个从句，不算把主语切走
        const movedOut = (id: string) => {
          if (!/^HT[rd]$/.test(morphOf.get(id) ?? '')) {
            return false;
          }
          const owner = clauseOfWord(id, clauses);
          return owner !== undefined && owner.id !== clause.id && owner.firstWordId === id && owner.parentId === clause.id;
        };
        const subjectIssues = checkSubject(clause, seeds, surfaceOf, owns, movedOut);
        if (subjectIssues.length > 0 && clause.seedDiff) {
          overrides.push({ clauseId: clause.id, seedDiff: clause.seedDiff, overridden: subjectIssues });
          flagForReview(clause, subjectIssues);
        } else {
          messages.push(...subjectIssues);
        }
      }
      // 基础句型 → 展示码（WayX / XAor …），并从谓词词法回填动词信息
      const testament = bcv < 40_000_000 ? 'OT' : 'NT';
      const typeIssues = validateBasicType(testament, clause);
      messages.push(...typeIssues);
      if (typeIssues.length === 0 && messages.length === 0) {
        if (clause.verbRange) {
          const verb = tokens.find((token) => token.id === parseTokenRanges(clause.verbRange!)[0][0]);
          const info = verbInfoFromMorph(verb?.morph ?? '');
          clause.verbPerson ??= info.person;
          clause.verbStem ??= info.stem;
        }
        clause.type = displayClauseType(testament, clause);
      }
      messages.forEach((message) => fail(bcv, clause.id, message));
    }
    if (cursor < ids.length) {
      fail(bcv, clauses[clauses.length - 1].id, `节末漏了词 ${ids.slice(cursor).join(',')}`);
    }
  }

  // parentId / modifies 依赖其他节，最后统一查；某节失败会连带引用它的节失败
  const all = new Map<string, ClauseEntity>();
  for (const clause of existingOutsideRange) {
    all.set(clause.id, clause);
  }
  for (const clauses of byVerse.values()) {
    for (const clause of clauses) {
      all.set(clause.id, clause);
    }
  }
  const ownsWord = (clause: ClauseEntity, wordId: string) => {
    const bcv = parseClauseId(clause.id).bcv;
    return clauseOfWord(wordId, [...all.values()].filter((item) => parseClauseId(item.id).bcv === bcv))?.id === clause.id;
  };
  // modifies 可以是一段（并列的先行词）：首末词都要是父句自身的词
  const ownsRange = (clause: ClauseEntity, range: string) => {
    try {
      const [start, end] = parseTokenRange(range);
      return start <= end && ownsWord(clause, start) && ownsWord(clause, end);
    } catch {
      return false;
    }
  };
  // 嵌在句中的子句：parentId 链要经过包含它的子句（夹在句中却挂到别处，说明切分或挂接有误）
  for (const [bcv, clauses] of byVerse) {
    for (const clause of clauses) {
      const container = containerOf(clause, clauses);
      if (!container) {
        continue;
      }
      const seen = new Set<string>();
      let parent = clause.parentId;
      while (parent && parent !== container.id && !seen.has(parent)) {
        seen.add(parent);
        parent = all.get(parent)?.parentId ?? null;
      }
      if (parent !== container.id) {
        fail(bcv, clause.id, `本句嵌在 ${container.id} 中间，parentId 应为 ${container.id}（或嵌在其中的子句）`);
      }
    }
  }
  // mainline 只用于顶层子句，并在 note 写理由
  for (const [bcv, clauses] of byVerse) {
    for (const clause of clauses) {
      if (clause.mainline === undefined) {
        continue;
      }
      if (clause.parentId !== null) {
        fail(bcv, clause.id, 'mainline 只用于顶层子句（parentId 为 null）');
      } else if (!clause.note.trim()) {
        fail(bcv, clause.id, 'mainline 覆盖了按动词形式的默认判断，需在 note 写理由');
      }
    }
  }

  // logic.target 要在本章找得到，范围首尾有序，不能指向自己
  for (const [bcv, clauses] of byVerse) {
    for (const clause of clauses) {
      if (!clause.logic) {
        continue;
      }
      const [first, last = first] = clause.logic.target.split('-');
      const missing = [first, last].filter((id) => !all.has(id));
      if (missing.length > 0) {
        fail(bcv, clause.id, `logic.target ${missing.join('、')} 在本章找不到`);
      } else if (compareClauseIds(first, last) > 0) {
        fail(bcv, clause.id, `logic.target ${clause.logic.target} 首尾颠倒`);
      } else if (compareClauseIds(first, clause.id) <= 0 && compareClauseIds(clause.id, last) <= 0) {
        fail(bcv, clause.id, 'logic.target 不能包含本句');
      }
    }
  }

  // 不定式作主语（ἔδοξεν ἡμῖν … πέμψαι、δεῖ … παθεῖν）要与谓词同句，见 checkInfinitiveSubjects
  const strongOf = new Map([...versesInRange.values()].flat().map((token) => [token.id, token.strong]));
  for (const [bcv, clauses] of byVerse) {
    if (errors.has(bcv)) continue;
    for (const { clause, issue } of checkInfinitiveSubjects(clauses, seeds, morphOf, strongOf, surfaceOf)) {
      if (!clause.seedDiff) {
        fail(bcv, clause.id, issue);
      } else {
        overrides.push({ clauseId: clause.id, seedDiff: clause.seedDiff, overridden: [issue] });
        flagForReview(clause, [issue]);
      }
    }
  }

  let changed = true;
  while (changed) {
    changed = false;
    for (const [bcv, clauses] of byVerse) {
      if (errors.has(bcv)) {
        continue;
      }
      for (const clause of clauses) {
        if (clause.parentId === null) {
          if (clause.modifies !== null) {
            fail(bcv, clause.id, '没有 parentId 时 modifies 应为 null');
            changed = true;
          }
          continue;
        }
        const parent = all.get(clause.parentId);
        const parentBcv = /^\d{7,}[a-z]+$/.test(clause.parentId) ? parseClauseId(clause.parentId).bcv : NaN;
        if (!parent) {
          fail(bcv, clause.id, `parentId ${clause.parentId} 在本章找不到`);
        } else if (errors.has(parentBcv) && byVerse.has(parentBcv)) {
          fail(bcv, clause.id, `parentId ${clause.parentId} 所在节 ${chapterFromBcv(parentBcv)}:${parentBcv % 1000} 未通过校验（先看该节的错误），需一起重提`);
        } else if (clause.modifies !== null && !ownsRange(parent, clause.modifies)) {
          fail(bcv, clause.id, `modifies ${clause.modifies} 不在父句 ${parent.id} 范围内（或落在嵌在父句中间的子句里）`);
        } else if (formsCycle(clause, all)) {
          fail(bcv, clause.id, 'parentId 成环');
        } else {
          const skipped = skippedOver(clause, all);
          const issue = skipped && `parentId ${clause.parentId} 越过了 ${skipped.id}（它挂在 ${skipped.parentId ?? '顶层'}，不在 ${clause.parentId} 之下），`
            + `连线会交叉：句法上通常应挂 ${skipped.id}，或与它同挂 ${skipped.parentId ?? '顶层（parentId 为 null）'}；`
            + '只是逻辑上针对较远的子句时，写在 logic 里；若确属提前或后置成分，在 seedDiff 写明句法理由（该句会标为 needs-review 交人工复核）';
          if (!issue) {
            continue;
          }
          if (!clause.seedDiff) {
            fail(bcv, clause.id, issue);
          } else {
            if (!overrides.some((item) => item.clauseId === clause.id && item.overridden.includes(issue))) {
              overrides.push({ clauseId: clause.id, seedDiff: clause.seedDiff, overridden: [issue] });
            }
            flagForReview(clause, [issue]);
            continue;
          }
        }
        changed = true;
      }
    }
  }

  const accepted = [...byVerse].filter(([bcv]) => !errors.has(bcv)).flatMap(([, clauses]) => clauses);
  return {
    accepted,
    errors: [...errors.values()].sort((a, b) => a.bcv - b.bcv),
    overrides: overrides.filter((item) => !errors.has(parseClauseId(item.clauseId).bcv)),
    readingWarnings: loneReadingWarnings(readingGroups([...all.values()]), '本章'),
  };
}

/**
 * 合并子句的分行符要是真换行。有的模型（Gemini 系）在 JSON 里多转义一层，送来字面的「\\n」两个字符，
 * 存下来译文里就露出「\n」；中文译文不会有反斜杠，一律还原成换行。
 */
export function unescapeNewlines(value: string): string {
  return value.replace(/(?:\\r)?\\n|\\r/g, '\n');
}

const translationText = z.string().transform(unescapeNewlines);

export const SubmittedTranslationSchema = z.object({
  clauseId: clauseIdString,
  span: z.coerce.number().int().nonnegative().default(1),
  /** span>1 时的合并理由，见 FORMAT_HINTS.merge。 */
  merge: z.enum(['reorder', 'constituent']).optional(),
  text: translationText.default(''),
  renderings: z.array(RenderingSchema).default([]),
  /** 争议处的其他译法。 */
  alternatives: z.array(TranslationAlternativeSchema.extend({ text: translationText.pipe(z.string().min(1)) })).default([]),
  /** 主译的取舍理由；存进 formatted 的 note。 */
  note: z.string().default(''),
  /** 整句的翻译记录（合并理由等）；存进 formatted 的 log。 */
  log: z.string().default(''),
  /** 整句的短注，在译文里用括号显示；存进 formatted 的 brief。 */
  brief: z.string().default(''),
  /** 补词（text 里的 [ ]）的说明与翻译记录，存进对应补词段的 note、log。 */
  supplied: z.array(z.object({
    text: z.string().min(1),
    note: z.string().default(''),
    log: z.string().default(''),
    at: z.coerce.number().int().nonnegative().optional(),
  })).default([]),
  paraTitle: nullableString.default(null),
  sources: z.array(z.string()).default(['ai']),
}).loose();

/**
 * 合并后的各行是否与所覆盖的子句一一对应、顺序同原文：第 k 行里的译词全来自第 k 个子句。
 * 行数与子句数不等、或有子句的译词没定位到时无从判断，返回 false。
 */
function sameOrder(plain: string, renderings: Array<{ tokens: string; zh: string }>, positions: Array<number | null>, covered: ClauseEntity[], words: Token[]): boolean {
  const lines = plain.split('\n');
  if (lines.length !== covered.length) {
    return false;
  }
  const starts = lines.map((_, k) => lines.slice(0, k).reduce((sum, line) => sum + line.length + 1, 0));
  const lineOf = (at: number) => starts.filter((start) => start <= at).length - 1;
  const seen = new Set<number>();
  for (const [index, rendering] of renderings.entries()) {
    const at = positions[index];
    const first = tokensOfRendering(rendering, words)[0];
    if (at === null || at === undefined || !first || rendering.zh === NOT_TRANSLATED) {
      continue;
    }
    const owner = clauseOfWord(first.id, covered);
    const k = owner ? covered.indexOf(owner) : -1;
    if (k < 0 || lineOf(at) !== k) {
      return false;
    }
    seen.add(k);
  }
  return seen.size === covered.length;
}

/** rendering.zh 取此值表示该原文词有意不译（须带 note）。 */
export const NOT_TRANSLATED = '∅';

/** 段落标题：模型给纯文本，存成 TranslationSegment[] 的 JSON 字符串。 */
function toParaTitle(value: string | null): string | null {
  if (value === null) {
    return null;
  }
  return value.trim().startsWith('[') ? value : JSON.stringify([{ text: value.trim() }]);
}

/** 段首前一句要收住：以句末标点（可带后引号、括号）结尾。 */
const SENTENCE_END = /[。！？：…—][”’」』）〛\]]*$/;

/**
 * 段首规则。rows 已按节、子句排好；paraTitle 此时是 toParaTitle 的结果（null、"[]" 或标题分段）。
 * 有分段数据时先按数据改写 paraTitle：段首给不给标题由模型按译文的场景定，没给存 "[]"；非段首不能给。
 */
function checkParagraphs(rowsByVerse: Map<number, ClauseText[]>, paragraphs: Map<string, ParagraphStart> | undefined, fail: (bcv: number, clauseId: string, message: string) => void): void {
  let previous: ClauseText | undefined;
  for (const [bcv, rows] of [...rowsByVerse].sort(([a], [b]) => a - b)) {
    // 前一子句要在紧挨着的上一节（跨章时是本章第 1 节）才查；上一节不在这次提交里就不查
    if (previous && previous.bcv !== bcv - 1 && !(bcv % 1000 === 1 && chapterFromBcv(previous.bcv) === chapterFromBcv(bcv) - 1)) {
      previous = undefined;
    }
    for (const row of rows) {
      const clauseId = `${row.bcv}${row.sub}`;
      const title = paraTitleText(row.paraTitle);
      if (paragraphs) {
        const start = paragraphs.has(clauseId);
        if (!start && title !== undefined) {
          fail(bcv, clauseId, '这里不是段首（段首见 briefing 子句的 paragraph），不要给 paraTitle');
        }
        row.paraTitle = !start ? null : title ? JSON.stringify([{ text: title }]) : '[]';
      }
      if (row.paraTitle !== null) {
        if (row.translationSpan === 0) {
          fail(bcv, clauseId, '段首不能并进前一子句（span=0）：前一子句的合并范围不要跨过段首');
        } else if (previous && previous.translationSpan > 0 && !SENTENCE_END.test(segmentsText(previous.formatted).trim())) {
          fail(bcv, clauseId, `新段从这里开始，前一子句 ${previous.bcv}${previous.sub} 的译文要收住句子（以句号、问号、叹号等结尾）`);
        }
      }
      if (row.translationSpan > 0) {
        previous = row;
      }
    }
  }
}

export type TranslationCheck = { accepted: ClauseText[]; errors: VerseError[]; readingWarnings: string[] };

/** saved：编辑器改旧译文、审校复查已存的译文，不查合并理由（存盘时没有记）。 */
/** disputes：是否检查争议（ambiguous、关联读法是否处理），默认检查；工作目录关闭争议时传 false。 */
/**
 * paragraphs：本书有分段数据时，按它定段首（见 core/paragraphs.ts）；不给时 paraTitle 由模型自拟，只查通用规则。
 */
export type TranslationCheckOptions = { saved?: boolean; disputes?: boolean; paragraphs?: Map<string, ParagraphStart> };

/**
 * 译文结构校验（用词统一检查另在 consistency.ts）：
 * - 每节子句齐全且按序；span：未合并 1，合并时首句 N、其后 N-1 句为 0；
 *   不跨节，唯一的例外是下一节开头没有谓词的子句（只是本节某个成分的修饰语，徒 15:18a γνωστὰ ἀπ᾽ αἰῶνος）可以并进本节末句的合并，
 *   两节要一起提交，有一节退回另一节也退回
 * - 模型提交的合并（span>1）须写 merge 理由；写 reorder 却各行与子句一一对应、顺序同原文的，拒绝（应拆开）
 * - span>0 的子句 text 非空；span=0 的 text 必须为空
 * - text 里的 [ ] 是补词，拆成 styleName=added 的段
 * - renderings 的词落在所覆盖子句内，zh 必须出现在去掉 [ ] 的译文里；存盘时补上 at（zh 在译文中的位置）
 * - 覆盖子句内每个实词都要有 rendering；∅（不译）须写 log 或 note
 * - 争议：子句分析为 ambiguous → 必须给 alternatives 并在 note 写主译理由；
 *   options.disputes=false 时不查这几项
 * - 段首（paraTitle 非 null）：不能是 span=0 的子句，前一子句的译文要收住句子；
 *   有分段数据时段首由数据定：段首可以给 paraTitle（模型自拟），没给存 "[]"，其他子句不能给
 */
export function checkTranslations(
  raw: unknown[],
  clausesByVerse: Map<number, ClauseEntity[]>,
  tokensByVerse: Map<number, Token[]>,
  disputes: Map<string, ClauseDisputes> = new Map(),
  options: TranslationCheckOptions = {},
): TranslationCheck {
  const errors = new Map<number, VerseError>();
  const fail = (bcv: number, clauseId: string, message: string) => {
    const error = errors.get(bcv) ?? { bcv, clauseIds: (clausesByVerse.get(bcv) ?? []).map((clause) => clause.id), messages: [] };
    error.messages.push(`${clauseId}: ${message}`);
    errors.set(bcv, error);
  };
  const submitted = new Map<number, Map<string, z.infer<typeof SubmittedTranslationSchema>>>();
  requireObjects(raw, '译文', TRANSLATION_EXAMPLE);
  const malformed = new Set<number>();
  raw.forEach((item, index) => {
    const parsed = SubmittedTranslationSchema.safeParse(item);
    if (!parsed.success) {
      // 认得出是哪一句的，只退这一节，别的节照常检查、写入
      const clauseId = String(canonicalClauseId((item as { clauseId?: unknown }).clauseId ?? ''));
      const at = /^\d{7,}[a-z]+$/.test(clauseId) ? parseClauseId(clauseId).bcv : NaN;
      if (clausesByVerse.has(at)) {
        fail(at, clauseId, `格式不对: ${formatMessage(parsed.error)}`);
        malformed.add(at);
        return;
      }
      throw formatError('译文', index, parsed.error);
    }
    const { bcv } = parseClauseId(parsed.data.clauseId);
    if (!clausesByVerse.has(bcv)) {
      throw new Error(`${parsed.data.clauseId} 所在节不在本次范围内，或该节还没有子句分析（先跑 analyze）`);
    }
    const verse = submitted.get(bcv) ?? new Map();
    if (verse.has(parsed.data.clauseId)) {
      throw new Error(`${parsed.data.clauseId} 重复提交`);
    }
    verse.set(parsed.data.clauseId, parsed.data);
    submitted.set(bcv, verse);
  });
  malformed.forEach((bcv) => submitted.delete(bcv));

  const checkDisputes = options.disputes ?? true;
  if (!checkDisputes) {
    disputes = new Map();
  }
  const analysisGroups = checkDisputes ? readingGroups([...clausesByVerse.values()].flat()) : new Map<string, string[]>();
  const rowsByVerse = new Map<number, ClauseText[]>();
  const verseOrder = [...clausesByVerse.keys()].sort((a, b) => a - b);
  // 跨节合并：上一节末句的合并延到本节开头几句（carry），links 记「后一节 → 前一节」
  let carry: { bcv: number; count: number } | null = null;
  const links = new Map<number, number>();
  for (const [bcv, verse] of [...submitted].sort(([a], [b]) => a - b)) {
    const clauses = clausesByVerse.get(bcv) ?? [];
    const incoming = carry?.bcv === bcv ? carry.count : 0;
    carry = null;
    let tokens = tokensByVerse.get(bcv) ?? [];
    const missing = clauses.filter((clause) => !verse.has(clause.id)).map((clause) => clause.id);
    if (missing.length > 0) {
      fail(bcv, missing.join(','), '整节的每个子句都要提交（被合并的子句也要给出 span=0 的一行）');
      continue;
    }
    const extra = [...verse.keys()].filter((id) => !clauses.some((clause) => clause.id === id));
    if (extra.length > 0) {
      fail(bcv, extra.join(','), '不是本节已分析的子句');
      continue;
    }
    const leading = clauses.findIndex((clause) => verse.get(clause.id)!.span !== 0);
    const leadingZero = leading === -1 ? clauses.length : leading;
    if (leadingZero !== incoming) {
      fail(bcv, clauses[0].id, incoming === 0
        ? 'span=0 却没有被前面的句子合并：跨节合并（上一节末句并进本节开头没有谓词的子句）时，上一节要一起提交'
        : `上一节末句的合并覆盖本节开头 ${incoming} 句，这几句要写 span=0，其后的句子不再是 0`);
    }
    const rows: ClauseText[] = [];
    for (let index = 0; index < clauses.length; index += 1) {
      const clause = clauses[index];
      const item = verse.get(clause.id)!;
      const sub = parseClauseId(clause.id).sub;
      if (item.span === 0) {
        if (item.text.trim() !== '' || item.renderings.length > 0 || item.alternatives.length > 0) {
          fail(bcv, clause.id, 'span=0（已并入前句）时 text、renderings、alternatives 必须为空（写在首句上）');
        }
        rows.push({ bcv, sub, translationSpan: 0, formatted: '[]', paraTitle: toParaTitle(item.paraTitle), renderings: [], alternatives: [], sources: item.sources, version: 0 });
        continue;
      }
      const covered = clauses.slice(index, index + item.span);
      if (covered.length < item.span) {
        // 跨节：只能并进紧接的下一节开头、没有谓词的子句，下一节要在这次提交里
        const overflow = item.span - covered.length;
        const next = verseOrder[verseOrder.indexOf(bcv) + 1];
        const nextClauses = next === undefined ? [] : (clausesByVerse.get(next) ?? []).slice(0, overflow);
        if (next === undefined || chapterFromBcv(next) !== chapterFromBcv(bcv) || nextClauses.length < overflow
          || nextClauses.some((follower) => follower.verbRange !== null)) {
          fail(bcv, clause.id, `span=${item.span} 超出本节子句数；跨节合并只限下一节开头没有谓词的子句（如徒 15:18a γνωστὰ ἀπ᾽ αἰῶνος 修饰 17d 的 ποιῶν）`);
          continue;
        }
        if (!submitted.has(next)) {
          fail(bcv, clause.id, `span=${item.span} 并进了下一节的 ${nextClauses.map((c) => c.id).join(',')}：两节要一起提交`);
          continue;
        }
        covered.push(...nextClauses);
        tokens = [...tokens, ...(tokensByVerse.get(next) ?? [])];
        carry = { bcv: next, count: overflow };
        links.set(next, bcv);
      }
      const spanOf = (follower: ClauseEntity) => submitted.get(parseClauseId(follower.id).bcv)?.get(follower.id)?.span ?? 1;
      const followers = covered.slice(1).filter((follower) => spanOf(follower) !== 0);
      if (followers.length > 0) {
        fail(bcv, clause.id, `span=${item.span} 覆盖的 ${followers.map((f) => f.id).join(',')} 必须为 span=0`);
      }
      if (index > 0) {
        const coveredByPrevious = clauses.slice(0, index).some((previous, prevIndex) => {
          const prevSpan = verse.get(previous.id)?.span ?? 1;
          return prevSpan > 0 && prevIndex + prevSpan > index;
        });
        if (coveredByPrevious) {
          fail(bcv, clause.id, '已被前面的合并覆盖，span 应为 0');
        }
      }
      if (item.text.trim() === '') {
        fail(bcv, clause.id, 'text 为空');
      }
      const note = item.note.trim();
      const log = item.log.trim();
      const text = item.text.trim();
      let segments: ReturnType<typeof markupToSegments>;
      try {
        segments = markupToSegments(text, note, item.supplied, { log, brief: item.brief.trim() });
      } catch (error) {
        fail(bcv, clause.id, (error as Error).message);
        segments = [{ text: text.replace(/[[\]]/g, '') }];
      }
      const plain = segments.map((segment) => segment.text).join('');
      // 末句可能嵌在首句中间，末词取覆盖子句里最靠后的
      const first = covered[0].firstWordId;
      const last = covered.map((c) => c.lastWordId).sort().at(-1)!;
      const span = tokens.filter((token) => token.id >= first && token.id <= last);
      for (const brief of [item.brief.trim(), ...item.renderings.map((rendering) => rendering.brief ?? '')]) {
        const problem = brief ? briefProblem(brief) : null;
        if (problem) fail(bcv, clause.id, problem);
      }
      const renderedIds = new Set<string>();
      for (const rendering of item.renderings) {
        const hit = tokensOfRendering(rendering, span);
        if (hit.length === 0) {
          fail(bcv, clause.id, `rendering ${rendering.tokens} 不在本句（含合并句）范围内`);
        } else if (rendering.tokens.includes(',')) {
          // 分段只给「动词 + 隔开的介词」这类：每段都要在本句里，实词最多一个
          const outside = rendering.tokens.split(',').filter((part) => tokensOfRendering({ tokens: part }, span).length === 0);
          if (outside.length > 0) {
            fail(bcv, clause.id, `rendering ${rendering.tokens} 里的 ${outside.join('、')} 不在本句（含合并句）范围内`);
          }
          if (hit.filter((token) => isContentWord(token.morph, token.strong)).length > 1) {
            fail(bcv, clause.id, `rendering ${rendering.tokens} 用逗号连了几个实词：逗号只用来连一个实词与隔开的虚词（动词 + 它带的介词），实词各写一条`);
          }
        }
        if (rendering.zh === NOT_TRANSLATED) {
          if (!renderingReason(rendering)) {
            fail(bcv, clause.id, `rendering ${rendering.tokens} 标为不译（∅）时必须写 log（读者需要知道的写 note）`);
          }
        } else if (!containsRendering(plain, rendering.zh)) {
          fail(bcv, clause.id, `rendering「${rendering.zh}」没有出现在译文里`);
        }
        hit.forEach((token) => renderedIds.add(token.id));
      }
      const unrendered = span.filter((token) => isContentWord(token.morph, token.strong) && !renderedIds.has(token.id));
      if (unrendered.length > 0) {
        fail(bcv, clause.id, `实词缺 rendering: ${unrendered.map((token) => `${token.id}(${token.surface} ${token.glossEn})`).join('、')}；若该词确实不译，给 rendering 写 zh="${NOT_TRANSLATED}" 并加 log`);
      }
      const coveredDisputes = covered.map((c) => disputes.get(c.id)).filter((d): d is ClauseDisputes => d !== undefined);
      if (coveredDisputes.some((d) => d.analysis.length > 0)) {
        if (item.alternatives.length === 0) {
          fail(bcv, clause.id, `子句分析标为 ambiguous（${coveredDisputes.flatMap((d) => d.analysis.map((a) => a.summary)).join('；')}），须在 alternatives 给出另一读法的译文与依据`);
        }
        if (!note) {
          fail(bcv, clause.id, '有争议时须在 note 写明主译采用哪种读法、依据是什么');
        }
      }
      const labels = !checkDisputes ? [] : [...new Set(covered.flatMap((c) => c.alternatives.map((alt) => alt.reading).filter((label): label is string => Boolean(label))))];
      for (const label of labels.filter((label) => !item.alternatives.some((alt) => alt.reading === label))) {
        fail(bcv, clause.id, `子句分析的关联读法 ${label} 涉及 ${(analysisGroups.get(label) ?? []).join('、')}：按这组读法连起来译出本句的另一种译法，放进 alternatives 并标 reading: "${label}"，同组各句的这条译法要能连读`);
      }
      if (item.alternatives.length > 0 && !note) {
        fail(bcv, clause.id, '给了 alternatives 时须在 note 写明主译的取舍理由');
      }
      const positions = resolveAlignment(plain, item.renderings);
      // 合并理由：编辑器、审校复查提交的旧译文（saved）、用已存译文补齐的句子（stored）不查
      if (item.span > 1 && !options.saved && item.stored !== true) {
        if (!item.merge) {
          fail(bcv, clause.id, `span=${item.span} 要写 merge 说明合并理由：reorder、constituent。中文顺序与原文相同、断开处也不在一个成分中间的，不合并，拆开各自 span=1`);
        } else if (item.merge === 'constituent' && !note && !log) {
          fail(bcv, clause.id, 'merge=constituent 时在 log 写明断开会切在哪两个成分之间（如主语从句与谓语之间；动词与宾语从句之间不算，拆开各自成句）');
        } else if (item.merge === 'reorder' && sameOrder(plain, item.renderings, positions, covered, span)) {
          fail(bcv, clause.id, `声明 merge=reorder，但合并后 ${item.span} 行与 ${covered.map((c) => c.id).join('、')} 一一对应、顺序和原文相同，没有调换语序：拆开各自 span=1；若断开会切在一个成分中间，改为 merge=constituent 并在 log 写明`);
        }
      }
      rows.push({
        bcv, sub,
        translationSpan: item.span,
        formatted: JSON.stringify(segments),
        paraTitle: toParaTitle(item.paraTitle),
        renderings: item.renderings.map(({ at: _, ...rendering }, index) => {
          const at = positions[index];
          return at === null ? rendering : { ...rendering, at };
        }),
        alternatives: item.alternatives,
        sources: item.sources,
        version: 0,
      });
    }
    rowsByVerse.set(bcv, rows);
  }
  checkParagraphs(rowsByVerse, options.paragraphs, fail);
  // 跨节合并的两节一起进退
  for (const [next, previous] of links) {
    if (errors.has(previous) && !errors.has(next)) {
      fail(next, `${next}`, `与上一节合并翻译，上一节未通过校验，一起退回`);
    } else if (errors.has(next) && !errors.has(previous)) {
      fail(previous, `${previous}`, `末句与下一节合并翻译，下一节未通过校验，一起退回`);
    }
  }
  const accepted = [...rowsByVerse].filter(([bcv]) => !errors.has(bcv)).flatMap(([, rows]) => rows);
  // 子句分析已成组的读法由上面的检查管；这里只提示译文里新起、却只标了一句的组
  const submittedGroups = readingGroups([...submitted.values()].flatMap((verse) => [...verse.values()].map((item) => ({ id: item.clauseId, alternatives: item.alternatives }))));
  const newGroups = new Map([...submittedGroups].filter(([label]) => !analysisGroups.has(label)));
  return {
    accepted,
    errors: [...errors.values()].sort((a, b) => a.bcv - b.bcv),
    readingWarnings: loneReadingWarnings(newGroups, '本次提交里'),
  };
}
