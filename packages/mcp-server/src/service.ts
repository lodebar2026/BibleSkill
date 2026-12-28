/**
 * 工具实现。与 MCP 注册分开，便于脚本与测试直接调用。
 *
 * 输出控制体积：逐词数据用 TSV 文本而不是 JSON 对象数组（大 payload 下模型摘要会失真，
 * 在 Codex/agy 上实测过）。
 */
import {
  GlossaryEntrySchema,
  RuleSchema,
  TermPreferenceSchema,
  bareLemma,
  verbStem,
  bookById,
  bookFromBcv,
  chapterFromBcv,
  LAST_OT_BOOK_ID,
  clauseWords,
  fullWidthDeep,
  embedSlots,
  formattedMarkup,
  grammarToolHint,
  isAppositive,
  type LexiconTool,
  isContentWord,
  parseSegments,
  segmentsText,
  suppliedNotes,
  parseClauseId,
  parseTokenRange,
  headingClauses,
  outlineCovers,
  paraTitleText,
  paragraphStarts,
  strongMatches,
  phraseParts,
  type BibleDb,
  type ParagraphBreak,
  type ParagraphStart,
  type ComparisonEntry,
  type CriticalTextTool,
  type GrammarTool,
  type ReferenceConfig,
  type TaskModels,
  type ClauseEntity,
  type ClauseText,
  type HistoryOrigin,
  type Outline,
  type ScriptureRange,
  type SeedClause,
  type TermPreference,
  type GlossaryEntry,
  type Token,
  type VersionExpectation,
  type WorkFileStore,
  normalizeSenseKey,
  ubsSenseAt,
} from '@bs/core';
import { chaptersBetween } from './args.js';
import { ruleResources, type ExtLexiconEntry } from './ext-lexicon.js';
import { chapterVerbPreps, prepHints, type PrepEvidenceLookup, type VerbPrepCandidate } from './verb-preps.js';
import { phraseBriefing, phraseLabel, phraseVerses, phrasesWithWord } from './phrase-check.js';
import {
  RenderingMemoryIndex,
  buildConsistencyReport,
  checkRenderings,
  glossaryCandidates,
  glossaryFor,
  listChapterDirs,
  renderingDistribution,
  addUses,
  takenRenderings,
  textUses,
  tokenSenseKey,
  usageKey,
  wordRenderings,
  type ConsistencyIssue,
  type WordQuery,
  type RenderingUse,
} from './consistency.js';
import { dropRemoved, keepDrafts, mergeDrafts, tidySubmitted, type TranslationDrafts } from './draft.js';
import { CLAUSE_EXAMPLE, checkClauseAnalysis, checkTranslations, readingGroups, requireObjects, type SeedOverride, type VerseError } from './validate.js';
import { collectDisputes } from './disputes.js';
import { buildLexicalReport, collectLexicalUses } from './lexical-stats.js';
import { ambiguityHints } from './ambiguity.js';
import { reviewChapter, toSubmission, verseRanges, type HumanReviewItem, type ReviewIssue } from './review.js';
import { humanHeadings, outlineContext, settleHeadings } from './outline.js';
import { analysisPoetryBriefing, chapterContext, submitPoetry, translationPoetryBriefing } from './poetry-briefing.js';
import { poetryReview, poetryTextIssues } from './poetry-check.js';
import {
  LEARN_ORIGINS,
  buildRevisionReport,
  historyChapters,
  replaceRendering as replaceRenderingIn,
  type HistoryScope,
  type ReplaceTarget,
} from './revisions.js';

export { importRevisions, type ImportLine } from './revisions.js';
export { migrateSegments } from './migrate.js';
export { listForReview, markReviewed, refreshReviewReasons, type ReviewEntry } from './clause-review.js';
export type { ReviewIssue } from './review.js';

/**
 * extLexicon：翻译 briefing 查扩展学术词典的简义（ext.json 的 lexicon 写了 briefing 时由 server.ts 接上）；返回 `{ glosses: { 词典代号: 简义 }, sense?: { 词典代号: 本处义项摘录 } }`，出错时 `{ error }`（briefing 停下）。
 */
/** 查一个词：bcvs 是范围内这个义项出现的各节（按出处找本处义项用）。sense 是列了本节出处的义项摘录。 */
/** sense 按词典代号列，顺序即主次（lexicon.briefingBy 的 resources，第一部是主力）。 */
export type ExtLexiconLookup = (token: Token, bcvs: number[]) => Promise<{ glosses: Record<string, string>; sense?: Record<string, string> } | { error: string } | undefined>;

/** lookup_lexicon 查扩展学术词典的释义：按 resources 的顺序给第一部有这个词的（ext-lexicon.ts 的 lexiconDefinition）。 */
export type ExtDefinitionLookup = (token: Token, resources: string[]) => Promise<ExtLexiconEntry | { error: string } | undefined>;

/** 对照纠错按节取扩展里的各译本（config.json 的 comparison，由 server.ts 接上）。 */
export type ComparisonLookup = (bcv: number) => Promise<ComparisonEntry[]>;

export type Deps = {
  db: BibleDb; store: WorkFileStore; memory: RenderingMemoryIndex; criticalText?: CriticalTextTool; lxx?: CriticalTextTool; grammar?: GrammarTool; models?: TaskModels;
  extLexicon?: ExtLexiconLookup; extDefinition?: ExtDefinitionLookup; reference?: ReferenceConfig; comparisonLookup?: ComparisonLookup;
  /** 扩展学术词典工具（ext.json 的 lexicon）：briefing 里告诉模型要查释义时怎么调、用哪一档。 */
  lexicon?: LexiconTool;
  /** 「动词 + 介词」搭配的词典依据（server.ts 接上）：提交与审校时提示漏关联的介词；没有就不提示。 */
  prepEvidence?: PrepEvidenceLookup;
  /** 退回的译文，等模型补交（draft.ts）。 */
  drafts: TranslationDrafts;
};

/** 工作目录 config.json 里声明的扩展工具与模型（resolveConfig 的结果），都可以没有。 */
export type DepsOptions = Pick<Deps, 'criticalText' | 'lxx' | 'grammar' | 'models' | 'extLexicon' | 'extDefinition' | 'reference' | 'comparisonLookup' | 'lexicon' | 'prepEvidence'>;

export function createDeps(db: BibleDb, store: WorkFileStore, options: DepsOptions = {}): Deps {
  db.setMorphOverrides(() => store.morphOverrides.current());
  const { criticalText, lxx, grammar, models, extLexicon, extDefinition, reference, comparisonLookup, lexicon, prepEvidence } = options;
  return { db, store, memory: new RenderingMemoryIndex(store, db), criticalText, lxx, grammar, models, extLexicon, extDefinition, reference, comparisonLookup, lexicon, prepEvidence, drafts: new Map() };
}

export function groupByVerse(tokens: Token[]): Map<number, Token[]> {
  const map = new Map<number, Token[]>();
  for (const token of tokens) {
    map.set(token.bcv, [...(map.get(token.bcv) ?? []), token]);
  }
  return map;
}

export function verseLabel(bcv: number): string {
  return `${chapterFromBcv(bcv)}:${bcv % 1000}`;
}

export function rangeTokens(deps: Deps, range: ScriptureRange): Map<number, Token[]> {
  const verses = groupByVerse(deps.db.tokensInRange(range.startBcv, range.endBcv));
  if (verses.size === 0) {
    throw new Error(`范围内没有经文：${range.bookName} ${verseLabel(range.startBcv)}-${verseLabel(range.endBcv)}`);
  }
  return verses;
}

const STYLE_PRIORITY = '个人风格是偏好：只在原文两种译法都成立时采用；与翻译原则、术语表冲突时以原则和术语表为准。';

/** style.md 里标题含「切分」的 ## 小节：子句分析只用得到这些。 */
function segmentationSections(text: string): string {
  return text.split(/^(?=## )/m).filter((section) => /^## .*切分/.test(section)).join('').trim();
}

/**
 * briefing 里的个人风格（工作目录 style.md）；没有时不给。
 * analyze 只给切分偏好；translate 只给正文；full（修改历史学习）给全文与选项。
 */
async function styleBriefing(deps: Deps, scope: 'analyze' | 'translate' | 'full') {
  const style = await deps.store.readStyle();
  if (!style) {
    return undefined;
  }
  if (scope === 'analyze') {
    const text = segmentationSections(style.text);
    return text ? { text, priority: STYLE_PRIORITY } : undefined;
  }
  return { options: scope === 'full' ? style.options : undefined, text: style.text || undefined, priority: STYLE_PRIORITY };
}

/** 是否处理解经争议：工具参数 disputes 优先，否则看 style.md（默认不处理）。 */
async function disputesEnabled(deps: Deps, override?: boolean): Promise<boolean> {
  return override ?? (await deps.store.readStyle())?.options.disputes === 'on';
}

/** briefing 里的争议开关：告诉模型本次做不做。 */
function disputesBriefing(enabled: boolean) {
  return enabled
    ? { enabled, note: '本次处理解经争议：读 references/disputes.md，按其中规则标出。' }
    : { enabled, note: '本次不处理解经争议：不标 ambiguous、不列争议读法、不为争议查资料。用户要求时再开（工具参数 disputes: true 或 style.md 的 disputes: on）。' };
}

/** 术语偏好按 senseKey > strong > lemma 匹配。 */
function preferenceFor(sense: { key: string; strong: string; lemma: string }, preferences: TermPreference[]): TermPreference | undefined {
  return preferences.find((item) => !!item.senseKey && normalizeSenseKey(item.senseKey) === sense.key)
    ?? preferences.find((item) => !item.senseKey && item.strong !== undefined && strongMatches(item.strong, sense.strong))
    ?? preferences.find((item) => !item.senseKey && !item.strong && bareLemma(item.lemma) === bareLemma(sense.lemma));
}

const TOKEN_HEADER = 'id\ttext\tlemma\tstrong\tmorph\tgloss\tzh\tcontent';

/**
 * 原文词的写法：引语开头前加 “（数据按校勘本标点标出）。
 * 标点（词后）新约按 UBS5 / NA28（构建时有校勘本原文）。
 */
export function tokenText(token: Token): string {
  return `${token.speechStart ? '“' : ''}${token.surface}`;
}

function tokenLine(token: Token, columns: TokenColumns): string {
  return [
    token.id,
    tokenText(token) + token.after.trimEnd(),
    token.lemma,
    token.strong,
    token.morph,
    ...(columns.gloss ? [token.glossEn] : []),
    ...(columns.zh ? [token.glossZh ?? ''] : []),
    isContentWord(token.morph, token.strong) ? '1' : '',
  ].join('\t');
}

/** 逐词数据带不带英文语境译词（gloss，STEPBible）与 Macula 机器对齐的中文（zh）。 */
type TokenColumns = { gloss: boolean; zh: boolean };

/**
 * 逐词数据要哪几列。工作目录配置了学术词典时（deps.extLexicon）不给 zh；翻译、对照纠错也不给 gloss：
 * 两者都是为读顺而给的语境译法，不是词义，模型常直接拿来当译词（徒 15:23 χαίρειν gloss“Greeting.”、zh“问候”，
 * 15:25 ἔδοξεν gloss“it seemed good”）。子句分析不选译词，保留 gloss 帮它读懂句子。
 */
export function tokenColumns(deps: Pick<Deps, 'extLexicon'>, task: 'analyze' | 'translate' | 'compare'): TokenColumns {
  const academic = deps.extLexicon !== undefined;
  return { gloss: !academic || task === 'analyze', zh: !academic };
}

/** 逐词 TSV，节之间以 `# 章:节` 分隔。 */
export function tokensTsv(verses: Map<number, Token[]>, columns: TokenColumns = { gloss: true, zh: true }): string {
  const header = TOKEN_HEADER.split('\t').filter((name) => (name !== 'gloss' || columns.gloss) && (name !== 'zh' || columns.zh)).join('\t');
  const lines = [header];
  for (const [bcv, tokens] of verses) {
    lines.push(`# ${verseLabel(bcv)}`);
    tokens.forEach((token) => lines.push(tokenLine(token, columns)));
  }
  return lines.join('\n');
}

/** 形态说明去掉「Function=」之类的键名与 hence，如 `Verb; Qal (Simple; Active); Imperfect (...); First; ...`。 */
function compactMorph(expansion: string): string {
  return expansion.replace(/\bhence /g, '').replace(/\b\w+=/g, '').replace(/\s*;\s*/g, '; ').replace(/;\s*$/, '').trim();
}

/** 工作目录覆盖过的词法：原标注 → 新标注与理由（briefing 里提醒模型按新的读）。 */
function morphOverrideLines(verses: Map<number, Token[]>): string[] | undefined {
  const lines = [...verses.values()].flat().filter((token) => token.morphOriginal)
    .map((token) => `${verseLabel(token.bcv)} ${token.id} ${token.surface}：${token.morphOriginal} → ${token.morph}（用户在工作目录改的，按新的读）${token.morphNote ? `：${token.morphNote}` : ''}`);
  return lines.length > 0 ? lines : undefined;
}

export function morphLegend(deps: Deps, verses: Map<number, Token[]>): Record<string, string> {
  const legend: Record<string, string> = {};
  for (const tokens of verses.values()) {
    for (const token of tokens) {
      for (const code of token.morph.split('/')) {
        if (!(code in legend)) {
          const expansion = deps.db.morphExpansion(code);
          if (expansion) {
            legend[code] = compactMorph(expansion);
          }
        }
      }
    }
  }
  return legend;
}

/** 有序 id 列表压缩成区间：a-b,c,d-e（按节内词序判断连续）。 */
function compressIds(ids: string[], order: Map<string, number>): string {
  const sorted = [...ids].sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
  const parts: string[] = [];
  let start = sorted[0];
  let previous = sorted[0];
  for (const id of sorted.slice(1)) {
    if ((order.get(id) ?? -2) === (order.get(previous) ?? -10) + 1) {
      previous = id;
      continue;
    }
    parts.push(start === previous ? start : `${start}-${previous}`);
    start = id;
    previous = id;
  }
  if (start) {
    parts.push(start === previous ? start : `${start}-${previous}`);
  }
  return parts.join(',');
}

function seedsTsv(seeds: SeedClause[], verses: Map<number, Token[]>): string {
  const order = new Map<string, number>();
  let index = 0;
  for (const tokens of verses.values()) {
    tokens.forEach((token) => order.set(token.id, index++));
  }
  const lines = ['seedId\tparentSeedId\trule\tattributive\tpredicate\tsubject\ttokens'];
  for (const seed of seeds) {
    const inRange = seed.tokens.filter((id) => order.has(id));
    if (inRange.length === 0) {
      continue;
    }
    const subject = seed.subjectTokens.filter((id) => order.has(id));
    lines.push([seed.seedId, seed.parentSeedId ?? '', seed.rule ?? '', seed.attributive ? '1' : '', seed.predicateToken ?? '',
      subject.length > 0 ? compressIds(subject, order) : '', compressIds(inRange, order)].join('\t'));
  }
  return lines.join('\n');
}

async function chapterEntities(deps: Deps, bookName: string, chapters: number[]): Promise<Map<number, ClauseEntity[]>> {
  const result = new Map<number, ClauseEntity[]>();
  for (const chapter of chapters) {
    result.set(chapter, await deps.store.readClauseEntities(bookName, chapter));
  }
  return result;
}

export function inRange(bcv: number, range: ScriptureRange): boolean {
  return bcv >= range.startBcv && bcv <= range.endBcv;
}

// ---------------------------------------------------------------- 读取

export function getPassage(deps: Deps, range: ScriptureRange) {
  const verses = rangeTokens(deps, range);
  return {
    range: `${range.bookName} ${verseLabel(range.startBcv)}-${verseLabel([...verses.keys()].at(-1)!)}`,
    tokens: tokensTsv(verses, tokenColumns(deps, 'analyze')),
    morphLegend: morphLegend(deps, verses),
    morphOverrides: morphOverrideLines(verses),
  };
}

/**
 * 术语表有搭配条目（frame）时，取这些词里作谓语的动词的搭配（Macula 句法树）；没有搭配条目时不查，返回 undefined。
 * 只查术语表里有搭配条目的 Strong。
 */
function framesFor(deps: Pick<Deps, 'db'>, glossary: GlossaryEntry[], tokens: Token[]): Map<string, string[]> | undefined {
  const strongs = new Set(glossary.filter((entry) => entry.frame).map((entry) => entry.strong));
  if (strongs.size === 0) return undefined;
  return deps.db.clauseFrames(tokens.filter((token) => strongs.has(token.strong)).map((token) => token.id));
}

/** 扩展学术词典出错：学术词典是判断义项的主要依据，不在没有它的情况下生成翻译 briefing。 */
function lexiconError(lemma: string, error: string): Error {
  return new Error(`扩展学术词典查询出错（${lemma}）：${error.slice(0, 300)}。学术词典是判断义项的主要依据，出错时不生成翻译 briefing：`
    + '停下，把这个错误告诉用户，等扩展修好再译。确实要在没有学术词典的情况下翻译，由用户在 ext.json 的 lexicon 去掉 briefing 后重跑 install.sh。');
}

/** 学术词典里可查的几部：briefing 的、briefingBy 另查的、guide 写了用处的。 */
function lexiconResources(lexicon: LexiconTool): string[] {
  return [...new Set([...(lexicon.briefing ?? []), ...(lexicon.briefingBy ?? []).flatMap((rule) => rule.resources), ...Object.keys(lexicon.guide ?? {})])];
}

/**
 * 要查学术词典释义时怎么调：由本服务器的 lookup_lexicon 转查扩展，不让模型自己调扩展工具
 * （agy 按需加载工作目录的 MCP，刚启动的第一个会话里没有扩展服务器，模型会说「没有接入学术词典」）。briefing 已给本处义项时一般不必再查。
 */
function lexiconToolHint(deps: Pick<Deps, 'lexicon'>): string | undefined {
  const lexicon = deps.lexicon;
  if (!lexicon?.briefing?.length) return undefined;
  const guide = lexicon.guide ?? {};
  // 有用处说明的括注，模型按要解决的问题挑一部
  const listed = lexiconResources(lexicon).map((resource) => (guide[resource] ? `${resource}（${guide[resource]}）` : resource)).join(' / ');
  return `要看学术词典的释义时调 lookup_lexicon，参数 {"tokenId":"<词 id>","resource":"<词典代号>"}（可查：${listed}）；`
    + (Object.keys(guide).length > 0 ? '按要解决的问题挑词典，括号里是各部的用处；' : '')
    + '一次查一部，不给 resource 时查这类词的主力词典。terms 已给 lexiconSense 的词一般不必再查。';
}

export async function lookupLexicon(deps: Deps, input: { strong?: string; tokenId?: string; resource?: string }) {
  let strong = input.strong;
  let token: Token | undefined;
  if (input.tokenId) {
    token = deps.db.tokensByIds([input.tokenId]).get(input.tokenId);
    if (!token) {
      throw new Error(`找不到词 ${input.tokenId}`);
    }
    strong = token.strong;
  }
  if (!strong) {
    throw new Error('请给 strong（如 H7225G、G0976）或 tokenId');
  }
  const info = token ? { id: token.id, surface: token.surface, morph: token.morph, morphExpansion: deps.db.morphExpansion(token.morph), senseKey: tokenSenseKey(token) } : undefined;
  // 配置了学术词典时不给开放数据的词典：UBS 中文词典（Louw-Nida 体系，按意义对等编写）、STEPBible 简明词典
  // （TBESG 取自 Abbott-Smith 1922、TBESH 取自节本 BDB），都比学术词典简略、旧，模型容易直接拿来当译词
  if (deps.extLexicon !== undefined) {
    return { strong, token: info, ...(await academicEntry(deps, strong, token, input.resource)) };
  }
  return {
    strong,
    token: info,
    entries: deps.db.lookupLexicon(strong).map((entry) => ({ ...entry, definition: entry.definition.length > 3000 ? `${entry.definition.slice(0, 3000)}…（已截断）` : entry.definition })),
  };
}

/** 学术词典的一条释义；没有这个词、出错时给 note（不改给开放词典，免得模型当成学术词典引用）。others 是另外可查的几部。 */
async function academicEntry(deps: Deps, strong: string, given: Token | undefined, resource?: string) {
  const lexicon = deps.lexicon;
  const known = lexicon ? lexiconResources(lexicon) : [];
  if (!lexicon || !deps.extDefinition) return { entries: [], note: '学术词典没有接上，查不了释义。' };
  if (resource && !known.includes(resource)) {
    throw new Error(`没有词典 ${resource}；可查：${known.join('、')}`);
  }
  // 只给了 Strong 号时，用这个号的第一个词去查（词典按词条查，哪一处都一样）
  const id = given ? undefined : deps.db.firstTokenOfStrong(strong);
  const token = given ?? (id ? deps.db.tokensByIds([id]).get(id) : undefined);
  if (!token) return { entries: [], note: `没有 Strong 号为 ${strong} 的词（要带后缀，如 H7225G）；可改给 tokenId。` };
  const wanted = resource ? [resource] : ruleResources(lexicon, token) ?? lexicon.briefing ?? [];
  const found = await deps.extDefinition(token, wanted);
  if (found && 'error' in found) return { entries: [], note: `学术词典查询出错：${found.error.slice(0, 300)}。把这个错误告诉用户，不要凭记忆引用词典。` };
  const guide = lexicon.guide ?? {};
  const others = Object.fromEntries(known.filter((item) => item !== found?.resource && !(!found && wanted.includes(item))).map((item) => [item, guide[item] ?? '']));
  return {
    entries: found ? [found] : [],
    ...(found ? {} : { note: `${wanted.join('、')} 里没有这个词。` }),
    ...(Object.keys(others).length > 0 ? { others } : {}),
  };
}

// ---------------------------------------------------------------- analyze

/**
 * 新约 briefing 的底本提示：放在工具输出里，比只写在 prompts 里更不容易被忽略。
 * 工作目录配置了校勘本工具（私有扩展）时点名让模型调用；没有时给通用做法。
 */
/**
 * 新约的底本说明。数据库的标点已按校勘本（构建时有 UBS5 / NA28 原文）时不用说明，模型照 briefing 的标点做；
 * 否则才让模型自己去取校勘本原文核对。
 */
function baseTextNote(deps: Deps, range: ScriptureRange, disputes: boolean): string | undefined {
  return range.isOT || deps.db.punctuationSource() !== 'THGNT' ? undefined : criticalTextCheck(deps.criticalText, disputes);
}

function criticalTextCheck(criticalText: CriticalTextTool | undefined, disputes: boolean): string {
  const usage = '主切分/主译必须按 UBS5/NA28 断句（跨节时 parentId 可指向下一节的子句），sources 记 ext:critical-text。tokens 中的标点来自 THGNT，不是 UBS5/NA28。';
  if (criticalText) {
    const args = JSON.stringify({ range: '<本次范围>', ...criticalText.args });
    return `新约以 UBS5/NA28 断句。本工作目录配置了校勘本原文工具：先调用 ${criticalText.server} 服务器的 ${criticalText.tool}，参数 ${args}，取本范围带标点的原文，${usage}`;
  }
  return '新约以 UBS5/NA28 断句。先看有没有别的 MCP 服务器提供取原文的工具（名称常含 source / passage / text，有的可按版本码 ubs5、na28 取经文）：'
    + '有就直接按工具名调用（参数传 range；不要去查 MCP resources，那不是工具），返回内容标明 UBS5 或 NA28 的就是校勘本原文，'
    + `${usage}没有这类工具或取不到时，按你对 UBS5/NA28 断句的了解判断${disputes ? '，拿不准就标为争议' : ''}。`;
}

/** 本书有分段数据（构建时给了 --paragraphs，且文件含本书）时，范围内的分段；没有为 undefined，段首由模型自拟。 */
function paragraphBreaks(deps: Deps, range: Pick<ScriptureRange, 'isOT' | 'bookId' | 'startBcv' | 'endBcv'>): ParagraphBreak[] | undefined {
  return !deps.db.hasParagraphs(range.bookId) ? undefined : deps.db.paragraphsInRange(range.startBcv, range.endBcv);
}

function paragraphStartsFor(deps: Deps, range: Pick<ScriptureRange, 'isOT' | 'bookId' | 'startBcv' | 'endBcv'>, clauses: ClauseEntity[]): Map<string, ParagraphStart> | undefined {
  const breaks = paragraphBreaks(deps, range);
  return breaks ? paragraphStarts(clauses, breaks) : undefined;
}

/** 节中的段首词（节首的段首本来就开新子句，提交时只需核对这些）。 */
function midVerseBreaks(breaks: ParagraphBreak[], verses: Map<number, Token[]>): Array<ParagraphBreak & { token: Token }> {
  return breaks.flatMap((item) => {
    const words = verses.get(item.bcv) ?? [];
    const index = words.findIndex((word) => word.id === item.tokenId);
    return index > 0 ? [{ ...item, token: words[index] }] : [];
  });
}

/** terms 的 history：本书既有译法按次数，前 4 种，各带一个出处（子句 id 写成「章:节子句」）。 */
export function historyLine(distribution: Array<{ zh: string; count: number; examples: string[] }>): string {
  return distribution.slice(0, 4).map((item) => {
    const example = item.examples[0];
    const where = example ? `（${verseLabel(parseClauseId(example).bcv)}${parseClauseId(example).sub}）` : '';
    return `${item.zh}×${item.count}${where}`;
  }).join(' / ');
}

/**
 * briefing 的 paragraphStarts：本书有分段数据时总是给出（节首、节中的段首都列，分批按它），
 * 分段数据里的小标题（别的版本、译本所拟）不给模型：标题由模型按自己的译文拟。
 * 范围内没有段首时也给一句说明，免得模型当成没有分段数据、再去取英文译本的分段对比。
 */
function paragraphStartsBriefing(breaks: ParagraphBreak[] | undefined, verses: Map<number, Token[]>): string[] | string | undefined {
  if (!breaks) return undefined;
  if (breaks.length === 0) return '这卷书有分段数据：本范围都在同一段内，没有新段首';
  return breaks.map((item) => {
    const words = verses.get(item.bcv) ?? [];
    const index = words.findIndex((word) => word.id === item.tokenId);
    return index > 0
      ? `${verseLabel(item.bcv)} ${item.tokenId} ${words[index].surface}（节中，新段）`
      : `${verseLabel(item.bcv)} 节首（新段）`;
  });
}

export async function buildAnalysisBriefing(deps: Deps, range: ScriptureRange, options: { disputes?: boolean } = {}) {
  const verses = rangeTokens(deps, range);
  const disputes = await disputesEnabled(deps, options.disputes);
  const chapters = chaptersBetween(range.startBcv, range.endBcv);
  const existing = [...(await chapterEntities(deps, range.bookName, chapters)).values()].flat().filter((clause) => inRange(parseClauseId(clause.id).bcv, range));
  const rules = (await deps.store.readRules()).filter((rule) => rule.task === 'analyze');
  const breaks = paragraphBreaks(deps, range);
  const midParagraphs = midVerseBreaks(breaks ?? [], verses);
  return {
    task: 'analyze',
    range: `${range.bookName} ${verseLabel(range.startBcv)}-${verseLabel([...verses.keys()].at(-1)!)}`,
    language: range.isOT ? 'hebrew/aramaic' : 'greek',
    baseText: baseTextNote(deps, range, disputes),
    grammarRefs: deps.grammar ? grammarToolHint(deps.grammar, 'analyze') : undefined,
    disputes: disputesBriefing(disputes),
    tokens: tokensTsv(verses, tokenColumns(deps, 'analyze')),
    morphLegend: morphLegend(deps, verses),
    morphOverrides: morphOverrideLines(verses),
    maculaSeeds: seedsTsv(deps.db.seedsInRange(range.startBcv, range.endBcv), verses),
    ambiguityHints: disputes ? ambiguityHints(verses, deps.db.seedsInRange(range.startBcv, range.endBcv)) : undefined,
    paragraphStarts: paragraphStartsBriefing(breaks, verses),
    existingClauses: existing.length > 0 ? existing : undefined,
    poetry: await analysisPoetryBriefing(deps, range, verses),
    rules: rules.length > 0 ? rules : undefined,
    style: await styleBriefing(deps, 'analyze'),
    submit: `submit_clause_analysis：range + clauses（JSON 数组）+ 可选 poetry（诗行与修辞结构，见 references/poetry-genre.md；给了就整体替换本 range 内原有的）。每节子句首尾相接覆盖全部词，夹在句中的从句可嵌入（范围落在外层之内）；id 为 bcv+字母（如 1001001a）${midParagraphs.length > 0 ? '；paragraphStarts 里标「节中」的段首词必须是某个子句的首词（段落界线不切在子句中间）' : ''}。`,
  };
}

/** 编辑器提交时带上读到的版本号做乐观锁；MCP 调用不带。origin 记进修改历史：MCP 提交为 ai，编辑器为 human。 */
export type SubmitOptions = { expected?: VersionExpectation; origin?: HistoryOrigin; disputes?: boolean; poetry?: unknown; glossary?: unknown[] };

/** 没写入的节，按节序列出（16:16、16:19）。 */
function unwrittenLabel(errorVerses: number[], blocked: Set<number>): string {
  return [...new Set([...errorVerses, ...blocked])].sort((a, b) => a - b).map(verseLabel).join('、');
}

export async function submitClauseAnalysis(deps: Deps, range: ScriptureRange, rawClauses: unknown[], options: SubmitOptions = {}) {
  if (rawClauses.length === 0 && options.poetry === undefined) {
    throw new Error('clauses 为空：range 内每节至少提交一个子句，一次给全；不要用空数组试探格式（只改 poetry 时才可给空数组）');
  }
  requireObjects(rawClauses, '子句', CLAUSE_EXAMPLE);
  if (options.origin !== 'human') {
    rawClauses = fullWidthDeep(rawClauses);
  }
  // 只改 poetry：不动子句
  const verses = rawClauses.length === 0 ? new Map<number, Token[]>() : rangeTokens(deps, range);
  const errors: VerseError[] = [];
  const written: string[] = [];
  const overrides: SeedOverride[] = [];
  const readingWarnings: string[] = [];
  const translatedVerses: string[] = [];
  for (const chapter of chaptersBetween(range.startBcv, range.endBcv)) {
    const chapterVerses = new Map([...verses].filter(([bcv]) => chapterFromBcv(bcv) === chapter));
    if (chapterVerses.size === 0) {
      continue;
    }
    const chapterClauses = rawClauses.filter((raw) => {
      const id = (raw as { id?: unknown })?.id;
      return typeof id === 'string' && /^\d{7,}[a-z]+$/.test(id) && chapterFromBcv(parseClauseId(id).bcv) === chapter;
    });
    const existing = await deps.store.readClauseEntities(range.bookName, chapter);
    const outside = existing.filter((clause) => !chapterVerses.has(parseClauseId(clause.id).bcv));
    const bcvs = [...chapterVerses.keys()];
    const seeds = deps.db.seedsInRange(Math.min(...bcvs), Math.max(...bcvs));
    const result = checkClauseAnalysis(chapterClauses, chapterVerses, outside, seeds);
    // 段首词要开新子句；不符的节整节退回
    const breaks = paragraphBreaks(deps, { ...range, startBcv: Math.min(...bcvs), endBcv: Math.max(...bcvs) }) ?? [];
    const starts = new Set(result.accepted.map((clause) => clause.firstWordId));
    const acceptedBcvs = new Set(result.accepted.map((clause) => parseClauseId(clause.id).bcv));
    for (const item of breaks.filter((entry) => acceptedBcvs.has(entry.bcv) && !starts.has(entry.tokenId))) {
      const word = chapterVerses.get(item.bcv)?.find((token) => token.id === item.tokenId);
      result.errors.push({
        bcv: item.bcv,
        clauseIds: result.accepted.filter((clause) => parseClauseId(clause.id).bcv === item.bcv).map((clause) => clause.id),
        messages: [`${item.tokenId} ${word?.surface ?? ''} 是段首词，要从它开一个新子句`],
      });
      result.accepted = result.accepted.filter((clause) => parseClauseId(clause.id).bcv !== item.bcv);
    }
    errors.push(...result.errors);
    overrides.push(...result.overrides);
    readingWarnings.push(...result.readingWarnings);
    if (result.accepted.length > 0) {
      const acceptedVerses = new Set(result.accepted.map((clause) => parseClauseId(clause.id).bcv));
      await deps.store.replaceClauseEntitiesForVerses(range.bookName, chapter, acceptedVerses, result.accepted, options.expected);
      written.push(...[...acceptedVerses].map(verseLabel));
      acceptedVerses.forEach((bcv) => deps.drafts.delete(bcv));
      const texts = await deps.store.readClauseTexts(range.bookName, chapter);
      translatedVerses.push(...[...new Set(texts.map((text) => text.bcv))].filter((bcv) => acceptedVerses.has(bcv)).map(verseLabel));
    }
  }
  const unclaimed = rawClauses.filter((raw) => {
    const id = (raw as { id?: unknown })?.id;
    return typeof id !== 'string' || !/^\d{7,}[a-z]+$/.test(id);
  });
  if (unclaimed.length > 0) {
    throw new Error(`有 ${unclaimed.length} 条子句缺少合法 id（bcv+字母，如 1001001a）`);
  }
  const poetry = options.poetry === undefined ? undefined : await submitPoetry(deps, range, options.poetry);
  return {
    writtenVerses: written,
    poetry: poetry && (poetry.errors.length > 0
      ? { written: false, errors: poetry.errors, next: '诗歌结构没有写入：按 errors 修正后重提 poetry（clauses 已写入的不必重提，可给空数组）' }
      : { written: true }),
    errors: errors.map((error) => ({ verse: verseLabel(error.bcv), clauseIds: error.clauseIds, messages: error.messages })),
    needsReview: overrides.length > 0 ? overrides : undefined,
    readingWarnings: readingWarnings.length > 0 ? readingWarnings : undefined,
    translatedVerses: translatedVerses.length > 0
      ? `这些节已有译文，子句分析变了译文可能对不上：${translatedVerses.join(', ')}。用 review_report 检查，需要时整节重译`
      : undefined,
    next: errors.length > 0
      ? `按 errors 修正后，把 ${unwrittenLabel(errors.map((error) => error.bcv), new Set())} 放在一次提交里整节重提（已写入的节不必重提），不要一节提交一次`
      : overrides.length > 0
        ? 'needsReview 中的子句用 seedDiff 推翻了 Macula 的主语判断，已标为 needs-review；向用户逐条列出，供人工复核'
        : '可以进行 translate',
  };
}

// ---------------------------------------------------------------- translate

/**
 * 翻译 briefing 里一个义项的 UBS 中文词典：对上本处义项时给 `ubs`（本处义项的简义）；
 * 对不上时给 `ubsEntry`（整个词条各义项的简义，去重、截短），提醒模型这不是本处的义项。释义不给，要时用 lookup_lexicon 查。
 */
function ubsBriefing(db: BibleDb, token: Token): { ubs?: string; ubsEntry?: string } {
  const found = ubsSenseAt(db, token);
  if (!found) return {};
  if (found.sense) return { ubs: found.sense.gloss };
  const glosses = [...new Set((found.senses.length > 0 ? found.senses.map((sense) => sense.gloss) : found.entry.gloss.split(' / ')).filter(Boolean))].join(' / ');
  return { ubsEntry: glosses.length > 80 ? `${glosses.slice(0, 80)}…` : glosses };
}

/** 模型多半会想到的中文译法：Macula 的语境简义与 UBS 中文词典的简义（对得上本处义项就只取它），拆成单个的词。用来预先看有没有撞名（terms 的 taken）。 */
export function zhCandidates(db: BibleDb, token: Token): string[] {
  const found = ubsSenseAt(db, token);
  const senses = (found?.sense ? [found.sense] : found?.senses ?? []).map((sense) => sense.gloss);
  return [...new Set([token.glossZh ?? '', ...senses].join('/').replace(/（[^）]*）|《[^》]*》/g, '').split(/[；，、。/;,＞>\s]+/).map((item) => item.replace(/^~?的?/, '')))].filter((item) => item && item.length <= 6);
}

/** modifies（词 id 或 `首-末`）→ 原文词形，如「ἐδίδασκον」；没有或找不到时为 undefined。 */
function modifiedText(modifies: string | null, tokens: Token[]): string | undefined {
  if (!modifies) {
    return undefined;
  }
  const [first, last] = parseTokenRange(modifies);
  const words = tokens.filter((token) => token.id >= first && token.id <= last).map((token) => token.surface);
  return words.length > 0 ? words.join(' ') : undefined;
}

export async function buildTranslationBriefing(deps: Deps, range: ScriptureRange, options: { disputes?: boolean } = {}) {
  const verses = rangeTokens(deps, range);
  const withDisputes = await disputesEnabled(deps, options.disputes);
  const chapters = chaptersBetween(range.startBcv, range.endBcv);
  const entitiesByChapter = await chapterEntities(deps, range.bookName, chapters);
  const clauses = [...entitiesByChapter.values()].flat().filter((clause) => inRange(parseClauseId(clause.id).bcv, range));
  const missingVerses = [...verses.keys()].filter((bcv) => !clauses.some((clause) => parseClauseId(clause.id).bcv === bcv));
  if (missingVerses.length > 0) {
    const analyzeModel = deps.models?.analyze;
    const delegate = analyzeModel
      ? `。本工作目录设定子句分析用 ${analyzeModel}（config.json 的 models.analyze）：先问用户是用该模型运行（在 BibleSkill 仓库执行 pnpm passage "${range.bookName} ${verseLabel(missingVerses[0])}-${verseLabel(missingVerses.at(-1)!)}" --workdir ${deps.store.projectRoot} --step analyze），还是由你按 bible-analyze skill 直接分析`
      : '';
    throw new Error(`这些节还没有子句分析，请先运行 analyze：${missingVerses.map(verseLabel).join(', ')}${delegate}`);
  }
  const glossary = await deps.store.readGlossary();
  const preferences = await deps.store.readTermPreferences();
  const memory = await deps.memory.build({ books: new Set([range.bookName]), excludeVerses: new Set(verses.keys()) });
  const existingTexts = (await Promise.all(chapters.map((chapter) => deps.store.readClauseTexts(range.bookName, chapter)))).flat();

  const allTokens = [...verses.values()].flat();
  const disputes = withDisputes ? collectDisputes(clauses) : new Map();
  const readings = withDisputes ? readingGroups(clauses) : new Map<string, string[]>();
  const ownWords = clauseWords(clauses, allTokens);
  const paragraphs = paragraphStartsFor(deps, range, clauses);
  const outline = await deps.store.readOutline(range.bookName);
  const headings = headingClauses(clauses, outline.headings);
  const outlined = outlineContext(outline, allTokens);
  const poetry = await translationPoetryBriefing(deps, range, clauses, existingTexts);
  // 同位语从句（单切出来的名词短语，与所配的词同属 Macula 的同位结构）：所配的词可能在范围之外（徒 15:26a 配 25 节）
  const targetOf = (clause: ClauseEntity) => (clause.modifies ? parseTokenRange(clause.modifies)[0] : undefined);
  const syntax = deps.db.syntaxForTokens([...new Set([...allTokens.map((token) => token.id), ...clauses.map(targetOf).filter((id): id is string => !!id)])]);
  const clauseLines = clauses.map((clause) => {
    // 自身的词；嵌在中间的子句写成「⟨1030038b⟩」
    const tokens = ownWords.get(clause.id) ?? [];
    const pieces = tokens.map((token) => tokenText(token) + token.after);
    for (const { at, clauseIds } of embedSlots(clause, clauses, tokens).reverse()) {
      pieces.splice(at, 0, `⟨${clauseIds.join(' ')}⟩ `);
    }
    return {
      id: clause.id,
      // 主句不写（null 也占字数）
      parentId: clause.parentId ?? undefined,
      // 子句修饰父句里的哪个词：名词 → 定语，动词 → 状语。嵌入处 ⟨⟩ 只标位置，不说明修饰谁
      modifies: modifiedText(clause.modifies, allTokens),
      appositive: isAppositive((ownWords.get(clause.id) ?? []).find((token) => !/^(CONJ|[HA][Cc])$/.test(token.morph)), targetOf(clause), syntax) || undefined,
      type: clause.type,
      status: clause.status === 'accepted' || (!withDisputes && clause.status === 'ambiguous') ? undefined : clause.status,
      alternatives: withDisputes && clause.alternatives.length > 0 ? clause.alternatives : undefined,
      note: clause.note || undefined,
      logic: clause.logic ?? undefined,
      mainline: clause.mainline ?? undefined,
      text: pieces.join('').trim(),
      contentTokens: tokens.filter((token) => isContentWord(token.morph, token.strong)).map((token) => token.id).join(','),
      // 编者判为后加、但印在正文中的经文（双括号）：译文首尾加 〚 〛
      bracketed: tokens.some((token) => token.naBracket) || undefined,
      paragraph: headings.has(clause.id) ? { heading: headings.get(clause.id)!.title } : paragraphs?.has(clause.id) ? {} : undefined,
      // 子句跨几个诗行：译文用 \n 分成这么多行，在 breakAfter 的词处换行
      lines: poetry.perClause.get(clause.id),
    };
  });

  const seen = new Set<string>();
  const terms: Array<Record<string, unknown>> = [];
  const frames = framesFor(deps, glossary, allTokens);
  const taken = takenRenderings(memory);
  for (const token of allTokens) {
    // 虚词（介词、连词、小品词、否定词、代词…）本来不进 terms；lexicon.briefingBy 有规则管它们时查学术词典，
    // 词典里列了本节出处才给（只给本处义项）。前缀、后缀等功能语素（H9xxx）不查
    const functionWord = !isContentWord(token.morph, token.strong);
    if (functionWord && !(deps.extLexicon && deps.lexicon && !/^H9\d{3}/.test(token.strong) && ruleResources(deps.lexicon, token))) {
      continue;
    }
    // 旧约动词按词干分条（usageKey）：Qal、Piel 各有各的 history 和术语
    const key = usageKey(token);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    const stem = verbStem(token.morph) ?? undefined;
    if (functionWord) {
      const bcvs = [...new Set(allTokens.filter((item) => usageKey(item) === key).map((item) => item.bcv))];
      const looked = await deps.extLexicon!(token, bcvs);
      if (looked && 'error' in looked) {
        throw lexiconError(token.lemma, looked.error);
      }
      if (looked?.sense) {
        terms.push({ senseKey: tokenSenseKey(token), tokenId: token.id, lemma: token.lemma, lexiconSense: looked.sense });
      }
      continue;
    }
    const entry = glossaryFor(token, range.bookName, glossary);
    // 搭配条目：列出这个词的各搭配条目，与本段哪几节的用法对得上（here）
    const sameSense = allTokens.filter((item) => usageKey(item) === key);
    const frameEntries = glossaryCandidates(token, range.bookName, glossary).filter((item) => item.frame);
    const glossaryFrames = frameEntries.length > 0
      ? frameEntries.map((item) => ({
        frame: item.frame, zh: item.zh, level: item.level, note: item.note || undefined,
        here: [...new Set(sameSense.filter((use) => glossaryFor(use, range.bookName, [item], frames?.get(use.id)) === item).map((use) => verseLabel(use.bcv)))],
      }))
      : undefined;
    const distribution = renderingDistribution(memory.get(key));
    const preference = entry ? undefined : preferenceFor({ key: tokenSenseKey(token), strong: token.strong, lemma: token.lemma }, preferences);
    // 术语表定了的（locked / preferred）不查学术词典、也不给 UBS：省 token，也免得模型另起译法。既有译法再稳定也照查：
    // 早先选错的词（徒 15 ἔδοξεν 连用三次“认为好”）要靠本处义项（lexiconSense）才看得出来
    const settled = entry?.level === 'locked' || entry?.level === 'preferred';
    const bcvs = [...new Set(allTokens.filter((item) => usageKey(item) === key).map((item) => item.bcv))];
    const looked = !settled && deps.extLexicon ? await deps.extLexicon(token, bcvs) : undefined;
    // 学术词典是判义项的主要依据：扩展出错（如本机词典程序与扩展不匹配、连不上）时不生成 briefing，不在没有它的情况下选词
    if (looked && 'error' in looked) {
      throw lexiconError(token.lemma, looked.error);
    }
    // 配置了学术词典时不给 UBS：只在学术词典里没有这个词（专名等）时才给
    const ubs = settled || (looked && 'glosses' in looked) ? {} : ubsBriefing(deps.db, token);
    // 已按出处找到本处义项时不再给词条开头的几条简义（省 token，也免得模型照开头几条选词）
    const lexiconSense = looked && 'glosses' in looked ? looked.sense : undefined;
    // 只给主力那部（按 briefingBy 的顺序有简义的第一部）的简义，省 token
    const firstGloss = looked && 'glosses' in looked ? Object.entries(looked.glosses)[0] : undefined;
    const lexicons = firstGloss && !lexiconSense ? Object.fromEntries([firstGloss]) : undefined;
    terms.push({
      senseKey: tokenSenseKey(token),
      stem,
      // 用 lookup_lexicon 查学术词典时给的词 id；只给要查的词
      tokenId: deps.extLexicon && !settled ? token.id : undefined,
      lemma: token.lemma,
      gloss: token.glossEn,
      ...ubs,
      lexicons,
      lexiconSense,
      glossary: entry ? { zh: entry.zh, level: entry.level, stem: entry.stem || undefined, note: entry.note || undefined } : undefined,
      glossaryFrames,
      // 一行写完：「听见×23（3:8a）/ 听×10（4:23b）」，每种译法只带一个出处；术语表锁定的词照条目译，不给
      taken: entry ? undefined : taken(token, zhCandidates(deps.db, token)),
      history: distribution.length > 0 && entry?.level !== 'locked' ? historyLine(distribution) : undefined,
      preference: preference
        ? { zh: preference.zh, avoid: preference.avoid.length > 0 ? preference.avoid : undefined, note: preference.note || undefined }
        : undefined,
    });
  }

  const firstChapterTexts = await deps.store.readClauseTexts(range.bookName, chapterFromBcv(range.startBcv));
  const preceding = firstChapterTexts
    .filter((text) => text.bcv < range.startBcv && text.translationSpan > 0)
    .slice(-8)
    .map((text) => `${verseLabel(text.bcv)}${text.sub} ${formattedMarkup(text.formatted)}`);

  const rules = (await deps.store.readRules()).filter((rule) => rule.task === 'translate');
  return {
    task: 'translate',
    range: `${range.bookName} ${verseLabel(range.startBcv)}-${verseLabel([...verses.keys()].at(-1)!)}`,
    baseText: baseTextNote(deps, range, withDisputes),
    disputes: disputesBriefing(withDisputes),
    clauses: clauseLines,
    poetry: poetry.block,
    readings: readings.size > 0
      ? Object.fromEntries([...readings].map(([label, ids]) => [label, { clauses: ids, note: '这几句的同组可选读法要连起来才成立：各句都给 reading 相同的 alternative，连读要通' }]))
      : undefined,
    ambiguityHints: withDisputes ? ambiguityHints(verses, deps.db.seedsInRange(range.startBcv, range.endBcv)) : undefined,
    tokens: tokensTsv(verses, tokenColumns(deps, 'translate')),
    morphOverrides: morphOverrideLines(verses),
    paragraphStarts: paragraphStartsBriefing(paragraphBreaks(deps, range), verses),
    terms,
    phrases: phraseBriefing(clauses.map((clause) => ({ id: clause.id, tokens: ownWords.get(clause.id) ?? [] })), range.bookName, glossary),
    lexiconTool: lexiconToolHint(deps),
    precedingTranslations: preceding.length > 0 ? preceding : undefined,
    outline: outlined,
    precedingHeading: outlined ? undefined : precedingHeading(firstChapterTexts, range.startBcv),
    existingTranslations: existingTexts.some((text) => inRange(text.bcv, range))
      ? existingTexts.filter((text) => inRange(text.bcv, range)).map((text) => {
        const supplied = suppliedNotes(parseSegments(text.formatted));
        return {
          clauseId: `${text.bcv}${text.sub}`,
          span: text.translationSpan,
          text: formattedMarkup(text.formatted),
          renderings: text.renderings,
          alternatives: text.alternatives.length > 0 ? text.alternatives : undefined,
          supplied: supplied.length > 0 ? supplied : undefined,
        };
      })
      : undefined,
    rules: rules.length > 0 ? rules : undefined,
    style: await styleBriefing(deps, 'translate'),
    submit: `submit_translation：translations（JSON 数组），每个子句一项 {clauseId, span, text, renderings:[{tokens, zh, note?, log?, brief?}], alternatives?:[{text, kind, basis}], note?, log?, brief?, supplied?:[{text, note?, log?}], paraTitle?}；${paragraphs
      ? '段首由系统按分段数据设定（带 paragraph 的子句），只有它们能给 paraTitle；段首前一子句的译文要收住句子；'
      : 'paraTitle 给在自然段开头；'}${outlined
      ? '小标题照大纲（paragraph.heading），不写 paraTitle 就自动用它，只有用词与译文对不上时才给改过的；'
      : '还没有大纲：译完后按自己的译文给每个新场景、新话题的段首拟小标题，写进 paraTitle，与译文同次提交；'}text 里补出的词用 [ ]，补词说明写进 supplied；直译看不懂的写 brief（短注，15 字内，译文里用括号直接显示），note 写给读者的细节，选词、补词、合并的理由写 log；renderings 的 zh 与 at 按去掉 [ ] 的译文算；contentTokens 里的每个实词都要有 rendering${withDisputes ? '；status 为 ambiguous 的子句须给 alternatives 并在 note 写主译理由，有 disputes.textual 的须给 textual alternative 或 note' : ''}。`,
  };
}

/** 本章里范围之前最近的一个小标题（「8:1b 教会遭迫害」）：模型据此判断开头是接着上一个场景还是新场景。 */
function precedingHeading(texts: ClauseText[], startBcv: number): string | undefined {
  const last = texts.filter((text) => text.bcv < startBcv && paraTitleText(text.paraTitle)).at(-1);
  return last && `${verseLabel(last.bcv)}${last.sub} ${paraTitleText(last.paraTitle)}`;
}

/**
 * 重提已有译文时没带小标题：这次提交一个标题都没给，就沿用原来存的（只改一两节时标题不会丢）；
 * 给了任何一个，算是重拟这一段的标题，不沿用。paraTitle 写空串 = 明确去掉。只管有分段数据的书卷；人工编辑不走这里。
 * 返回沿用了标题的子句。
 */
export function keepHeadings(rows: ClauseText[], raw: unknown[], stored: ClauseText[]): string[] {
  const titles = new Map(stored.map((text) => [`${text.bcv}${text.sub}`, text.paraTitle]));
  // 用已存译文补齐的句子带着的旧标题，不算这次给的
  const given = new Map((raw as Array<{ clauseId?: string; paraTitle?: string | null; stored?: boolean }>)
    .filter((item) => !(item.stored && item.paraTitle === titles.get(item.clauseId!))).map((item) => [item.clauseId, item.paraTitle ?? null]));
  if ([...given.values()].some((title) => title !== null && paraTitleText(title))) {
    return [];
  }
  return rows.flatMap((row) => {
    const id = `${row.bcv}${row.sub}`;
    const old = titles.get(id) ?? null;
    if (row.paraTitle === null || paraTitleText(row.paraTitle) || given.get(id) !== null || !paraTitleText(old)) {
      return [];
    }
    row.paraTitle = old;
    return [id];
  });
}

/** 跨节合译：开头是 span=0 的节 → 上一节（它的末句并进了这一节）。 */
function crossVerseLinks(rows: ClauseText[]): Map<number, number> {
  const verses = [...new Set(rows.map((row) => row.bcv))].sort((a, b) => a - b);
  const links = new Map<number, number>();
  verses.forEach((bcv, index) => {
    const first = rows.filter((row) => row.bcv === bcv).sort((a, b) => a.sub.length - b.sub.length || a.sub.localeCompare(b.sub))[0];
    if (index > 0 && first?.translationSpan === 0) {
      links.set(bcv, verses[index - 1]);
    }
  });
  return links;
}

/**
 * 只提交了跨节合译的一半：范围前一节已存的末句并进了范围第一节，或范围后一节已存的开头并在范围末节的合并里，
 * 单改这一节会把合并拆坏，退回并提示两节一起提交。
 */
async function checkStoredNeighbors(
  deps: Deps,
  range: ScriptureRange,
  entitiesByChapter: Map<number, ClauseEntity[]>,
  structural: { accepted: ClauseText[]; errors: VerseError[] },
) {
  const reject = (bcv: number, message: string) => {
    structural.errors.push({ bcv, clauseIds: [], messages: [message] });
    structural.accepted = structural.accepted.filter((text) => text.bcv !== bcv);
  };
  const versesOf = (chapter: number) => [...new Set((entitiesByChapter.get(chapter) ?? []).map((clause) => parseClauseId(clause.id).bcv))].sort((a, b) => a - b);
  const startChapter = chapterFromBcv(range.startBcv);
  const before = versesOf(startChapter).filter((bcv) => bcv < range.startBcv).at(-1);
  const first = structural.accepted.filter((text) => text.bcv >= range.startBcv).map((text) => text.bcv).sort((a, b) => a - b)[0];
  if (before !== undefined && first !== undefined) {
    const stored = (await deps.store.readClauseTexts(range.bookName, startChapter)).filter((text) => text.bcv === before)
      .sort((a, b) => a.sub.length - b.sub.length || a.sub.localeCompare(b.sub));
    const overflows = stored.some((text, index) => text.translationSpan > 0 && index + text.translationSpan > stored.length);
    if (overflows && first === versesOf(startChapter).find((bcv) => bcv > before)) {
      reject(first, `上一节 ${verseLabel(before)} 的末句与本节开头合并翻译：连同 ${verseLabel(before)} 一起提交`);
    }
  }
  const endChapter = chapterFromBcv(range.endBcv);
  const after = versesOf(endChapter).find((bcv) => bcv > range.endBcv);
  const last = structural.accepted.map((text) => text.bcv).sort((a, b) => b - a)[0];
  if (after !== undefined && last !== undefined && last === versesOf(endChapter).filter((bcv) => bcv <= range.endBcv).at(-1)) {
    const stored = (await deps.store.readClauseTexts(range.bookName, endChapter)).filter((text) => text.bcv === after)
      .sort((a, b) => a.sub.length - b.sub.length || a.sub.localeCompare(b.sub));
    if (stored[0]?.translationSpan === 0) {
      reject(last, `下一节 ${verseLabel(after)} 开头并在本节末句的合并里：连同 ${verseLabel(after)} 一起提交`);
    }
  }
}

/** 已存的译文 → 补交时可用的底稿。 */
function storedDrafts(texts: ClauseText[]): TranslationDrafts {
  const drafts: TranslationDrafts = new Map();
  for (const text of texts) {
    const item = { ...fullWidthDeep(toSubmission(text)), stored: true };
    drafts.set(text.bcv, (drafts.get(text.bcv) ?? new Map()).set(item.clauseId, item));
  }
  return drafts;
}

/** 几节里词典有依据、介词却没关联的动词；只作提示，查不成不影响提交与审校。 */
async function unlinkedPreps(deps: Deps, book: { id: number; name: string }, chapters: number[], only: (bcv: number) => boolean): Promise<VerbPrepCandidate[]> {
  if (!deps.prepEvidence) return [];
  try {
    const found: VerbPrepCandidate[] = [];
    for (const chapter of chapters) {
      found.push(...await chapterVerbPreps({ db: deps.db, store: deps.store, evidence: deps.prepEvidence }, book, chapter, only));
    }
    return found;
  } catch (error) {
    process.stderr.write(`动词＋介词的提示没有查成：${(error as Error).message}\n`);
    return [];
  }
}

export async function submitTranslation(deps: Deps, range: ScriptureRange, submitted: unknown[], options: SubmitOptions = {}) {
  // 编辑器的提交不碰模型的暂存
  const drafting = options.origin !== 'human';
  const chapters = chaptersBetween(range.startBcv, range.endBcv);
  const stored = (await Promise.all(chapters.map((chapter) => deps.store.readClauseTexts(range.bookName, chapter)))).flat();
  const { items: merged, patched } = drafting
    ? mergeDrafts(fullWidthDeep(submitted).map(tidySubmitted), deps.drafts, (bcv) => inRange(bcv, range), storedDrafts(stored))
    : { items: submitted, patched: {} };
  const verses = rangeTokens(deps, range);
  const entitiesByChapter = await chapterEntities(deps, range.bookName, chapters);
  const raw = dropRemoved(merged, submitted, new Set([...entitiesByChapter.values()].flat().map((clause) => clause.id)));
  const clausesByVerse = new Map<number, ClauseEntity[]>();
  for (const clause of [...entitiesByChapter.values()].flat()) {
    const { bcv } = parseClauseId(clause.id);
    if (inRange(bcv, range)) {
      clausesByVerse.set(bcv, [...(clausesByVerse.get(bcv) ?? []), clause]);
    }
  }
  const withDisputes = await disputesEnabled(deps, options.disputes);
  const disputes = withDisputes ? collectDisputes([...clausesByVerse.values()].flat()) : new Map();
  const paragraphs = paragraphStartsFor(deps, range, [...clausesByVerse.values()].flat());
  // 范围后面紧接的一节也给校验看（跨节合并只能并进它；没一起提交时提示两节一起交）
  const checkClauses = new Map(clausesByVerse);
  const after = [...entitiesByChapter.values()].flat().map((clause) => parseClauseId(clause.id).bcv).filter((bcv) => bcv > range.endBcv).sort((a, b) => a - b)[0];
  if (after !== undefined && chapterFromBcv(after) === chapterFromBcv(range.endBcv)) {
    checkClauses.set(after, [...entitiesByChapter.values()].flat().filter((clause) => parseClauseId(clause.id).bcv === after));
  }
  const structural = checkTranslations(raw, checkClauses, verses, disputes, { saved: options.origin === 'human', disputes: withDisputes, paragraphs });
  await checkStoredNeighbors(deps, range, entitiesByChapter, structural);
  if (range.isOT) {
    const poetryByChapter = new Map(await Promise.all(chapters.map(async (chapter) => [chapter, await deps.store.readPoetry(range.bookName, chapter)] as const)));
    for (const bcv of new Set(structural.accepted.map((text) => text.bcv))) {
      const rows = structural.accepted.filter((text) => text.bcv === bcv);
      const issues = poetryTextIssues(
        rows.map((text) => ({ bcv: text.bcv, sub: text.sub, span: text.translationSpan, text: segmentsText(text.formatted) })),
        clausesByVerse.get(bcv) ?? [], verses.get(bcv) ?? [], poetryByChapter.get(chapterFromBcv(bcv))!,
      );
      if (issues.length === 0) {
        continue;
      }
      structural.errors.push({ bcv, clauseIds: [...new Set(issues.flatMap((issue) => issue.clauseIds))], messages: issues.map((issue) => issue.message) });
      structural.accepted = structural.accepted.filter((text) => text.bcv !== bcv);
    }
  }
  const submittedVerses = new Set(structural.accepted.map((text) => text.bcv));
  const glossary = await deps.store.readGlossary();
  const memory = await deps.memory.build({ books: new Set([range.bookName]), excludeVerses: submittedVerses });
  // 同批的子句也算“附近”（同根异词干同译的提醒）
  const batch = addUses(new Map(), textUses(structural.accepted, (bcv) => verses.get(bcv) ?? []));

  const consistency: Array<{ verse: string; clauseId: string; issues: ConsistencyIssue[] }> = [];
  const blocked = new Set<number>();
  for (const text of structural.accepted) {
    // 跨节合译的首句，rendering 可能落在下一节
    const tokens = [...(verses.get(text.bcv) ?? []), ...(verses.get(text.bcv + 1) ?? [])];
    const issues = checkRenderings(text, tokens, range.bookName, glossary, memory, framesFor(deps, glossary, tokens), batch);
    if (issues.length > 0) {
      consistency.push({ verse: verseLabel(text.bcv), clauseId: `${text.bcv}${text.sub}`, issues });
      blocked.add(text.bcv);
    }
  }
  // 跨节合译的两节一起进退
  for (const [next, previous] of crossVerseLinks(structural.accepted)) {
    if (blocked.has(next) || blocked.has(previous)) {
      blocked.add(next);
      blocked.add(previous);
    }
  }
  const toWrite = structural.accepted.filter((text) => !blocked.has(text.bcv));
  let headingHint: string | undefined;
  const entities = [...clausesByVerse.values()].flat();
  const outline = await deps.store.readOutline(range.bookName);
  let nextOutline: Outline | null = null;
  if (options.origin === 'human') {
    nextOutline = humanHeadings(outline, entities, stored, toWrite);
  } else if (toWrite.some((text) => outlineCovers(outline, text.bcv))) {
    const settled = settleHeadings(outline, entities, toWrite);
    nextOutline = settled.outline;
    headingHint = settled.notes.length > 0 ? settled.notes.join('；') : undefined;
  } else if (paragraphs) {
    const kept = keepHeadings(toWrite, raw, stored);
    const starts = toWrite.filter((text) => text.paraTitle !== null);
    if (kept.length > 0) {
      headingHint = `没有给小标题，沿用原有的：${kept.join('、')}。译文改动使标题不合适时，重提这一节并给 paraTitle（空串 = 去掉）`;
    } else if (starts.length > 0 && !(raw as Array<{ paraTitle?: unknown }>).some((item) => typeof item.paraTitle === 'string') && !structural.accepted.some((text) => paraTitleText(text.paraTitle))) {
      headingHint = `这次提交有段首（${starts.map((text) => `${text.bcv}${text.sub}`).join('、')}），但没有给小标题。其中有新场景、新话题的，补上 paraTitle 整节重提；都接着前面的场景就不用补`;
    }
  }
  const written: string[] = [];
  for (const chapter of chapters) {
    const rows = toWrite.filter((text) => chapterFromBcv(text.bcv) === chapter);
    if (rows.length > 0) {
      const versesInChapter = new Set(rows.map((text) => text.bcv));
      await deps.store.replaceClauseTextsForVerses(range.bookName, chapter, versesInChapter, rows, options.expected, options.origin ?? 'ai');
      written.push(...[...versesInChapter].map(verseLabel));
    }
  }
  // 译文写成功了才改大纲
  if (nextOutline) {
    await deps.store.writeOutline(range.bookName, nextOutline);
  }
  const unwritten = new Set([...structural.errors.map((error) => error.bcv), ...blocked]);
  if (drafting) {
    keepDrafts(deps.drafts, raw, unwritten);
  }
  const writtenBcvs = new Set(toWrite.map((text) => text.bcv));
  const preps = drafting && writtenBcvs.size > 0
    ? await unlinkedPreps(deps, { id: bookFromBcv(range.startBcv), name: range.bookName }, chapters, (bcv) => writtenBcvs.has(bcv))
    : [];
  const glossaryResult = options.glossary?.length ? await submittedGlossary(deps, options.glossary, consistency.filter((item) => blocked.has(parseClauseId(item.clauseId).bcv)).flatMap((item) => item.issues)) : undefined;
  return {
    writtenVerses: written,
    patched: Object.keys(patched).length > 0 ? patched : undefined,
    errors: structural.errors.map((error) => ({ verse: verseLabel(error.bcv), clauseIds: error.clauseIds, messages: error.messages })),
    consistency: consistency.length > 0 ? consistency : undefined,
    readingWarnings: structural.readingWarnings.length > 0 ? structural.readingWarnings : undefined,
    headingHint,
    prepHint: prepHints(preps),
    glossary: glossaryResult,
    next: structural.errors.length + blocked.size > 0
      ? `未写入的节：${unwrittenLabel(structural.errors.map((error) => error.bcv), blocked)}。按 errors 修正；consistency 中的用词要么统一为既有/术语表译法，要么写 note 说明理由。`
        + `这些节已暂存，${FIX_HINT}`
      : options.glossary?.length ? '已全部写入' : '已全部写入。确定的新术语可用 upsert_glossary 固化',
  };
}

const FIX_HINT = '只补交有问题的几处，不要整节重写：改个别词给 {clauseId, fix: [{tokens, zh?, note?, log?, brief?}]}（只补理由就只给 log，给读者的说明写 note；换了 zh，译文里的旧词自动换掉，要连带改句子时同时给 text）；'
  + '别的字段写错的给 {clauseId, fix: [], 那个字段}，如 {clauseId, fix: [], merge: "reorder"}；'
  + '合并、漏词等要重写的，只给那几句完整的一项；没给的句子照暂存的（已写入的节也可以这样改，没给的照已存的）。全部放在**一次** submit_translation 里，range 取这些节的首尾';

/** 随译文一起交的术语（省单独一轮 upsert_glossary）。用词还没定下来（所在节因它退回）的词先不写，免得把没过检查的译法写成定译。 */
async function submittedGlossary(deps: Deps, entries: unknown[], pending: ConsistencyIssue[]) {
  const open = new Set([...deps.db.tokensByIds(pending.map((issue) => issue.tokenId)).values()].map((token) => token.strong));
  const strongOf = (entry: unknown) => String((entry as { strong?: unknown } | null)?.strong ?? '');
  const held = entries.filter((entry) => [...open].some((strong) => strongMatches(strongOf(entry), strong)));
  try {
    const { written } = await upsertGlossary(deps, entries.filter((entry) => !held.includes(entry)));
    return {
      written: written.map((entry) => `${entry.strong} ${entry.zh}`),
      held: held.length > 0 ? `${held.map(strongOf).join('、')} 的译法还没通过检查，没有写入：补交时连同定下的译法再给` : undefined,
    };
  } catch (error) {
    return { error: `术语没有写入（译文不受影响）：${(error as Error).message}` };
  }
}

// ---------------------------------------------------------------- 用词统一

export async function upsertGlossary(deps: Deps, rawEntries: unknown[]) {
  const entries = fullWidthDeep(rawEntries).map((raw, index) => {
    const parsed = GlossaryEntrySchema.omit({ version: true }).safeParse({
      senseKey: null, stem: null, frame: null, note: '', scope: 'all', level: 'preferred', lemma: '', ...(raw as object),
    });
    if (!parsed.success) {
      throw new Error(`第 ${index + 1} 条术语格式不对: ${parsed.error.message}`);
    }
    if (parsed.data.phrase && parsed.data.frame) {
      throw new Error(`第 ${index + 1} 条术语：phrase（词组）与 frame（搭配）不能同时给`);
    }
    if (parsed.data.phrase && phraseParts(parsed.data.phrase).length === 0) {
      throw new Error(`第 ${index + 1} 条术语：phrase 里没有词，写其余各词的原形，用 + 连（"עַל+לֵב"）`);
    }
    return parsed.data;
  });
  const written = await deps.store.upsertGlossary(entries);
  const phrases = written.filter((entry) => entry.phrase).map((entry) => {
    const verses = phraseVerses(deps.db, entry, (bcv) => entry.scope === 'all' || bookById(Math.floor(bcv / 1_000_000)).name === entry.scope);
    return {
      phrase: phraseLabel(entry), zh: entry.zh, verses: verses.length,
      examples: verses.slice(0, 12).map((bcv) => `${bookById(Math.floor(bcv / 1_000_000)).name} ${verseLabel(bcv)}`).join('、') || undefined,
      warning: verses.length === 0 ? '原文里一处也没找到：核对主词的 strong、各词的原形与先后次序' : undefined,
    };
  });
  return {
    written,
    phrases: phrases.length > 0 ? phrases : undefined,
    next: '已译的经文不会自动按新术语表复查：用 review_report(书卷) 列出需要改译的节',
  };
}

/** 按词查（consistency_report 给了 tokenId、strong 或 senseKey）：只返回这个词在 range 所在书卷里的各处译法与术语偏好。 */
export async function wordConsistency(deps: Deps, range: ScriptureRange | null, word: { tokenId?: string; strong?: string; senseKey?: string }) {
  let query: WordQuery;
  let label: string;
  if (word.tokenId) {
    const token = deps.db.tokensByIds([word.tokenId]).get(word.tokenId);
    if (!token) throw new Error(`找不到词 ${word.tokenId}`);
    query = { usageKey: usageKey(token) };
    label = `${token.lemma}（${word.tokenId}）`;
  } else if (word.senseKey) {
    query = { senseKey: word.senseKey };
    label = word.senseKey;
  } else {
    query = { strong: word.strong };
    label = word.strong!;
  }
  const books = range ? new Set([range.bookName]) : undefined;
  const memory = await deps.memory.build({ books });
  const preferences = await deps.store.readTermPreferences();
  const senses = wordRenderings(memory, query).map((sense) => {
    const preference = preferenceFor(memory.get(sense.stem ? `${sense.senseKey}@${sense.stem}` : sense.senseKey)!, preferences);
    return { ...sense, ...(preference ? { preferred: preference.zh, avoid: preference.avoid } : {}) };
  });
  const glossary = await deps.store.readGlossary();
  const phrases = [...new Set(senses.flatMap((sense) => phrasesWithWord(sense, glossary)))];
  return {
    scope: range ? bookById(range.bookId).name : '全部',
    word: label,
    senses,
    phrases: phrases.length > 0 ? phrases.map((entry) => ({ phrase: phraseLabel(entry), zh: entry.zh, level: entry.level, note: entry.note || undefined })) : undefined,
    note: senses.length === 0 ? '已译经文里还没有这个词的译法' : undefined,
    guidance: '同一义项内的非同义分叉才需统一；sharedWith 是同一中文词还译了哪些别的原文词（多词一译）。要统一时：replace_rendering 先预览再 apply，或 submit_translation 逐节改；定下的译法用 upsert_glossary 固化。',
  };
}

export async function consistencyReport(deps: Deps, range: ScriptureRange | null) {
  const books = range ? new Set([range.bookName]) : undefined;
  const memory = await deps.memory.build({ books });
  const report = buildConsistencyReport(memory);
  const preferences = await deps.store.readTermPreferences();
  const preferenceConflicts = [...memory.values()].flatMap((history) => {
    const preference = preferenceFor(history, preferences);
    const off = preference ? history.uses.filter((use) => use.zh !== preference.zh) : [];
    if (!preference || off.length === 0) {
      return [];
    }
    const counts = new Map<string, string[]>();
    off.forEach((use) => counts.set(use.zh, [...(counts.get(use.zh) ?? []), use.clauseKey]));
    return [{
      senseKey: history.key, strong: history.strong, lemma: history.lemma, preferred: preference.zh,
      others: [...counts].map(([zh, clauses]) => ({ zh, count: clauses.length, avoided: preference.avoid.includes(zh), examples: clauses.slice(0, 5) })),
    }];
  });
  // 按词义：去掉语法带出的字（复数「们」、完成体「了」等）再统计，实词、虚词分开（lexical-stats.ts）
  const lexical = buildLexicalReport(await collectLexicalUses(deps.store, deps.db, books));
  return {
    scope: range ? bookById(range.bookId).name : '全部',
    senses: memory.size,
    oneToMany: report.oneToMany.slice(0, 200),
    manyToOne: report.manyToOne.slice(0, 200),
    lexical: {
      counts: lexical.counts,
      content: { oneToMany: lexical.content.oneToMany.slice(0, 200), manyToOne: lexical.content.manyToOne.slice(0, 200) },
      function: { oneToMany: lexical.function.oneToMany.slice(0, 100), manyToOne: lexical.function.manyToOne.slice(0, 100) },
      grammar: lexical.grammar,
    },
    preferenceConflicts: preferenceConflicts.length > 0 ? preferenceConflicts.slice(0, 200) : undefined,
    guidance: '一词多译：先判断是否原文义项不同（senseKey 已按 Macula 义项分开，仍可能需人工再分）或合理的中文同义变化；同一义项内的非同义分叉才需统一。多词一译：虚词归并正常，实词误并要修。判定后用 upsert_glossary 固化。'
      + 'preferenceConflicts：与 terms.yaml 术语偏好不同的译法（avoided 为偏好里明确不要的）；确认要统一的，用 replace_rendering 批量替换。'
      + 'lexical：按词义统计（去掉复数「们」、完成体「了」等语法带出的字，「他们」与「他」算同一译法），content 是实词（按 senseKey），function 是虚词、代词等（按 Strong，inferred 是靠推断对上、没有 rendering 的次数），grammar 是各语法来源译成了哪些字；'
      + '一词多译以 lexical.content 为准（oneToMany 里只差语法字的分叉不用统一），虚词不强求统一。',
  };
}

// ---------------------------------------------------------------- 审校

const REVIEW_MESSAGES_PER_VERSE = 8;
const REVIEW_VERSE_LIMIT = 300;

/** 审校报告：range 给出时只审该范围，否则审 books 中的书卷（不给则全部）。 */
export async function reviewReport(deps: Deps, target: { range?: ScriptureRange; books?: Set<string> }, options: { disputes?: boolean } = {}) {
  const { range } = target;
  const disputes = await disputesEnabled(deps, options.disputes);
  const chapters = range
    ? chaptersBetween(range.startBcv, range.endBcv).map((chapter) => ({ bookName: range.bookName, chapter }))
    : listChapterDirs(deps.store, target.books);
  const glossary = await deps.store.readGlossary();
  const issues: Array<ReviewIssue & { bookName: string }> = [];
  const humanReview: HumanReviewItem[] = [];
  const retranslate: string[] = [];
  const untranslated: string[] = [];
  const legacy: string[] = [];
  const poetryHints: string[] = [];
  const poetryStale: string[] = [];
  // 整卷以上要查的词条太多，只在审一卷以内时给
  const withPreps = range !== undefined || target.books?.size === 1;
  const preps: VerbPrepCandidate[] = [];
  for (const { bookName, chapter } of chapters) {
    const keep = (bcv: number) => !range || inRange(bcv, range);
    const entities = (await deps.store.readClauseEntities(bookName, chapter)).filter((clause) => keep(parseClauseId(clause.id).bcv));
    const texts = (await deps.store.readClauseTexts(bookName, chapter)).filter((text) => keep(text.bcv));
    if (entities.length === 0 && texts.length === 0) {
      continue;
    }
    const bcvs = [...entities.map((clause) => parseClauseId(clause.id).bcv), ...texts.map((text) => text.bcv)];
    const [startBcv, endBcv] = [Math.min(...bcvs), Math.max(...bcvs)];
    const chapterTokens = deps.db.tokensInRange(startBcv, endBcv);
    const review = reviewChapter({
      bookName,
      entities,
      texts,
      tokensByVerse: groupByVerse(chapterTokens),
      glossary,
      frames: framesFor(deps, glossary, chapterTokens),
      disputes,
      paragraphs: paragraphStartsFor(deps, { isOT: bookFromBcv(startBcv) <= LAST_OT_BOOK_ID, bookId: bookFromBcv(startBcv), startBcv, endBcv }, entities),
    });
    const poetryContent = await deps.store.readPoetry(bookName, chapter);
    if (poetryContent.spans.length + poetryContent.strophes.length + poetryContent.quotes.length > 0) {
      const book = bookFromBcv(startBcv);
      const { ctx } = await chapterContext(deps, { bookId: book, bookName, isOT: book <= LAST_OT_BOOK_ID, startBcv, endBcv });
      const poetry = poetryReview(poetryContent, texts, ctx);
      review.issues.push(...poetry.issues.filter((issue) => keep(issue.bcv)).map((issue) => ({ kind: 'poetry' as const, ...issue })));
      poetryHints.push(...poetry.hints.map((hint) => `${bookName} ${hint}`));
      poetryStale.push(...poetry.stale.map((message) => `${bookName} ${chapter} 章 ${message}`));
    }
    if (withPreps && texts.length > 0) {
      preps.push(...await unlinkedPreps(deps, { id: bookFromBcv(startBcv), name: bookName }, [chapter], keep));
    }
    issues.push(...review.issues.map((issue) => ({ ...issue, bookName })));
    humanReview.push(...review.humanReview);
    retranslate.push(...verseRanges(bookName, review.issues.map((issue) => issue.bcv)));
    untranslated.push(...verseRanges(bookName, review.untranslated));
    legacy.push(...verseRanges(bookName, review.legacy));
  }

  const counts: Record<string, number> = {};
  const verses = new Map<string, { verse: string; issues: Array<{ kind: string; message: string }>; more?: number }>();
  for (const issue of issues) {
    counts[issue.kind] = (counts[issue.kind] ?? 0) + 1;
    const label = `${issue.bookName} ${verseLabel(issue.bcv)}`;
    const entry = verses.get(label) ?? { verse: label, issues: [] };
    if (entry.issues.length < REVIEW_MESSAGES_PER_VERSE) {
      entry.issues.push({ kind: issue.kind, message: issue.message });
    } else {
      entry.more = (entry.more ?? 0) + 1;
    }
    verses.set(label, entry);
  }
  humanReview.forEach((item) => { counts[item.status] = (counts[item.status] ?? 0) + 1; });
  const scope = range
    ? `${range.bookName} ${verseLabel(range.startBcv)}-${verseLabel(range.endBcv)}`
    : target.books ? [...target.books].join('、') : '全部';
  return {
    scope,
    counts,
    retranslate,
    verses: [...verses.values()].slice(0, REVIEW_VERSE_LIMIT),
    humanReview: humanReview.length > 0 ? humanReview : undefined,
    untranslated: untranslated.length > 0 ? untranslated : undefined,
    legacy: legacy.length > 0
      ? { ranges: legacy, note: '这些节的补词还以 [ ] 字符存在译文里（旧格式），请用户在 BibleSkill 目录运行 pnpm migrate:segments --workdir <工作目录> 转成补词段' }
      : undefined,
    poetry: poetryHints.length + poetryStale.length > 0
      ? {
        hints: poetryHints.length > 0 ? poetryHints.slice(0, 40) : undefined,
        stale: poetryStale.length > 0 ? poetryStale.slice(0, 40) : undefined,
        note: 'hints 只作提示（词对的译法），由用户决定；stale 是子句改过后失效的诗歌结构，要用 bible-analyze 重提这些节的 poetry',
      }
      : undefined,
    prepHints: prepHints(preps),
    style: await styleBriefing(deps, 'translate'),
    next: retranslate.length > 0
      ? 'retranslate 中的范围按 bible-translate 流程整节重提（structure 里提示没有子句分析或子句对不上的，先 analyze）；humanReview 逐条列给用户复核'
      : humanReview.length > 0
        ? '译文与当前分析、术语表一致；humanReview 逐条列给用户复核'
        : '没有需要处理的问题',
  };
}

// ---------------------------------------------------------------- 个人风格、术语偏好、规则

export async function updateStyle(deps: Deps, content: string) {
  const style = await deps.store.writeStyle(content);
  return {
    options: style.options,
    length: style.text.length,
    next: '新风格对之后的 briefing 生效；已译经文不会自动按风格改写',
  };
}

export async function updateTermPreferences(deps: Deps, rawEntries: unknown[]) {
  const entries = rawEntries.map((raw, index) => {
    const parsed = TermPreferenceSchema.safeParse(raw);
    if (!parsed.success) {
      throw new Error(`第 ${index + 1} 条术语偏好格式不对: ${parsed.error.message}`);
    }
    return parsed.data;
  });
  return {
    written: await deps.store.upsertTermPreferences(entries),
    next: '术语偏好只在 translate briefing 里提示（terms[].preference）。要强制统一，用 upsert_glossary 写成 preferred；要改已译经文，用 replace_rendering',
  };
}

export async function upsertRules(deps: Deps, rawRules: unknown[]) {
  const rules = rawRules.map((raw, index) => {
    const parsed = RuleSchema.omit({ version: true }).safeParse({ examples: [], ...(raw as object) });
    if (!parsed.success) {
      throw new Error(`第 ${index + 1} 条规则格式不对: ${parsed.error.message}`);
    }
    return { ...parsed.data, version: 0 };
  });
  return { written: await deps.store.upsertRules(rules) };
}

// ---------------------------------------------------------------- 修改历史

/** range 给出时只看该范围，否则看 books 中的书卷（不给则全部）。 */
function historyScope(deps: Deps, target: { range?: ScriptureRange; books?: Set<string> }): HistoryScope {
  const { range } = target;
  if (range) {
    return {
      chapters: chaptersBetween(range.startBcv, range.endBcv).map((chapter) => ({ bookName: range.bookName, chapter })),
      keep: (bcv) => inRange(bcv, range),
    };
  }
  return { chapters: historyChapters(deps.store, target.books), keep: () => true };
}

export async function revisionReport(deps: Deps, target: { range?: ScriptureRange; books?: Set<string> }, origins: HistoryOrigin[] = LEARN_ORIGINS) {
  const scope = historyScope(deps, target);
  const memory = await deps.memory.build({ books: target.range ? new Set([target.range.bookName]) : target.books });
  // 改动记录按 senseKey 归并，不分词干
  const current = new Map<string, RenderingUse[]>();
  for (const history of memory.values()) {
    current.set(history.key, [...(current.get(history.key) ?? []), ...history.uses]);
  }
  const report = await buildRevisionReport(deps.db, deps.store, scope, current, origins);
  return {
    origins,
    ...report,
    termPreferences: (await deps.store.readTermPreferences()).length,
    style: await styleBriefing(deps, 'full'),
    guidance: 'renderingChanges 已按原文义项归并，count 高且方向一致的是术语偏好候选；stillFrom 是当前仍用旧译法的子句。'
      + 'textChanges 只有文本：用 get_passage 看例句所在节的原文，判断改动属于哪个原文词（术语偏好）、哪种形态规律（规则）还是纯中文表达（风格）。'
      + '同一组改动方向不一、或与原文不符的，列为疑似误改，不要写入。',
  };
}

export async function replaceRendering(deps: Deps, target: { range?: ScriptureRange; books?: Set<string> }, replace: ReplaceTarget, apply: boolean) {
  if (!replace.strong && !replace.senseKey) {
    throw new Error('要给 strong 或 senseKey');
  }
  if (!replace.from || !replace.to || replace.from === replace.to) {
    throw new Error('from、to 都要给，且不能相同');
  }
  const scope = historyScope(deps, target);
  const result = await replaceRenderingIn(deps.db, deps.store, scope, replace, apply);
  return {
    ...result,
    matched: result.matched.slice(0, 300),
    more: result.matched.length > 300 ? result.matched.length - 300 : undefined,
    next: apply
      ? '已改写译文与 renderings（修改历史记为 replace）。用 review_report 复查'
      : '这是预览（dry-run）。确认后加 apply: true 再调一次；skipped 中的子句要人工改',
  };
}
