/**
 * 用词统一：译法记忆（从工作文件的 renderings 实时汇总）、提交检查、一致性报告。
 *
 * 归并键 senseKey = 扩展 Strong + Macula 义项（见 core/schemas.ts senseKey()）；旧约动词再按词干分开
 * （usageKey：`H3179|…@piel`），Piel 只和 Piel 比，同根异词干同译另有提醒。
 * 只对**单个实词**的 rendering 做统一检查；短语整体译法（tokens 为范围且含多个实词）
 * 记在复合键下，只供参考。
 */
import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import {
  frameMatches,
  frameParts,
  isContentWord,
  listBooks,
  normalizeSenseKey,
  parseTokenRange,
  senseKey,
  renderingKey,
  renderingReason,
  verbStem,
  type BibleDb,
  type ClauseText,
  type GlossaryEntry,
  type Rendering,
  type Token,
  type WorkFileStore,
} from '@bs/core';
import { checkPhrases } from './phrase-check.js';

export type RenderingUse = { zh: string; clauseKey: string; note?: string; /** 旧约动词的被动形（isPassiveVerb）。 */ passive?: boolean };

export type SenseHistory = {
  /** senseKey（不含词干）。 */
  key: string;
  /** 旧约动词的词干（qal、piel…）；其余为 undefined。 */
  stem?: string;
  strong: string;
  lemma: string;
  glossEn: string;
  /** 该义项首见词的 morph，供撞名检查判断专名、数词。 */
  morph?: string;
  uses: RenderingUse[];
};

/** 键为 usageKey(token)。 */
export type RenderingMemory = Map<string, SenseHistory>;

export function tokenSenseKey(token: Token): string {
  return senseKey(token.strong, token.sense);
}

/** 译法记忆的归并键：senseKey，旧约动词再加词干（`H3179|…@piel`）。 */
export function usageKey(token: Pick<Token, 'strong' | 'sense' | 'morph'>): string {
  const stem = verbStem(token.morph);
  const key = senseKey(token.strong, token.sense);
  return stem ? `${key}@${stem}` : key;
}

/** 把一批 (词, 译法) 记进译法记忆。 */
export function addUses(memory: RenderingMemory, uses: Iterable<{ token: Token; use: RenderingUse }>): RenderingMemory {
  for (const { token, use } of uses) {
    const key = usageKey(token);
    const entry = memory.get(key) ?? {
      key: tokenSenseKey(token), stem: verbStem(token.morph) ?? undefined, strong: token.strong, lemma: token.lemma, glossEn: token.glossEn, morph: token.morph, uses: [],
    };
    entry.uses.push(isPassiveVerb(token.morph) ? { ...use, passive: true } : use);
    memory.set(key, entry);
  }
  return memory;
}

/** 一批子句译文里的单实词译法（提交检查时，同批里别的子句也算“本段”）。 */
export function textUses(texts: Array<Pick<ClauseText, 'bcv' | 'sub' | 'renderings'>>, tokensOf: (bcv: number) => Token[]): Array<{ token: Token; use: RenderingUse }> {
  const uses: Array<{ token: Token; use: RenderingUse }> = [];
  for (const text of texts) {
    const ordered = tokensOf(text.bcv);
    for (const rendering of text.renderings) {
      const token = singleContentToken(rendering, ordered);
      if (token) {
        uses.push({ token, use: { zh: renderingKey(rendering.zh), clauseKey: `${text.bcv}${text.sub}`, note: renderingReason(rendering) } });
      }
    }
  }
  return uses;
}

/** rendering 覆盖的主干词（按 id 区间从给定有序词表里取）。 */
export function tokensOfRendering(rendering: Pick<Rendering, 'tokens'>, ordered: Token[]): Token[] {
  const [first, last] = parseTokenRange(rendering.tokens);
  return ordered.filter((token) => token.id >= first && token.id <= last);
}

/** 单实词 rendering → 该词；否则 null（短语或纯虚词）。 */
export function singleContentToken(rendering: Pick<Rendering, 'tokens'>, ordered: Token[]): Token | null {
  const content = tokensOfRendering(rendering, ordered).filter((token) => isContentWord(token.morph, token.strong));
  return content.length === 1 ? content[0] : null;
}

/** 工作目录里已有的章目录（<书名>/chNN），按书卷顺序。 */
export function listChapterDirs(store: WorkFileStore, bookFilter?: Set<string>): Array<{ bookName: string; chapter: number; dir: string }> {
  const result: Array<{ bookName: string; chapter: number; dir: string }> = [];
  for (const book of listBooks()) {
    if (bookFilter && !bookFilter.has(book.name)) {
      continue;
    }
    const bookDir = path.join(store.projectRoot, book.name);
    let entries: string[];
    try {
      entries = readdirSync(bookDir);
    } catch {
      continue;
    }
    for (const entry of entries) {
      const match = entry.match(/^ch(\d+)$/);
      if (match) {
        result.push({ bookName: book.name, chapter: Number(match[1]), dir: path.join(bookDir, entry) });
      }
    }
  }
  return result;
}

type CacheEntry = { mtimeMs: number; uses: Array<{ token: Token; use: RenderingUse }> };

/**
 * 按章缓存的译法记忆。每章以 clauses.json 的 mtime 判断是否失效；
 * 汇总时可排除正在重提的节（它们的旧译法不应算作"既有译法"）。
 */
export class RenderingMemoryIndex {
  private readonly cache = new Map<string, CacheEntry>();

  constructor(private readonly store: WorkFileStore, private readonly db: BibleDb) {}

  private chapterFiles(bookFilter?: Set<string>): Array<{ bookName: string; chapter: number; file: string }> {
    return listChapterDirs(this.store, bookFilter).map((item) => ({ ...item, file: path.join(item.dir, 'clauses.json') }));
  }

  private async chapterUses(bookName: string, chapter: number, file: string): Promise<CacheEntry['uses']> {
    let mtimeMs: number;
    try {
      mtimeMs = statSync(file).mtimeMs;
    } catch {
      return [];
    }
    const cached = this.cache.get(file);
    if (cached && cached.mtimeMs === mtimeMs) {
      return cached.uses;
    }
    const texts = await this.store.readClauseTexts(bookName, chapter);
    const tokensByVerse = new Map<number, Token[]>();
    const uses = textUses(texts, (bcv) => {
      if (!tokensByVerse.has(bcv)) tokensByVerse.set(bcv, this.db.tokensInRange(bcv, bcv));
      return tokensByVerse.get(bcv)!;
    });
    this.cache.set(file, { mtimeMs, uses });
    return uses;
  }

  async build(options: { books?: Set<string>; excludeVerses?: Set<number> } = {}): Promise<RenderingMemory> {
    const memory: RenderingMemory = new Map();
    for (const { bookName, chapter, file } of this.chapterFiles(options.books)) {
      const uses = await this.chapterUses(bookName, chapter, file);
      addUses(memory, options.excludeVerses ? uses.filter(({ token }) => !options.excludeVerses!.has(token.bcv)) : uses);
    }
    return memory;
  }
}

/** zh → 次数，按次数降序。 */
export function renderingDistribution(history: SenseHistory | undefined): Array<{ zh: string; count: number; examples: string[] }> {
  if (!history) {
    return [];
  }
  const groups = new Map<string, string[]>();
  for (const use of history.uses) {
    const list = groups.get(use.zh) ?? [];
    list.push(use.clauseKey);
    groups.set(use.zh, list);
  }
  return [...groups]
    .map(([zh, keys]) => ({ zh, count: keys.length, examples: keys.slice(0, 3) }))
    .sort((a, b) => b.count - a.count);
}

/** strong 去掉末尾的区分字母（H7225G → H7225），按词查时不同后缀算同一个词。 */
const strongBase = (strong: string) => strong.replace(/(?<=\d)[A-Za-z]$/, '').toUpperCase();

export type WordQuery = { senseKey?: string; strong?: string; usageKey?: string };

/**
 * 一个词的各处译法（consistency_report 按词查）：只列这个词各义项的全部译法与子句，
 * 以及每种译法还被哪些别的原文词用着（多词一译），不拉整卷报告。
 */
export function wordRenderings(memory: RenderingMemory, query: WordQuery) {
  const matches = [...memory].filter(([memoryKey, history]) => (query.usageKey ? memoryKey === query.usageKey
    : query.senseKey ? history.key === query.senseKey
      : query.strong ? strongBase(history.strong) === strongBase(query.strong) : false));
  const mine = new Set(matches.map(([memoryKey]) => memoryKey));
  return matches.map(([memoryKey, history]) => {
    const groups = new Map<string, string[]>();
    for (const use of history.uses) groups.set(use.zh, [...(groups.get(use.zh) ?? []), use.clauseKey]);
    const renderings = [...groups].sort((a, b) => b[1].length - a[1].length).map(([zh, clauses]) => {
      const others = zh === '∅' ? [] : [...memory]
        .filter(([key, other]) => !mine.has(key) && other.uses.some((use) => use.zh === zh))
        .map(([, other]) => ({ senseKey: other.key, stem: other.stem, lemma: other.lemma, glossEn: other.glossEn, count: other.uses.filter((use) => use.zh === zh).length }))
        .sort((a, b) => b.count - a.count);
      return {
        zh, count: clauses.length, clauses: clauses.slice(0, 40),
        ...(others.length > 0 ? { sharedWith: others.slice(0, 5), sharedTotal: others.length } : {}),
      };
    });
    return { senseKey: history.key, stem: history.stem, strong: history.strong, lemma: history.lemma, glossEn: history.glossEn, total: history.uses.length, renderings };
  });
}

/** 对某词生效的术语条目：搭配条目优先，其次词干条目、义项条目、书卷范围。 */
export function glossaryFor(token: Token, bookName: string, glossary: GlossaryEntry[], frame?: readonly string[]): GlossaryEntry | undefined {
  const key = tokenSenseKey(token);
  const candidates = glossaryCandidates(token, bookName, glossary)
    .filter((entry) => !entry.frame || (frame !== undefined && frameMatches(entry.frame, frame)));
  // 搭配条目（frame 对上的）优先，搭配项越多越优先；其次词干条目、义项条目、书卷范围
  const rank = (entry: GlossaryEntry) => (entry.frame ? 10 + frameParts(entry.frame).length : 0) + (entry.stem ? 4 : 0)
    + (entry.senseKey && normalizeSenseKey(entry.senseKey) === key ? 2 : 0) + (entry.scope === bookName ? 1 : 0);
  return candidates.sort((a, b) => rank(b) - rank(a))[0];
}

/** 对这个词（Strong、义项、词干、书卷）适用的全部条目，含各搭配的；词组条目不算（见 phrase-check.ts）。 */
export function glossaryCandidates(token: Token, bookName: string, glossary: GlossaryEntry[]): GlossaryEntry[] {
  const key = tokenSenseKey(token);
  const stem = verbStem(token.morph);
  return glossary.filter((entry) =>
    entry.strong === token.strong && !entry.phrase
    && (entry.senseKey === null || normalizeSenseKey(entry.senseKey) === key)
    && (!entry.stem || entry.stem === stem)
    && (entry.scope === 'all' || entry.scope === bookName));
}

/** 短语译法（几个词合译）里有没有这个词的译法：按「…」分开的几段依次出现即可（「算…为」配「算他为义」）。 */
export function phraseContains(phraseZh: string, zh: string): boolean {
  let at = 0;
  for (const piece of zh.split('…').filter(Boolean)) {
    const found = phraseZh.indexOf(piece, at);
    if (found < 0) return false;
    at = found + piece.length;
  }
  return true;
}


// ---------------------------------------------------------------- 撞名（多词一译）

type LexemeInfo = { strong: string; lemma: string; morph?: string; glossEn?: string };

/** Strong 去掉扩展字母（H0310A → H0310），同一词条的变体不算撞名。 */
function baseStrong(strong: string): string {
  return strong.replace(/^([HGA]\d+).*$/, '$1');
}

/** 系动词 הָיָה / εἰμί、γίνομαι 随句式译成“是、有、在、成为”，不算撞名。 */
const LIGHT_VERBS = new Set(['H1961', 'G1510', 'G1096']);

const NUMBER_GLOSS = /\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|myriad|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)(fold|s)?\b/i;

/**
 * 数词与系动词：数目或句式所致（一千 / 二千、第七 / 七；是 / 在 / 成为）。
 * 本库的 HAc / HAo 也标在 אַחַר、עוֹד、בֵּין、נֶגֶד、מְאֹד 等副词、介词上，所以旧约数词还要英文释义是数目。
 */
function isNumeralOrLightVerb(info: LexemeInfo): boolean {
  const morph = info.morph ?? '';
  if (LIGHT_VERBS.has(baseStrong(info.strong)) || /^N-NUI|^A-NUI/.test(morph)) {
    return true;
  }
  return /^[HA]A[co]/.test(morph) && NUMBER_GLOSS.test(info.glossEn ?? '');
}

/** 专名、数词、系动词：同译是音译、数目相同或句式所致，不算撞名。 */
function isNameOrNumeral(info: LexemeInfo): boolean {
  return isNumeralOrLightVerb(info) || /^[HA]Np/.test(info.morph ?? '') || /^N-PRI/.test(info.morph ?? '');
}

/** 词根骨架：希伯来文去点符、终形归一、去弱辅音 אהוי；希腊文去重音、小写。 */
function lemmaCore(lemma: string): string {
  const plain = lemma.normalize('NFD').replace(/[\u0300-\u036f\u0591-\u05c7]/g, '');
  if (/[\u05d0-\u05ea]/.test(plain)) {
    const finals: Record<string, string> = { 'ך': 'כ', 'ם': 'מ', 'ן': 'נ', 'ף': 'פ', 'ץ': 'צ' };
    return [...plain].map((ch) => finals[ch] ?? ch).filter((ch) => /[\u05d0-\u05ea]/.test(ch) && !'אהוי'.includes(ch)).join('');
  }
  return plain.toLowerCase().replace(/[^a-zα-ω]/g, '');
}

/** 希腊文复合词的介词前缀（含省音、同化形式），长的在前。 */
const GREEK_PREFIXES = [
  'υπερ', 'περι', 'παρα', 'κατα', 'μετα', 'αντι', 'προς', 'απο', 'ανα', 'δια', 'επι', 'υπο', 'συν', 'συμ', 'συγ', 'συλ', 'εις', 'προ',
  'παρ', 'κατ', 'καθ', 'μετ', 'μεθ', 'αντ', 'ανθ', 'απ', 'αφ', 'αν', 'δι', 'επ', 'εφ', 'υπ', 'υφ', 'εκ', 'εξ', 'εν', 'εμ', 'εγ',
];

/** 去掉介词前缀后的词干（最多两层：ἐπισυνάγω → συνάγω → ἄγω），剩下不足 4 个字母时不再去。 */
function greekStem(core: string): string {
  let stem = core;
  for (let depth = 0; depth < 2; depth += 1) {
    const prefix = GREEK_PREFIXES.find((item) => stem.startsWith(item) && stem.length - item.length >= 4);
    if (!prefix) break;
    stem = stem.slice(prefix.length);
  }
  return stem;
}

/**
 * 同根词（如 בָּרַךְ / בְּרָכָה、מוּת / מָוֶת、שָׁמַר / מִשְׁמֶרֶת）：词根骨架相同，或较短的（至少两个辅音）连续出现在较长的里；
 * 希腊文按前 4 个字母，复合词先去掉介词前缀（βάλλω / ἐπιβάλλω、δέχομαι / παραδέχομαι）。
 */
export function sameRoot(a: string, b: string): boolean {
  const x = lemmaCore(a);
  const y = lemmaCore(b);
  if (!x || !y) {
    return false;
  }
  if (x === y) {
    return true;
  }
  if (/[a-zα-ω]/.test(x + y)) {
    const same = (a: string, b: string) => a.length >= 4 && b.length >= 4 && a.slice(0, 4) === b.slice(0, 4);
    // 只比原形或都去净前缀的词干；半去的（συγκαταβαίνω → καταβαίνω）会和别的复合词前缀撞上
    return same(x, y) || same(greekStem(x), greekStem(y));
  }
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.length >= 2 && long.includes(short);
}

/** 两个原文词同译一个中文词是否算撞名。 */
export function isCollision(a: LexemeInfo, b: LexemeInfo): boolean {
  // 希伯来文（含亚兰文）与希腊文各自统一，跨语言同译不算
  if (baseStrong(a.strong) === baseStrong(b.strong) || (a.strong.charAt(0) === 'G') !== (b.strong.charAt(0) === 'G')) {
    return false;
  }
  if (isNameOrNumeral(a) || isNameOrNumeral(b)) {
    return false;
  }
  return !sameRoot(a.lemma, b.lemma);
}

/** 中文译法 → 用它的各义项。 */
function zhOwners(memory: RenderingMemory): Map<string, Array<{ history: SenseHistory; count: number; examples: string[] }>> {
  const owners = new Map<string, Array<{ history: SenseHistory; count: number; examples: string[] }>>();
  for (const history of memory.values()) {
    for (const item of renderingDistribution(history)) {
      const list = owners.get(item.zh) ?? [];
      list.push({ history, count: item.count, examples: item.examples });
      owners.set(item.zh, list);
    }
  }
  return owners;
}

/**
 * 不改变词义的附加成分：开头的被动 / 使动标记（Niphal、Hiphil 与 Qal 同义项）与介词「在」，
 * 结尾的方位词、体貌助词与趋向补语「来 / 去」（天上 / 天、心中 / 心、坐下 / 坐、远处 / 远、在旁边 / 旁边、赶出去 / 赶出）。
 */
const AFFIX_PREFIX = /^[被使叫让在](?=.)/;
const AFFIX_SUFFIX = /(?<=.)[上中下里处边了着过来去]$/;

function renderingCore(zh: string): string {
  return zh.replace(AFFIX_PREFIX, '').replace(AFFIX_SUFFIX, '');
}

/** 两个译法算不算同一个：相同，或去掉上面的附加成分后相同。「大地 / 地」「进去 / 进入」仍算不同。 */
export function sameRendering(a: string, b: string): boolean {
  return a === b || renderingCore(a) === renderingCore(b);
}

export type ConsistencyIssue = {
  tokenId: string;
  surface: string;
  senseKey: string;
  zh: string;
  severity: 'error' | 'warning';
  message: string;
};

/** 检查一条子句译文的 renderings 是否符合术语表与既有译法。warning 在没有 note 时同样拦下。 */
export function checkRenderings(
  text: Pick<ClauseText, 'renderings'> & Partial<Pick<ClauseText, 'formatted'>>,
  ordered: Token[],
  bookName: string,
  glossary: GlossaryEntry[],
  memory: RenderingMemory,
  /** 动词的搭配（BibleDb.clauseFrames）；不给时搭配条目不生效。 */
  frames?: Map<string, string[]>,
  /** 同批提交的子句译法（textUses → addUses），查同根异词干同译时与 memory 一起看。 */
  batch?: RenderingMemory,
): ConsistencyIssue[] {
  // 词组条目（惯用语）先查：管到的词不再逐个按单词的条目与既有译法查
  const { issues, covered } = checkPhrases(text, ordered, bookName, glossary);
  let owners: ReturnType<typeof zhOwners> | undefined;
  const frameLabel = (entry: GlossaryEntry) => (entry.frame ? `（搭配 ${entry.frame}）` : '');
  for (const rendering of text.renderings) {
    const token = singleContentToken(rendering, ordered);
    if (token && covered.has(token.id)) continue;
    if (!token) {
      // 几个词合译的短语：里面的动词有对上的搭配条目时，短语译法里要有那个译法（搭配条目常常就是为动词 + 介词合译定的）
      const zh = renderingKey(rendering.zh);
      for (const inner of tokensOfRendering(rendering, ordered)) {
        const entry = frames?.has(inner.id) && !covered.has(inner.id) ? glossaryFor(inner, bookName, glossary, frames.get(inner.id)) : undefined;
        if (!entry?.frame || phraseContains(zh, entry.zh)) continue;
        if (entry.level === 'preferred' && renderingReason(rendering)) continue;
        issues.push({
          tokenId: inner.id, surface: inner.surface, senseKey: tokenSenseKey(inner), zh,
          severity: entry.level === 'locked' ? 'error' : 'warning',
          message: entry.level === 'locked'
            ? `术语表锁定这个搭配（${entry.frame}）译为「${entry.zh}」，短语里要有它`
            : `术语表这个搭配（${entry.frame}）默认译为「${entry.zh}」；若此处确需不同，在该 rendering 写 log 说明理由`,
        });
      }
      continue;
    }
    const key = tokenSenseKey(token);
    // 「受…苦」与「受苦」算同一译法
    const zh = renderingKey(rendering.zh);
    const base = { tokenId: token.id, surface: token.surface, senseKey: key, zh: zh };
    const entry = glossaryFor(token, bookName, glossary, frames?.get(token.id));
    // 条目的译法也按「…」分段归一（「算…为」与「算为」同）
    const wanted = entry ? renderingKey(entry.zh) : undefined;
    if (entry?.level === 'locked' && wanted !== zh) {
      issues.push({ ...base, severity: 'error', message: `术语表锁定${frameLabel(entry)}译为「${entry.zh}」` });
      continue;
    }
    if (renderingReason(rendering)) {
      continue;
    }
    if (entry?.level === 'preferred' && wanted !== zh) {
      issues.push({ ...base, severity: 'warning', message: `术语表${frameLabel(entry)}默认译为「${entry.zh}」；若此处确需不同（比如这个介词短语是时间、处所状语，不是动词带的），在该 rendering 写 log 说明理由` });
      continue;
    }
    // 不译（∅）不算既有译法；数词、系动词不查一词多译
    const distribution = renderingDistribution(memory.get(usageKey(token))).filter((item) => item.zh !== '∅');
    if (!entry && zh !== '∅' && !isNumeralOrLightVerb(token) && distribution.length > 0 && !distribution.some((item) => sameRendering(item.zh, zh))) {
      const summary = distribution.slice(0, 3).map((item) => `「${item.zh}」×${item.count}（${item.examples.join(',')}）`).join('、');
      issues.push({ ...base, severity: 'warning', message: `同一义项既有译法为 ${summary}；统一用既有译法，或在 log 说明为何不同` });
      continue;
    }
    // 同根异词干同译：附近几节里同一个词的别的词干也译成这个词。术语表为这个词干定的译法不查
    const stem = verbStem(token.morph);
    if (stem && zh !== '∅' && !(entry?.stem && wanted === zh) && !isNumeralOrLightVerb(token)) {
      const others = otherStemUses(token, stem, zh, [memory, batch]);
      if (others.length > 0) {
        const summary = others.slice(0, 3).map((item) => `${item.stem}（${item.clauses.join(',')}）`).join('、');
        issues.push({
          ...base, severity: 'warning',
          message: `本处是 ${stem}，附近同词根的 ${summary} 也译「${zh}」；不同词干按各自词义用中文分开（使动、被动、加强等），词典把两者当同义时也用近义的两个词区分，或在 log 写明词干与为何同译`,
        });
        continue;
      }
    }
    // 撞名：这个中文词已经用来译别的原文词。术语表明定此译法的算认可，不查
    // 不定式独立格译成“必定 / 确实”等副词，是句式不是词义
    if (wanted === zh || zh === '∅' || /^HV.a/.test(token.morph)) {
      continue;
    }
    // 这个词本来就这样译的，撞名是旧账，交给一致性报告统一处理；只查新用上的译法
    if (distribution.some((item) => sameRendering(item.zh, zh))) {
      continue;
    }
    owners ??= zhOwners(memory);
    const clashes = (owners.get(zh) ?? []).filter((owner) => owner.history.key !== key && isCollision(token, owner.history));
    if (clashes.length > 0) {
      const summary = clashes.slice(0, 3).map((owner) => `${owner.history.lemma}（${owner.history.strong}）×${owner.count}（${owner.examples.join(',')}）`).join('、');
      issues.push({ ...base, severity: 'warning', message: `「${zh}」已用来译 ${summary}；不同的原文词默认用不同的中文词：换一个词，或在 log 说明为何同译` });
    }
  }
  return issues;
}

/** 每个词最多提醒几种撞名的译法（语境简义的在前）。 */
const TAKEN_LIMIT = 4;

/**
 * 预先提醒撞名（checkRenderings 的最后一项）：给一个词可能的几种译法，返回其中已用来译别的原文词的，如「城＝קִרְיָה」。
 * 这个词自己已用过的译法不算，与提交时的检查一致。
 */
export function takenRenderings(memory: RenderingMemory): (token: Token, candidates: string[]) => string | undefined {
  const owners = zhOwners(memory);
  return (token, candidates) => {
    if (/^HV.a/.test(token.morph)) return undefined;
    const key = tokenSenseKey(token);
    const own = renderingDistribution(memory.get(usageKey(token)));
    const hits = [...new Set(candidates.map(renderingKey))].filter((zh) => !own.some((item) => sameRendering(item.zh, zh))).flatMap((zh) => {
      const lemmas = new Set((owners.get(zh) ?? []).filter((owner) => owner.history.key !== key && isCollision(token, owner.history)).map((owner) => owner.history.lemma));
      return lemmas.size > 0 ? [`${zh}＝${[...lemmas].slice(0, 3).join('、')}`] : [];
    });
    return hits.length > 0 ? hits.slice(0, TAKEN_LIMIT).join('；') : undefined;
  };
}

/** 同章前后几节内算“附近”。 */
const NEARBY_VERSES = 5;

/** 被动词干（Niphal 多作被动，一并算）。 */
const PASSIVE_STEMS = new Set(['niphal', 'pual', 'hophal', 'qal passive', 'polal', 'pulal', 'polpal', 'hothpaal', 'peil', 'hithpeel', 'ithpaal', 'hithpaal', 'ithpeel', 'hephal', 'ittaphal']);

/** 被动形：被动词干或被动分词（`HVqs…` בָּרוּךְ）。 */
export function isPassiveVerb(morph: string): boolean {
  return PASSIVE_STEMS.has(verbStem(morph) ?? '') || /^[HA]V\ws/.test(morph);
}

/** 本库对 חוה 时标 Hithpael、时标 Hishtaphel，是同一个词干。 */
function sameStem(a: string, b: string): boolean {
  const norm = (stem: string) => (stem === 'hishtaphel' ? 'hithpael' : stem);
  return norm(a) === norm(b);
}

/**
 * 附近（同章前后 NEARBY_VERSES 节）同一词（Strong）别的词干、译法完全相同（「使…交配」与「交配」算不同）的用处，按词干分组。
 * 一主动一被动的不算：被动靠「被」字（常在 rendering 外）或分词形式区分（创 42:25 Hiphil、42:28 Hophal 都译「归还」；
 * 24:31 Qal 被动分词 בָּרוּךְ 与 24:35 Piel בֵּרַךְ 都译「祝福」）。两个都是被动的照查（30:41 Pual 与 30:42 Qal 被动分词）。
 */
function otherStemUses(token: Token, stem: string, zh: string, memories: Array<RenderingMemory | undefined>): Array<{ stem: string; clauses: string[] }> {
  const groups = new Map<string, Set<string>>();
  const chapter = Math.floor(token.bcv / 1000);
  for (const memory of memories) {
    for (const history of memory?.values() ?? []) {
      if (!history.stem || sameStem(history.stem, stem) || baseStrong(history.strong) !== baseStrong(token.strong)) continue;
      for (const use of history.uses) {
        const bcv = Number.parseInt(use.clauseKey, 10);
        if (use.zh !== zh || use.note || (use.passive ?? false) !== isPassiveVerb(token.morph) || Math.floor(bcv / 1000) !== chapter || Math.abs(bcv - token.bcv) > NEARBY_VERSES) continue;
        groups.set(history.stem, (groups.get(history.stem) ?? new Set()).add(use.clauseKey));
      }
    }
  }
  return [...groups].map(([name, clauses]) => ({ stem: name, clauses: [...clauses].sort() }));
}

export type ConsistencyReport = {
  oneToMany: Array<{ senseKey: string; stem?: string; strong: string; lemma: string; glossEn: string; renderings: ReturnType<typeof renderingDistribution> }>;
  manyToOne: Array<{ zh: string; senses: Array<{ senseKey: string; stem?: string; lemma: string; glossEn: string; count: number }> }>;
};

/**
 * 一词多译：同一 senseKey（旧约动词同一词干）下多个 zh。
 * 多词一译（撞名）：同一 zh 落在不同原文词上；同一词条的义项、同根词、专名、数词不算（见 isCollision）。
 */
export function buildConsistencyReport(memory: RenderingMemory): ConsistencyReport {
  const oneToMany: ConsistencyReport['oneToMany'] = [];
  const byZh = new Map<string, Map<string, { senseKey: string; stem?: string; strong: string; lemma: string; glossEn: string; morph?: string; count: number }>>();
  for (const [memoryKey, history] of memory) {
    const distribution = renderingDistribution(history);
    if (distribution.length > 1) {
      oneToMany.push({ senseKey: history.key, stem: history.stem, strong: history.strong, lemma: history.lemma, glossEn: history.glossEn, renderings: distribution });
    }
    for (const item of distribution) {
      if (item.zh === '∅') {
        continue;
      }
      const senses = byZh.get(item.zh) ?? new Map();
      senses.set(memoryKey, { senseKey: history.key, stem: history.stem, strong: history.strong, lemma: history.lemma, glossEn: history.glossEn, morph: history.morph, count: item.count });
      byZh.set(item.zh, senses);
    }
  }
  const manyToOne: ConsistencyReport['manyToOne'] = [];
  for (const [zh, senses] of byZh) {
    const list = [...senses.values()];
    if (list.some((a, i) => list.slice(i + 1).some((b) => isCollision(a, b)))) {
      manyToOne.push({ zh, senses: list.map(({ strong: _strong, morph: _morph, ...rest }) => rest) });
    }
  }
  oneToMany.sort((a, b) => b.renderings.reduce((sum, item) => sum + item.count, 0) - a.renderings.reduce((sum, item) => sum + item.count, 0));
  manyToOne.sort((a, b) => b.senses.length - a.senses.length);
  return { oneToMany, manyToOne };
}
