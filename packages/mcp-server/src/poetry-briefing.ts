/**
 * briefing 里的诗歌部分、poetry 的提交，以及新约引用旧约时的旧约参照（otSource）。
 */
import {
  DEVICE_LABELS,
  POETRY_INDICATORS,
  STROPHE_KIND_LABELS,
  STROPHE_PATTERN_LABELS,
  WORD_PAIR_LABELS,
  acrosticLetters,
  chapterFromBcv,
  clauseWords,
  colaById,
  colonSeeds,
  formattedMarkup,
  fullWidthDeep,
  innerBreaks,
  isContentWord,
  isPsalmTitle,
  memberBcv,
  parseClauseId,
  parseScriptureRange,
  parseTokenRange,
  patternSummary,
  poetryGenre,
  repeatCandidates,
  strophePattern,
  type ClauseEntity,
  type ClauseText,
  type PoetryContent,
  type ScriptureRange,
  type Token,
} from '@bs/core';
import { chaptersBetween } from './args.js';
import { checkPoetryContent, mergePoetry, parallelPairs, parsePoetry, renderedZh, splitSpansByChapter, type PoetryCtx } from './poetry-check.js';
import type { Deps } from './service.js';

function verseLabel(bcv: number): string {
  return `${chapterFromBcv(bcv)}:${bcv % 1000}`;
}

/** 去掉希伯来文的重音符号（留元音），briefing 里读着清楚。 */
function plain(surface: string): string {
  return surface.normalize('NFD').replace(/[֑-ֽ֯]/g, '').normalize('NFC');
}

function wordsText(tokens: Array<Pick<Token, 'surface' | 'after'>>): string {
  return tokens.map((token) => plain(token.surface) + token.after.replace('׀', '')).join('').trim();
}

function groupByVerse(tokens: Token[]): Map<number, Token[]> {
  const map = new Map<number, Token[]>();
  for (const token of tokens) {
    map.set(token.bcv, [...(map.get(token.bcv) ?? []), token]);
  }
  return map;
}

/** 本次范围涉及各章的诗歌内容（合在一起）与经文、子句。 */
export async function chapterContext(deps: Deps, range: ScriptureRange) {
  const chapters = chaptersBetween(range.startBcv, range.endBcv);
  const merged: PoetryContent = { spans: [], breaks: [], strophes: [], stanzas: [], devices: [], chiasms: [], quotes: [] };
  const clauses: ClauseEntity[] = [];
  for (const chapter of chapters) {
    const file = await deps.store.readPoetry(range.bookName, chapter);
    for (const key of Object.keys(merged) as Array<keyof PoetryContent>) {
      (merged[key] as unknown[]).push(...(file[key] as unknown[]));
    }
    clauses.push(...await deps.store.readClauseEntities(range.bookName, chapter));
  }
  const first = range.bookId * 1_000_000 + chapters[0] * 1000;
  const last = range.bookId * 1_000_000 + chapters.at(-1)! * 1000 + 999;
  const ctx: PoetryCtx = { verses: groupByVerse(deps.db.tokensInRange(first, last)), clauses };
  return { content: merged, ctx, chapters };
}

/** 一段节号的体裁：连续同体裁的合成一段，如 [{ verses: '1:1-6', genre: 'poetry' }]。 */
function genreRuns(bcvs: number[]): Array<{ verses: string; genre: string }> {
  const runs: Array<{ first: number; last: number; genre: string }> = [];
  for (const bcv of bcvs) {
    const genre = isPsalmTitle(bcv) ? 'title' : poetryGenre(bcv) ?? 'prose';
    const previous = runs.at(-1);
    if (previous && previous.genre === genre) {
      previous.last = bcv;
    } else {
      runs.push({ first: bcv, last: bcv, genre });
    }
  }
  return runs.map((run) => ({ verses: run.first === run.last ? verseLabel(run.first) : `${verseLabel(run.first)}-${verseLabel(run.last)}`, genre: run.genre }));
}

// ---------------------------------------------------------------- analyze

/** 本范围已存的诗歌结构（只留涉及本范围的项），重新分析时参考。 */
function existingFor(content: PoetryContent, bcvs: Set<number>): Partial<PoetryContent> | undefined {
  const touches = (item: unknown) => (JSON.stringify(item).match(/\d{8}/g) ?? []).some((digits) => bcvs.has(Number(digits)));
  const result: Partial<PoetryContent> = {};
  for (const key of Object.keys(content) as Array<keyof PoetryContent>) {
    const items = (content[key] as unknown[]).filter(touches);
    if (items.length > 0) {
      (result as Record<string, unknown[]>)[key] = items;
    }
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

export async function analysisPoetryBriefing(deps: Deps, range: ScriptureRange, verses: Map<number, Token[]>) {
  const bcvs = [...verses.keys()];
  const { content } = await chapterContext(deps, range);
  const existing = existingFor(content, new Set(bcvs));
  if (!range.isOT) {
    return {
      rhetoric: '新约不切诗行。颂歌、对仗、首语重复、交错等修辞结构以子句为单位标在 poetry.strophes（members 是子句 id）；引用、暗引旧约的子句标在 poetry.quotes。没有就不交 poetry。规则见 references/poetry-genre.md 的「新约」。',
      existing,
    };
  }
  const genres = genreRuns(bcvs);
  if (!genres.some((run) => run.genre === 'poetry' || run.genre === 'check') && !existing) {
    return undefined;
  }
  const seedLines = ['verse\tbreaks\tlines'];
  for (const [bcv, tokens] of verses) {
    const genre = poetryGenre(bcv);
    if (!genre) {
      continue;
    }
    const ends = colonSeeds(tokens);
    const breaks = innerBreaks(ends, tokens, [{ first: tokens[0].id, last: tokens.at(-1)!.id }]);
    const lines: string[] = [];
    let start = 0;
    for (const end of ends) {
      const index = tokens.findIndex((token) => token.id === end);
      lines.push(wordsText(tokens.slice(start, index + 1)));
      start = index + 1;
    }
    seedLines.push(`${verseLabel(bcv)}\t${breaks.join(' ')}\t${lines.join(' ‖ ')}`);
  }
  const acrostic = acrosticLetters(verses, { spans: [], breaks: [] });
  const isContent = (token: { morph?: string; strong?: string }) => isContentWord(token.morph ?? '', token.strong ?? '');
  const repeats = bcvs.length >= 4 ? repeatCandidates(verses, isContent) : [];
  return {
    genre: genres,
    genreNote: 'poetry 确定是诗；check 可能有诗（先知书、传道书），按 indicators 判断；title 是诗篇标题，按散文切分、不切诗行；prose 按散文。'
      + '是诗的部分在 poetry.spans 标出范围（首词—末词，可跨节；诗前引出它的叙事如「摩西……唱歌说」留在范围外）。规则见 references/poetry-genre.md。',
    indicators: genres.some((run) => run.genre === 'check') ? POETRY_INDICATORS : undefined,
    colonSeeds: seedLines.length > 1 ? seedLines.join('\n') : undefined,
    colonSeedNote: seedLines.length > 1 ? '按马所拉重音给的诗行种子（第二意见）：breaks 是节内断点（行末词 id），节末不用写。同意就把 breaks 原样放进 poetry.breaks；按句法与平行调整时直接改。' : undefined,
    acrostic: acrostic.size > 0 ? [...acrostic].map(([key, letter]) => `${key.includes('.') ? key : verseLabel(Number(key))} ${letter}`).join('，') : undefined,
    repeatCandidates: repeats.length > 0 ? repeats : undefined,
    existing,
  };
}

/** 提交里的 poetry：按章合并、校验，通过的整章写入。返回写入的章与错误。 */
export async function submitPoetry(deps: Deps, range: ScriptureRange, raw: unknown) {
  let incoming: PoetryContent;
  try {
    incoming = parsePoetry(raw);
  } catch (error) {
    return { written: false, errors: [(error as Error).message] };
  }
  const { ctx, chapters } = await chapterContext(deps, range);
  incoming = { ...fullWidthDeep(incoming), spans: splitSpansByChapter(incoming.spans, ctx.verses) };
  const errors: string[] = [];
  const crossing = [...incoming.strophes.map((item) => item.members), ...incoming.stanzas.map((item) => [item.first, item.last])]
    .filter((ids) => new Set(ids.map((id) => chapterFromBcv(memberBcv(id)))).size > 1);
  if (crossing.length > 0) {
    errors.push(`诗歌结构按章存，联（strophes）、诗节（stanzas）不能跨章，按章拆成两条：${crossing.map((ids) => `${ids[0]}…${ids.at(-1)}`).join('、')}`);
  }
  const outside = [...incoming.spans.map((span) => span.first), ...incoming.breaks].filter((id) => {
    const bcv = Number(id.slice(1, 9));
    return bcv < range.startBcv || bcv > range.endBcv;
  });
  if (outside.length > 0) {
    errors.push(`spans、breaks 只能落在本次 range 内（${outside.slice(0, 3).join('、')}）`);
  }
  const chapterOfItem = (item: unknown) => {
    const match = JSON.stringify(item).match(/\b[on](\d{8})|\b(\d{8,})(\.\d+|[a-z]+)/);
    const bcv = match ? Number(match[1] ?? memberBcv(`${match[2]}${match[3]}`)) : range.startBcv;
    return chapterFromBcv(bcv);
  };
  const perChapter = new Map<number, PoetryContent>();
  for (const chapter of chapters) {
    const of = <T>(items: T[]) => items.filter((item) => chapterOfItem(item) === chapter);
    perChapter.set(chapter, {
      spans: of(incoming.spans), breaks: of(incoming.breaks), strophes: of(incoming.strophes), stanzas: of(incoming.stanzas),
      devices: of(incoming.devices), chiasms: of(incoming.chiasms), quotes: of(incoming.quotes),
    });
  }
  const merged = new Map<number, PoetryContent>();
  for (const chapter of chapters) {
    const rangeVerses = new Set([...ctx.verses.keys()].filter((bcv) => bcv >= range.startBcv && bcv <= range.endBcv && chapterFromBcv(bcv) === chapter));
    const next = mergePoetry(await deps.store.readPoetry(range.bookName, chapter), perChapter.get(chapter)!, rangeVerses);
    errors.push(...checkPoetryContent(next, ctx, rangeVerses).errors);
    merged.set(chapter, next);
  }
  if (errors.length > 0) {
    return { written: false, errors };
  }
  for (const [chapter, content] of merged) {
    await deps.store.writePoetry(range.bookName, chapter, content);
  }
  return { written: true, errors: [] };
}

// ---------------------------------------------------------------- translate

export async function translationPoetryBriefing(deps: Deps, range: ScriptureRange, clauses: ClauseEntity[], existingTexts: ClauseText[]) {
  const { content, ctx } = await chapterContext(deps, range);
  const inRange = (bcv: number) => bcv >= range.startBcv && bcv <= range.endBcv;
  const cola = colaById(content, ctx.verses);
  const wordOf = new Map([...ctx.verses.values()].flat().map((token) => [token.id, token]));
  const zh = renderedZh(existingTexts, ctx.verses);

  // 每个子句覆盖几行：自身的词里有几个行末（最后一个词除外）
  const lineEnds = new Set([...cola.values()].map((colon) => colon.words.at(-1)!));
  const perClause = new Map<string, { lines: number; breakAfter: string[] }>();
  const own = clauseWords(clauses, [...ctx.verses.values()].flat());
  for (const clause of clauses) {
    const words = (own.get(clause.id) ?? []).map((token) => token.id);
    const breaks = words.slice(0, -1).filter((id) => lineEnds.has(id));
    if (breaks.length > 0 && inRange(parseClauseId(clause.id).bcv)) {
      perClause.set(clause.id, { lines: breaks.length + 1, breakAfter: breaks.map((id) => `${id} ${plain(wordOf.get(id)?.surface ?? '')}`) });
    }
  }

  const memberText = (id: string) => {
    const words = cola.get(id)?.words ?? (() => {
      const clause = ctx.clauses.find((item) => item.id === id);
      return clause ? [...(ctx.verses.get(parseClauseId(id).bcv) ?? [])].filter((token) => token.id >= clause.firstWordId && token.id <= clause.lastWordId).map((token) => token.id) : [];
    })();
    return { words, text: wordsText(words.map((word) => wordOf.get(word)!).filter(Boolean)) };
  };
  const rangeText = (range: string) => {
    const [first, last] = parseTokenRange(range);
    const tokens = [...wordOf.values()].filter((token) => token.id >= first && token.id <= last);
    const rendered = [...new Set(tokens.map((token) => zh.get(token.id)).filter(Boolean))];
    return `${wordsText(tokens)}${rendered.length > 0 ? `（已译“${rendered.join('')}”）` : ''}`;
  };

  const strophes = content.strophes
    .filter((strophe) => strophe.members.some((id) => inRange(memberBcv(id))))
    .map((strophe) => {
      const members = strophe.members.map((id) => ({ id, ...memberText(id) }));
      const pattern = strophePattern(members.map((member) => ({ id: member.id, words: member.words })), strophe.links);
      const labelOf = (range: string) => {
        const [first] = parseTokenRange(range);
        return pattern.slots.find((slot) => slot.words.includes(first))?.label ?? '';
      };
      return {
        members: members.map((member) => `${member.id} ${member.text}`),
        pattern: [patternSummary(pattern), strophe.pattern ? STROPHE_PATTERN_LABELS[strophe.pattern] : null, strophe.kind ? STROPHE_KIND_LABELS[strophe.kind] : null].filter(Boolean).join('；') || undefined,
        links: strophe.links.length > 0
          ? strophe.links.map((link) => `${labelOf(link.a)} ${rangeText(link.a)} ↔ ${labelOf(link.b)} ${rangeText(link.b)}（${WORD_PAIR_LABELS[link.kind]}${link.ballast ? '，补偿成分' : ''}）`)
          : undefined,
        intro: strophe.intro ? `${rangeText(strophe.intro)}：引子，在平行之外` : undefined,
        note: strophe.note,
      };
    });

  const touches = (ids: string[]) => ids.some((id) => inRange(memberBcv(id)));
  const stanzas = content.stanzas.filter((stanza) => touches([stanza.first, stanza.last]))
    .map((stanza) => `${stanza.first}—${stanza.last}${stanza.title ? ` ${stanza.title}` : ''}`);
  const devices = content.devices.filter((device) => device.ranges.some((item) => inRange(Number(item.slice(1, 9)))))
    .map((device) => `${DEVICE_LABELS[device.kind]}：${device.ranges.map(rangeText).join(' / ')}${device.note ? `（${device.note}）` : ''}`);
  const chiasms = content.chiasms.filter((chiasm) => chiasm.elements.some((element) => inRange(/^[on]/.test(element.range) ? Number(element.range.slice(1, 9)) : memberBcv(element.range))))
    .map((chiasm) => `${chiasm.elements.map((element) => `${element.label} ${element.range}`).join(' · ')}${chiasm.note ? `（${chiasm.note}）` : ''}`);

  // 判据 C：平行的相邻两句不能合并，先列出来（只有旧约有诗行）
  const noMerge = !range.isOT ? [] : [...ctx.verses].filter(([bcv]) => inRange(bcv)).flatMap(([bcv, tokens]) => {
    const chains = parallelPairs(clauses.filter((clause) => parseClauseId(clause.id).bcv === bcv), tokens, content);
    return chains.length > 0 ? [`${verseLabel(bcv)} ${chains.join(' ')}`] : [];
  });

  const otSource = await quoteSources(deps, content, clauses, inRange);
  if (perClause.size === 0 && strophes.length === 0 && stanzas.length === 0 && devices.length === 0 && chiasms.length === 0 && !otSource) {
    return { perClause, block: undefined };
  }
  return {
    perClause,
    block: {
      note: '诗歌与修辞结构，按 references/poetry-genre.md 的「翻译」保留：一诗行一中文行（子句的 lines），平行行用相同的中文句式，词对按类型处理。'
        + (range.isOT ? '第 1–3 档系统会校验诗行数与判据 C。' : ''),
      noMerge: noMerge.length > 0 ? `用 | 隔开的相邻子句是平行的诗行，不能合并（第 1–3 档会退回）：${noMerge.join('、')}` : undefined,
      strophes: strophes.length > 0 ? strophes : undefined,
      stanzas: stanzas.length > 0 ? stanzas : undefined,
      devices: devices.length > 0 ? devices : undefined,
      chiasms: chiasms.length > 0 ? chiasms : undefined,
      otSource,
    },
  };
}

/** 新约引用、暗引旧约的子句：旧约原文、工作目录已有的旧约译文、LXX（配置了扩展时点名让模型取）。 */
async function quoteSources(deps: Deps, content: PoetryContent, clauses: ClauseEntity[], inRange: (bcv: number) => boolean) {
  const quotes = content.quotes.filter((quote) => quote.clauses.split('-').some((id) => clauses.some((clause) => clause.id === id) && inRange(parseClauseId(id).bcv)));
  if (quotes.length === 0) {
    return undefined;
  }
  return Promise.all(quotes.map(async (quote) => {
    let ot: ScriptureRange;
    try {
      ot = parseScriptureRange(quote.ot);
    } catch {
      return { clauses: quote.clauses, ot: quote.ot, kind: quote.kind, error: '出处解析不了' };
    }
    const verses = groupByVerse(deps.db.tokensInRange(ot.startBcv, ot.endBcv));
    const source = [...verses].map(([bcv, tokens]) => `${verseLabel(bcv)} ${wordsText(tokens)}`);
    const translated: string[] = [];
    for (const chapter of chaptersBetween(ot.startBcv, ot.endBcv)) {
      const texts = (await deps.store.readClauseTexts(ot.bookName, chapter)).filter((text) => text.bcv >= ot.startBcv && text.bcv <= ot.endBcv && text.translationSpan > 0);
      const byVerse = new Map<number, string[]>();
      texts.forEach((text) => byVerse.set(text.bcv, [...(byVerse.get(text.bcv) ?? []), formattedMarkup(text.formatted)]));
      byVerse.forEach((lines, bcv) => translated.push(`${verseLabel(bcv)} ${lines.join('\n')}`));
    }
    const lxx = deps.lxx
      ? `调用 ${deps.lxx.server} 服务器的 ${deps.lxx.tool}，参数 ${JSON.stringify({ range: quote.ot, ...deps.lxx.args })}，取七十士译本对照。`
      : undefined;
    return {
      clauses: quote.clauses,
      ot: quote.ot,
      kind: quote.kind,
      note: quote.note,
      source: source.length > 0 ? source : undefined,
      translation: translated.length > 0 ? translated : undefined,
      translationNote: translated.length > 0 ? undefined : '工作目录还没有这段旧约的译文',
      lxx,
    };
  }));
}
