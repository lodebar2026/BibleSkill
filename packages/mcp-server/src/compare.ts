/**
 * 对照纠错：拿参照项目（逐子句的译文与子句分析）和指定译本（整节译文）查本项目译文的错。
 *
 * - build_comparison_briefing：原文、本项目的子句与译文、参照项目的译文、机械比出来的结构差异与用词候选（core structure-diff / rendering-diff）、各译本；
 * - submit_comparison：模型判定后的差异清单，按节校验后写进每章 comparison.json（对照过就有记录，没差异时 items 为空）；
 * - comparison_report：列出待处理的差异与要重做的范围；
 * - set_comparison_status：人确认后标 accepted / dismissed。
 *
 * 只列重要差异：连词、虚字、近义词、语序、档位造成的直译意译之别都不报（prompts/compare-task.md）；校验另外挡掉只差虚字的用词条目。
 */
import {
  COMPARISON_KINDS,
  COMPARISON_REDO,
  COMPARISON_SEVERITIES,
  COMPARISON_STATUSES,
  COMPARISON_VERDICTS,
  bookById,
  chapterFromBcv,
  clauseWords,
  comparisonKey,
  diffRenderings,
  diffStructure,
  embedSlots,
  formattedMarkup,
  parseClauseId,
  readReferenceRange,
  referenceIdMapper,
  trivialRenderingDiff,
  type ClauseEntity,
  type ClauseText,
  type ComparisonItem,
  type ComparisonStatus,
  type ComparisonVerse,
  type ReferenceChapterData,
  type ReferenceProject,
  type ScriptureRange,
  type Token,
} from '@bs/core';
import { chaptersBetween } from './args.js';
import { listChapterDirs } from './consistency.js';
import { verseRanges } from './review.js';
import { approachBriefing, inRange, rangeTokens, tokenColumns, tokenText, tokensTsv, verseLabel, type Deps } from './service.js';

/** 一次 briefing 取各译本时同时发出的请求数（外站逐节抓取，不宜太多）。 */
const VERSION_CONCURRENCY = 4;

type Sources = { projects: ReferenceProject[]; versions: string[] };

/** 本次用哪些参照：参数给了就按参数（名字要在配置里），否则用配置里的全部。 */
function pickSources(deps: Deps, wanted?: { projects?: string[]; versions?: string[] }): Sources {
  const configured = deps.reference ?? { projects: [], versions: [] };
  const projects = wanted?.projects?.length
    ? wanted.projects.map((name) => {
      const project = configured.projects.find((item) => item.name === name);
      if (!project) {
        throw new Error(`没有名为 ${name} 的参照项目；config.json 的 reference.projects 里有：${configured.projects.map((item) => item.name).join('、') || '（无）'}`);
      }
      return project;
    })
    : configured.projects;
  const versions = wanted?.versions ?? configured.versions;
  if (projects.length === 0 && versions.length === 0) {
    throw new Error('没有配置对照的参照：在 ext.json 里加 reference（projects 参照项目目录、versions 译本代码），重跑 install.sh；或调用时给 versions');
  }
  if (versions.length > 0 && !deps.comparisonLookup) {
    throw new Error('给了要比较的译本，但没有配置译本对照工具（ext.json 的 comparison）');
  }
  return { projects, versions };
}

async function chapterData(deps: Deps, range: ScriptureRange) {
  const chapters = chaptersBetween(range.startBcv, range.endBcv);
  const entities: ClauseEntity[] = [];
  const texts: ClauseText[] = [];
  for (const chapter of chapters) {
    entities.push(...(await deps.store.readClauseEntities(range.bookName, chapter)).filter((clause) => inRange(parseClauseId(clause.id).bcv, range)));
    texts.push(...(await deps.store.readClauseTexts(range.bookName, chapter)).filter((text) => inRange(text.bcv, range)));
  }
  return { entities, texts };
}

async function readProjects(deps: Deps, range: ScriptureRange, projects: ReferenceProject[]): Promise<Map<string, ReferenceChapterData>> {
  const mapId = referenceIdMapper(deps.db);
  const result = new Map<string, ReferenceChapterData>();
  for (const project of projects) {
    result.set(project.name, await readReferenceRange(project.root, range.bookName, range.startBcv, range.endBcv, mapId));
  }
  return result;
}

async function mapLimit<T, R>(items: T[], limit: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await run(items[index]);
    }
  }));
  return results;
}

/** 各节的指定译本；取不到的记在 missing。 */
async function readVersions(deps: Deps, bcvs: number[], versions: string[]) {
  const wanted = new Set(versions);
  const byVerse = new Map<number, Record<string, string>>();
  const missing = new Set<string>();
  await mapLimit(bcvs, VERSION_CONCURRENCY, async (bcv) => {
    let entries: Awaited<ReturnType<NonNullable<Deps['comparisonLookup']>>> = [];
    try {
      entries = await deps.comparisonLookup!(bcv);
    } catch {
      entries = [];
    }
    const found: Record<string, string> = {};
    for (const entry of entries) {
      if (wanted.has(entry.version) && !entry.error && entry.text.trim()) {
        found[entry.version] = entry.text.trim();
      }
    }
    versions.filter((version) => !found[version]).forEach((version) => missing.add(`${version} ${verseLabel(bcv)}`));
    byVerse.set(bcv, found);
  });
  return { byVerse, missing: [...missing] };
}

/** 本项目的子句：原文（嵌入子句写成 ⟨id⟩）、母句、译文（并入前句的写明）。 */
function ourClauseLines(entities: ClauseEntity[], texts: ClauseText[], tokens: Token[]) {
  const own = clauseWords(entities, tokens);
  const textOf = new Map(texts.map((text) => [`${text.bcv}${text.sub}`, text]));
  return entities.map((clause) => {
    const words = own.get(clause.id) ?? [];
    const pieces = words.map((token) => tokenText(token) + token.after);
    for (const { at, clauseIds } of embedSlots(clause, entities, words).reverse()) {
      pieces.splice(at, 0, `⟨${clauseIds.join(' ')}⟩ `);
    }
    const text = textOf.get(clause.id);
    return {
      id: clause.id,
      parentId: clause.parentId ?? undefined,
      type: clause.type || undefined,
      source: pieces.join('').trim(),
      zh: !text ? '（未译）' : text.translationSpan === 0 ? '（并入前一句合译）' : formattedMarkup(text.formatted),
    };
  });
}

export async function buildComparisonBriefing(deps: Deps, range: ScriptureRange, wanted?: { projects?: string[]; versions?: string[] }) {
  const sources = pickSources(deps, wanted);
  const verses = rangeTokens(deps, range);
  const { entities, texts } = await chapterData(deps, range);
  const translated = [...verses.keys()].filter((bcv) => texts.some((text) => text.bcv === bcv));
  const untranslated = [...verses.keys()].filter((bcv) => !translated.includes(bcv));
  if (translated.length === 0) {
    throw new Error(`${range.bookName} ${verseLabel(range.startBcv)}-${verseLabel(range.endBcv)} 还没有译文，先 analyze、translate`);
  }
  const allTokens = [...verses.values()].flat();
  const projects = await readProjects(deps, range, sources.projects);
  const versionData = sources.versions.length > 0 ? await readVersions(deps, translated, sources.versions) : undefined;

  const structure: Array<Record<string, unknown>> = [];
  const lexical: string[] = ['verse\tclause\ttokens\tlemma\tgloss\tsource\tours\ttheirs'];
  const tokenById = new Map(allTokens.map((token) => [token.id, token]));
  const projectNotes: Record<string, string> = {};
  for (const [name, data] of projects) {
    for (const diff of diffStructure(allTokens.filter((token) => translated.includes(token.bcv)), entities, data.clauses)) {
      structure.push({ verse: verseLabel(diff.bcv), source: name, kind: diff.kind, clauses: diff.clauses, ours: diff.ours, theirs: diff.theirs });
    }
    for (const candidate of diffRenderings(texts.filter((text) => translated.includes(text.bcv)), data.words)) {
      const first = tokenById.get(candidate.tokens.split('-')[0]);
      lexical.push([verseLabel(candidate.bcv), candidate.clauseId, candidate.tokens, first?.lemma ?? '', first?.glossEn ?? '', name, candidate.ours, candidate.theirs].join('\t'));
    }
    const covered = new Set(data.texts.map((text) => text.bcv));
    const absent = translated.filter((bcv) => !covered.has(bcv));
    const notes: string[] = [];
    if (absent.length > 0) notes.push(`没有这些节的译文：${absent.map(verseLabel).join(', ')}`);
    if (data.clauses.length === 0) notes.push('没有子句分析，只比译文');
    if (data.words.length === 0) notes.push('没有词级对齐，没有用词候选');
    if (data.unmapped.length > 0) notes.push(`${data.unmapped.length} 个词 id 对不上本库，相关子句不比结构`);
    if (notes.length > 0) projectNotes[name] = notes.join('；');
  }

  const previous = await previousItems(deps, range);
  const verseBlocks = translated.map((bcv) => {
    const theirs: Record<string, string> = {};
    for (const [name, data] of projects) {
      const rows = data.texts.filter((text) => text.bcv === bcv && text.span > 0);
      if (rows.length > 0) theirs[name] = rows.map((row) => row.text).join(' ');
    }
    return {
      verse: verseLabel(bcv),
      clauses: ourClauseLines(entities.filter((clause) => parseClauseId(clause.id).bcv === bcv), texts, verses.get(bcv) ?? []),
      theirs: Object.keys(theirs).length > 0 ? theirs : undefined,
      versions: versionData?.byVerse.get(bcv) && Object.keys(versionData.byVerse.get(bcv)!).length > 0 ? versionData.byVerse.get(bcv) : undefined,
      dismissed: previous.get(bcv),
    };
  });

  const sourceNames = [...sources.projects.map((project) => project.name), ...sources.versions];
  return {
    task: 'compare',
    range: `${range.bookName} ${verseLabel(translated[0])}-${verseLabel(translated.at(-1)!)}`,
    rules: 'references/compare-task.md',
    approach: await approachBriefing(deps),
    sources: {
      projects: sources.projects.map((project) => ({ name: project.name, label: project.label, note: projectNotes[project.name] })),
      versions: sources.versions.length > 0 ? sources.versions : undefined,
      missingVersions: versionData?.missing.length ? versionData.missing : undefined,
    },
    verses: verseBlocks,
    structure: structure.length > 0 ? structure : undefined,
    lexical: lexical.length > 1 ? lexical.join('\n') : undefined,
    tokens: tokensTsv(new Map([...verses].filter(([bcv]) => translated.includes(bcv))), tokenColumns(deps, 'compare')),
    untranslated: untranslated.length > 0 ? untranslated.map(verseLabel) : undefined,
    submit: `submit_comparison：range 同本次，sources 写 ${JSON.stringify(sourceNames)}（实际用到的），items（JSON 数组）每条 {clauseId?（本项目子句 id）, verse?（没有 clauseId 时写「章:节」）, kind: ${COMPARISON_KINDS.join('|')}, severity: major|minor, source（参照名或译本代码）, ours, theirs, tokens?（原文词 id 或 id-id）, verdict: ${COMPARISON_VERDICTS.join('|')}, reason, fix?, redo?: translate|analyze}。`
      + 'verdict 为 ours-wrong 时必须写 fix 与 redo。没有重要差异的节不写条目，也照样算对照过。dismissed 里是用户已判定不改的，不再报。',
  };
}

/** 以前对照时用户标了「不改」的差异，briefing 里给出，免得再报。 */
async function previousItems(deps: Deps, range: ScriptureRange): Promise<Map<number, string[]>> {
  const result = new Map<number, string[]>();
  for (const chapter of chaptersBetween(range.startBcv, range.endBcv)) {
    for (const verse of await deps.store.readComparison(range.bookName, chapter)) {
      const dismissed = verse.items.filter((item) => item.status === 'dismissed')
        .map((item) => `${item.kind} ${item.source}：${item.ours} / ${item.theirs}${item.note ? `（${item.note}）` : ''}`);
      if (inRange(verse.bcv, range) && dismissed.length > 0) {
        result.set(verse.bcv, dismissed);
      }
    }
  }
  return result;
}

// ---------------------------------------------------------------- 提交

/** 只是连词、虚词的换用（和 / 并且、就 / 便）：不报。 */
const CONNECTIVE_ONLY = /^[和与及并且而又就便乃于是但却然因为所以故此则也了着的地得之所]+$/;

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T | undefined {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? value as T : undefined;
}

export async function submitComparison(deps: Deps, range: ScriptureRange, rawItems: unknown[], rawSources?: string[]) {
  const verses = rangeTokens(deps, range);
  const { entities, texts } = await chapterData(deps, range);
  const translated = new Set([...verses.keys()].filter((bcv) => texts.some((text) => text.bcv === bcv)));
  const configured = deps.reference ?? { projects: [], versions: [] };
  const known = new Set([...configured.projects.map((project) => project.name), ...configured.versions, ...(rawSources ?? [])]);
  const sources = rawSources?.length ? rawSources : [...configured.projects.map((project) => project.name), ...configured.versions];
  const clauseIds = new Set(entities.map((clause) => clause.id));
  const chapterOf = (verse: string) => {
    const match = /^(\d+):(\d+)$/.exec(verse.trim());
    return match ? range.startBcv - (range.startBcv % 1_000_000) + Number(match[1]) * 1000 + Number(match[2]) : undefined;
  };

  const errors = new Map<number, string[]>();
  const general: string[] = [];
  const byVerse = new Map<number, Array<Omit<ComparisonItem, 'id'>>>();
  const seen = new Set<string>();
  rawItems.forEach((raw, index) => {
    const label = `第 ${index + 1} 条`;
    if (!raw || typeof raw !== 'object') {
      general.push(`${label} 不是对象`);
      return;
    }
    const item = raw as Record<string, unknown>;
    const clauseId = str(item.clauseId);
    let bcv: number | undefined;
    let sub: string | undefined;
    if (clauseId) {
      if (!clauseIds.has(clauseId)) {
        general.push(`${label}：clauseId ${clauseId} 不是本范围的子句`);
        return;
      }
      ({ bcv, sub } = parseClauseId(clauseId));
    } else {
      bcv = typeof item.bcv === 'number' ? item.bcv : str(item.verse) ? chapterOf(str(item.verse)!) : undefined;
    }
    if (bcv === undefined || !inRange(bcv, range) || !verses.has(bcv)) {
      general.push(`${label}：要写 clauseId，或写本范围内的 verse（章:节）`);
      return;
    }
    const messages: string[] = [];
    const kind = oneOf(item.kind, COMPARISON_KINDS);
    const severity = oneOf(item.severity, COMPARISON_SEVERITIES);
    const verdict = oneOf(item.verdict, COMPARISON_VERDICTS);
    const redo = item.redo === null || item.redo === undefined || item.redo === 'null' || item.redo === '' ? null : oneOf(item.redo, COMPARISON_REDO);
    const source = str(item.source);
    const ours = typeof item.ours === 'string' ? item.ours.trim() : '';
    const theirs = typeof item.theirs === 'string' ? item.theirs.trim() : '';
    const reason = str(item.reason);
    const fix = str(item.fix);
    const tokens = str(item.tokens);
    if (!kind) messages.push(`${label}：kind 应为 ${COMPARISON_KINDS.join(' / ')}`);
    if (!severity) messages.push(`${label}：severity 应为 major / minor`);
    if (!verdict) messages.push(`${label}：verdict 应为 ${COMPARISON_VERDICTS.join(' / ')}`);
    if (redo === undefined) messages.push(`${label}：redo 应为 translate / analyze 或不写`);
    if (!source || !known.has(source)) messages.push(`${label}：source 应为 ${[...known].join(' / ')} 之一`);
    if (!reason) messages.push(`${label}：缺 reason（依据原文说明哪边对、为什么）`);
    if (!ours && !theirs) messages.push(`${label}：ours、theirs 至少写一个（漏译、增译的一边可以空）`);
    if (verdict === 'ours-wrong' && (!fix || !redo)) messages.push(`${label}：判本项目错（ours-wrong）要写 fix（怎么改）和 redo（translate 重译 / analyze 重做分析）`);
    if (tokens) {
      const ids = tokens.split('-');
      const verseIds = new Set((verses.get(bcv) ?? []).map((token) => token.id));
      if (ids.length > 2 || !ids.every((id) => verseIds.has(id))) messages.push(`${label}：tokens ${tokens} 不是 ${verseLabel(bcv)} 的词 id（或 id-id）`);
    }
    if (kind === 'lexical' && ours && theirs && (trivialRenderingDiff(ours, theirs) || (CONNECTIVE_ONLY.test(ours) && CONNECTIVE_ONLY.test(theirs)))) {
      messages.push(`${label}：「${ours}」与「${theirs}」只差虚字、连词或互相包含，不算重要差异，删掉这条`);
    }
    if (messages.length > 0) {
      errors.set(bcv, [...(errors.get(bcv) ?? []), ...messages]);
      return;
    }
    const record: Omit<ComparisonItem, 'id'> = {
      sub, kind: kind!, severity: severity!, source: source!, ours, theirs, tokens, verdict: verdict!, reason: reason!, fix, redo: redo ?? null, status: 'open',
    };
    const key = `${bcv}|${comparisonKey(record)}`;
    if (seen.has(key)) {
      errors.set(bcv, [...(errors.get(bcv) ?? []), `${label}：与前面一条重复（同一子句、类型、来源、对方译文）`]);
      return;
    }
    seen.add(key);
    byVerse.set(bcv, [...(byVerse.get(bcv) ?? []), record]);
  });
  if (general.length > 0) {
    return { written: [], errors: general, next: '按 errors 改好后整批重提（range 不变）' };
  }

  const at = new Date().toISOString();
  const written: string[] = [];
  const byChapter = new Map<number, ComparisonVerse[]>();
  for (const bcv of translated) {
    if (errors.has(bcv)) continue;
    const items = (byVerse.get(bcv) ?? []).map((item, index) => ({ id: `${bcv}-${index + 1}`, ...item }));
    const chapter = chapterFromBcv(bcv);
    byChapter.set(chapter, [...(byChapter.get(chapter) ?? []), { bcv, at, sources, items, version: 0 }]);
    written.push(verseLabel(bcv));
  }
  for (const [chapter, rows] of byChapter) {
    await deps.store.replaceComparisonVerses(range.bookName, chapter, rows);
  }
  const failed = [...errors.keys()].sort((a, b) => a - b);
  return {
    written,
    errors: failed.length > 0 ? Object.fromEntries(failed.map((bcv) => [verseLabel(bcv), errors.get(bcv)])) : undefined,
    next: failed.length > 0
      ? `这些节没写入：${failed.map(verseLabel).join(', ')}。全部改好后把这几节的条目一次重提（range 可只给这几节）`
      : '已写入。调 comparison_report 取清单向用户汇报',
  };
}

// ---------------------------------------------------------------- 报告与状态

type Target = { range?: ScriptureRange; books?: Set<string> };

function chaptersOf(deps: Deps, target: Target) {
  return target.range
    ? chaptersBetween(target.range.startBcv, target.range.endBcv).map((chapter) => ({ bookName: target.range!.bookName, chapter }))
    : listChapterDirs(deps.store, target.books);
}

export async function comparisonReport(deps: Deps, target: Target, options: { all?: boolean } = {}) {
  const counts: Record<string, number> = {};
  const items: Array<Record<string, unknown>> = [];
  const redo = { translate: new Map<string, number[]>(), analyze: new Map<string, number[]>() };
  const compared: string[] = [];
  for (const { bookName, chapter } of chaptersOf(deps, target)) {
    const verses = (await deps.store.readComparison(bookName, chapter)).filter((verse) => !target.range || inRange(verse.bcv, target.range));
    compared.push(...verseRanges(bookName, verses.map((verse) => verse.bcv)));
    for (const verse of verses) {
      for (const item of verse.items) {
        counts[item.status] = (counts[item.status] ?? 0) + 1;
        if (item.status === 'open') {
          counts[`${item.kind}`] = (counts[`${item.kind}`] ?? 0) + 1;
        }
        if (item.status !== 'open' && !options.all) continue;
        if (item.status === 'open' && item.verdict === 'ours-wrong' && item.redo) {
          redo[item.redo].set(bookName, [...(redo[item.redo].get(bookName) ?? []), verse.bcv]);
        }
        items.push({
          id: item.id, verse: `${bookName} ${verseLabel(verse.bcv)}${item.sub ?? ''}`, kind: item.kind, severity: item.severity, source: item.source,
          ours: item.ours, theirs: item.theirs, verdict: item.verdict, reason: item.reason, fix: item.fix, redo: item.redo ?? undefined,
          status: options.all ? item.status : undefined, note: item.note,
        });
      }
    }
  }
  const severityRank = (item: Record<string, unknown>) => (item.severity === 'major' ? 0 : 1);
  items.sort((a, b) => severityRank(a) - severityRank(b));
  const ranges = (map: Map<string, number[]>) => [...map].flatMap(([bookName, bcvs]) => verseRanges(bookName, bcvs));
  return {
    compared,
    counts,
    items,
    redo: {
      analyze: ranges(redo.analyze),
      translate: ranges(redo.translate),
    },
    next: items.length === 0
      ? '没有待处理的差异'
      : '按 severity、kind 分组列给用户，ours-wrong 的写出改法；用户确认后：redo.analyze 的范围先按 bible-analyze 重做再重译，redo.translate 的按 bible-translate 重译；改完用 set_comparison_status 标 accepted，用户判定不改的标 dismissed',
  };
}

export async function setComparisonStatus(deps: Deps, ids: string[], status: string, note?: string) {
  const value = oneOf(status, COMPARISON_STATUSES);
  if (!value) {
    throw new Error(`status 应为 ${COMPARISON_STATUSES.join(' / ')}`);
  }
  if (ids.length === 0) {
    throw new Error('缺少 ids：comparison_report 里各条的 id（如 16001003-2）');
  }
  const byChapter = new Map<string, string[]>();
  for (const id of ids) {
    const match = /^(\d+)-\d+$/.exec(id);
    if (!match) {
      throw new Error(`id 格式不对：${id}（应为 <bcv>-<序号>）`);
    }
    const bcv = Number(match[1]);
    const key = `${Math.floor(bcv / 1_000_000)}|${chapterFromBcv(bcv)}`;
    byChapter.set(key, [...(byChapter.get(key) ?? []), id]);
  }
  const changed: string[] = [];
  for (const [key, list] of byChapter) {
    const [book, chapter] = key.split('|').map(Number);
    changed.push(...await deps.store.setComparisonStatus(bookById(book).name, chapter, list, value as ComparisonStatus, note));
  }
  const missing = ids.filter((id) => !changed.includes(id));
  return { changed, missing: missing.length > 0 ? missing : undefined };
}
