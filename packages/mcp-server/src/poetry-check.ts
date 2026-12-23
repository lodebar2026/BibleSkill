/**
 * 诗歌结构（poetry.json）的校验与合并，以及译文按诗行的检查（诗行保留、判据 C）。
 *
 * 提交 poetry 时整段替换：本次 range 内的节，原有的诗行与结构项（联、诗节、手法、交错、引用）去掉，换成提交的。
 * 只提交 clauses、不带 poetry 时 poetry.json 不动；子句改了以后失效的项由 stalePoetry 报出（审校、结构图都用它）。
 */
import {
  PoetryContentSchema,
  bookFromBcv,
  canEndColon,
  chapterFromBcv,
  clauseWords,
  colaById,
  isOldTestamentBook,
  memberBcv,
  parseClauseId,
  parseColonId,
  parseMemberRange,
  parseScriptureRange,
  parseTokenRange,
  isMeaningBased,
  segmentsText,
  type ClauseEntity,
  type ClauseText,
  type Colon,
  type PoetryContent,
  type Token,
} from '@bs/core';
import { z } from 'zod';

export type PoetryCtx = {
  /** 涉及各章的全部经文（按节）。 */
  verses: Map<number, Token[]>;
  /** 涉及各章的全部子句（提交后的状态）。 */
  clauses: ClauseEntity[];
};

function verseLabel(bcv: number): string {
  return `${chapterFromBcv(bcv)}:${bcv % 1000}`;
}

type MemberIndex = { cola: Map<string, Colon>; clauses: Map<string, ClauseEntity>; words: (id: string) => string[] | undefined };

function memberIndex(content: Pick<PoetryContent, 'spans' | 'breaks'>, ctx: PoetryCtx): MemberIndex {
  const colonMap = colaById(content, ctx.verses);
  const clauseMap = new Map(ctx.clauses.map((clause) => [clause.id, clause]));
  return {
    cola: colonMap,
    clauses: clauseMap,
    words(id) {
      const colon = colonMap.get(id);
      if (colon) {
        return colon.words;
      }
      const clause = clauseMap.get(id);
      if (!clause) {
        return undefined;
      }
      const tokens = ctx.verses.get(parseClauseId(clause.id).bcv) ?? [];
      return tokens.filter((token) => token.id >= clause.firstWordId && token.id <= clause.lastWordId).map((token) => token.id);
    },
  };
}

/** 一项结构涉及哪些节（用来判断是否落在本次 range 里）。 */
function itemVerses(item: unknown): number[] {
  const ids = JSON.stringify(item).match(/\b([on]\d{11,12}|\d{7,}(\.\d+|[a-z]+)?)\b/g) ?? [];
  return ids.flatMap((id) => {
    if (/^[on]/.test(id)) {
      const bcv = Number(id.slice(1, 9));
      return [bcv];
    }
    return /^\d{8,}/.test(id) ? [memberBcv(id)] : [];
  });
}

/** 成员先后：先比节，再比行号或子句字母。 */
function compareMembers(a: string, b: string): number {
  const ca = parseColonId(a);
  const cb = parseColonId(b);
  return (memberBcv(a) - memberBcv(b))
    || (ca && cb ? ca.index - cb.index : a.replace(/^\d+/, '').localeCompare(b.replace(/^\d+/, '')));
}

function isQuoteRef(text: string): boolean {
  try {
    const range = parseScriptureRange(text);
    return isOldTestamentBook(range.bookId);
  } catch {
    return false;
  }
}

export type PoetryCheck = { errors: string[] };

/** 校验一份（合并后的）诗歌内容；touched 给出时只查涉及这些节的项。 */
export function checkPoetryContent(content: PoetryContent, ctx: PoetryCtx, touched?: Set<number>): PoetryCheck {
  const errors: string[] = [];
  const relevant = (item: unknown) => !touched || (typeof item === 'string' ? [Number(item.slice(1, 9))] : itemVerses(item)).some((bcv) => touched.has(bcv));

  const findToken = (id: string) => ctx.verses.get(Number(id.slice(1, 9)))?.find((token) => token.id === id);
  content.spans.forEach((span, i) => {
    if (!relevant(span)) {
      return;
    }
    const first = findToken(span.first);
    const last = findToken(span.last);
    if (!first || !last) {
      errors.push(`spans[${i}]：${!first ? span.first : span.last} 不是本范围内的词`);
    } else if (span.first > span.last) {
      errors.push(`spans[${i}]：first 要在 last 之前`);
    } else if (content.spans.some((other, k) => k < i && other.first <= span.last && span.first <= other.last)) {
      errors.push(`spans[${i}]：与前面的诗范围重叠`);
    }
  });
  content.breaks.forEach((id) => {
    if (!relevant(id)) {
      return;
    }
    const token = findToken(id);
    if (!token) {
      errors.push(`breaks：${id} 不是本范围内的词`);
    } else if (!content.spans.some((span) => id >= span.first && id <= span.last)) {
      errors.push(`breaks：${id} ${token.surface} 不在诗的范围（spans）里`);
    } else if (!canEndColon(token)) {
      errors.push(`breaks：${id} ${token.surface} 后面连着同一个词（语素或 maqqef），诗行不能断在这里`);
    }
  });

  const index = memberIndex(content, ctx);
  const checkMember = (where: string, id: string) => {
    if (!index.words(id)) {
      errors.push(`${where}：${id} ${parseColonId(id) ? '不是现有的诗行（诗行由 spans 与 breaks 切出，id 是节内第几行）' : '不是现有的子句'}`);
      return false;
    }
    return true;
  };
  const tokenOk = (range: string) => {
    try {
      const [first, last] = parseTokenRange(range);
      const known = (id: string) => ctx.verses.get(Number(id.slice(1, 9)))?.some((token) => token.id === id) ?? false;
      return known(first) && known(last) && first <= last;
    } catch {
      return false;
    }
  };

  content.strophes.forEach((strophe, i) => {
    if (!relevant(strophe)) {
      return;
    }
    const where = `strophes[${i}]`;
    if (!strophe.members.every((id) => checkMember(where, id))) {
      return;
    }
    const kinds = new Set(strophe.members.map((id) => (parseColonId(id) ? 'colon' : 'clause')));
    if (kinds.size > 1) {
      errors.push(`${where}：成员要么都是诗行，要么都是子句`);
    }
    if (strophe.members.some((id, k) => k > 0 && compareMembers(strophe.members[k - 1], id) >= 0)) {
      errors.push(`${where}：成员要按经文顺序排、不能重复`);
    }
    const memberWords = strophe.members.map((id) => index.words(id)!);
    const memberOf = (range: string) => {
      const [first, last] = parseTokenRange(range);
      return memberWords.findIndex((words) => words.includes(first) && words.includes(last));
    };
    strophe.links.forEach((link, k) => {
      if (!tokenOk(link.a) || !tokenOk(link.b)) {
        errors.push(`${where}.links[${k}]：${tokenOk(link.a) ? link.b : link.a} 不是本范围内的词 id 或「首id-末id」`);
        return;
      }
      const a = memberOf(link.a);
      const b = memberOf(link.b);
      if (a < 0 || b < 0) {
        errors.push(`${where}.links[${k}]：${a < 0 ? link.a : link.b} 不在这个联的任何一行（成员）里，一段词不能跨行`);
      } else if (a >= b) {
        errors.push(`${where}.links[${k}]：a 要在前一行、b 在后一行（${link.a} → ${link.b}）`);
      }
    });
    if (strophe.intro) {
      const [first, last] = tokenOk(strophe.intro) ? parseTokenRange(strophe.intro) : ['', ''];
      if (!first) {
        errors.push(`${where}.intro：${strophe.intro} 不是本范围内的词 id 或「首id-末id」`);
      } else if (kinds.has('clause')) {
        errors.push(`${where}.intro：引子只用于成员是诗行的联`);
      } else if (memberWords[0][0] !== first || !memberWords[0].includes(last)) {
        errors.push(`${where}.intro：引子要从首行的第一个词起、不出首行`);
      } else if (memberWords[0].at(-1) === last) {
        errors.push(`${where}.intro：整行都是引子时单独成一行，不标 intro`);
      } else if (strophe.links.some((link) => tokenOk(link.a) && parseTokenRange(link.a)[0] <= last && parseTokenRange(link.a)[1] >= first)) {
        errors.push(`${where}.intro：引子在平行之外，不能又标对应（links）`);
      }
    }
    if (strophe.members.length === 1 && strophe.links.length > 0) {
      errors.push(`${where}：只有一行的联不标对应`);
    }
  });

  content.stanzas.forEach((stanza, i) => {
    if (relevant(stanza) && checkMember(`stanzas[${i}]`, stanza.first) && checkMember(`stanzas[${i}]`, stanza.last) && compareMembers(stanza.first, stanza.last) > 0) {
      errors.push(`stanzas[${i}]：first 要在 last 之前`);
    }
  });

  content.devices.forEach((device, i) => {
    if (!relevant(device)) {
      return;
    }
    device.ranges.forEach((range, k) => {
      if (!tokenOk(range)) {
        errors.push(`devices[${i}].ranges[${k}]：${range} 不是本范围内的词 id 或「首id-末id」`);
      }
    });
    if ((device.kind === 'inclusio' || device.kind === 'refrain' || device.kind === 'keyword') && device.ranges.length < 2) {
      errors.push(`devices[${i}]：${device.kind} 至少要两处`);
    }
  });

  content.chiasms.forEach((chiasm, i) => {
    if (!relevant(chiasm)) {
      return;
    }
    const labels = chiasm.elements.map((element) => element.label);
    const mirrored = labels.every((label, k) => {
      const other = labels[labels.length - 1 - k];
      const base = (text: string) => text.replace('′', '');
      return base(label) === base(other) && (k === labels.length - 1 - k || label.endsWith('′') !== other.endsWith('′'));
    });
    if (!mirrored) {
      errors.push(`chiasms[${i}]：标签要前后对称，如 A B C B′ A′（实际 ${labels.join(' ')}）`);
    }
    chiasm.elements.forEach((element, k) => {
      if (/^[on]\d/.test(element.range)) {
        if (!tokenOk(element.range)) {
          errors.push(`chiasms[${i}].elements[${k}]：${element.range} 不是本范围内的词`);
        }
      } else {
        parseMemberRange(element.range).forEach((id) => checkMember(`chiasms[${i}].elements[${k}]`, id));
      }
    });
  });

  content.quotes.forEach((quote, i) => {
    if (!relevant(quote)) {
      return;
    }
    const [first, last] = quote.clauses.split('-');
    [first, last ?? first].forEach((id) => {
      if (!index.clauses.has(id)) {
        errors.push(`quotes[${i}]：${id} 不是现有的子句`);
      } else if (isOldTestamentBook(bookFromBcv(parseClauseId(id).bcv))) {
        errors.push(`quotes[${i}]：quotes 只用于新约引用旧约`);
      }
    });
    if (!isQuoteRef(quote.ot)) {
      errors.push(`quotes[${i}]：ot「${quote.ot}」不是能解析的旧约经文（如「诗 16:8-11」）`);
    }
  });
  return { errors };
}

function verseKey(bcv: number, tail: string): string {
  return `o${String(bcv).padStart(8, '0')}${tail}`;
}

/** 诗的范围跨章时按章切开（诗歌结构一章一份，章末本来就断行）。 */
export function splitSpansByChapter(spans: PoetryContent['spans'], verses: Map<number, Token[]>): PoetryContent['spans'] {
  const ends = new Map<number, { first: string; last: string }>();
  for (const bcv of [...verses.keys()].sort((a, b) => a - b)) {
    const words = verses.get(bcv)!;
    if (words.length === 0) continue;
    const chapter = chapterFromBcv(bcv);
    ends.set(chapter, { first: ends.get(chapter)?.first ?? words[0].id, last: words.at(-1)!.id });
  }
  return spans.flatMap((span) => {
    const from = chapterFromBcv(Number(span.first.slice(1, 9)));
    const to = chapterFromBcv(Number(span.last.slice(1, 9)));
    // 倒着写的、出了范围的照原样留给校验去报
    if (from >= to || !ends.has(from) || !ends.has(to)) return [span];
    return [...ends].filter(([chapter]) => chapter >= from && chapter <= to)
      .map(([chapter, end]) => ({ ...span, first: chapter === from ? span.first : end.first, last: chapter === to ? span.last : end.last }));
  });
}

/** 原有的诗范围去掉本次 range 内的部分（范围可能跨出本批，留下 range 之外的两头）。 */
function clipSpans(spans: PoetryContent['spans'], rangeVerses: Set<number>): PoetryContent['spans'] {
  if (rangeVerses.size === 0) {
    return spans;
  }
  const lo = verseKey(Math.min(...rangeVerses), '0000');
  const hi = verseKey(Math.max(...rangeVerses), '9999');
  return spans.flatMap((span) => [
    ...(span.first < lo ? [{ first: span.first, last: span.last < lo ? span.last : lo }] : []),
    ...(span.last > hi ? [{ first: span.first > hi ? span.first : hi, last: span.last }] : []),
  ]);
}

/** 本次 range 的节：去掉原有涉及这些节的项，换成提交的。 */
export function mergePoetry(existing: PoetryContent, incoming: PoetryContent, rangeVerses: Set<number>): PoetryContent {
  const keep = <T>(items: T[]) => items.filter((item) => !itemVerses(item).some((bcv) => rangeVerses.has(bcv)));
  return {
    spans: [...clipSpans(existing.spans, rangeVerses), ...incoming.spans].sort((a, b) => a.first.localeCompare(b.first)),
    breaks: [...existing.breaks.filter((id) => !rangeVerses.has(Number(id.slice(1, 9)))), ...incoming.breaks].sort(),
    strophes: [...keep(existing.strophes), ...incoming.strophes],
    stanzas: [...keep(existing.stanzas), ...incoming.stanzas],
    devices: [...keep(existing.devices), ...incoming.devices],
    chiasms: [...keep(existing.chiasms), ...incoming.chiasms],
    quotes: [...keep(existing.quotes), ...incoming.quotes],
  };
}

/** 提交的 poetry 原始值 → 内容；格式不对时抛出带说明的错误。 */
export function parsePoetry(raw: unknown): PoetryContent {
  const value = typeof raw === 'string' ? JSON.parse(raw) : raw;
  const result = PoetryContentSchema.safeParse(value ?? {});
  if (!result.success) {
    throw new Error(`poetry 格式不对：${z.prettifyError(result.error)}`);
  }
  return result.data;
}

/** 子句改过之后失效的项（引用的诗行、子句已不存在）：审校与结构图用。 */
export function stalePoetry(content: PoetryContent, ctx: PoetryCtx): string[] {
  return checkPoetryContent(content, ctx).errors.filter((message) => /不是现有的|不在这个联|不是本范围内/.test(message));
}

// ---------------------------------------------------------------- 译文

export type PoetryTextIssue = { bcv: number; clauseIds: string[]; message: string; kind: 'lines' | 'merge' };

type TextLike = { bcv: number; sub: string; span: number; text: string };

/**
 * 旧约诗行的译文检查（只查 1–3 档要求的形式）：
 * - 诗行保留：一个子句（或一组合并的子句）覆盖几个诗行，译文就用 \n 分几行；
 * - 判据 C：合并不能跨越同一个联的两行。
 */
export function poetryTextIssues(texts: TextLike[], clauses: ClauseEntity[], tokens: Token[], content: PoetryContent): PoetryTextIssue[] {
  const bcv = texts[0]?.bcv;
  if (bcv === undefined) {
    return [];
  }
  const cola = colaById(content, new Map([[bcv, tokens]]));
  if (cola.size === 0) {
    return [];
  }
  const ends = new Set([...cola.values()].map((colon) => colon.words.at(-1)!));
  const own = clauseWords(clauses, tokens);
  const colonOf = new Map<string, string>();
  for (const colon of cola.values()) {
    colon.words.forEach((id) => colonOf.set(id, colon.id));
  }
  const strophesOf = new Map<string, number>();
  content.strophes.forEach((strophe, index) => strophe.members.forEach((id) => strophesOf.set(id, index)));
  const ordered = [...texts].sort((a, b) => a.sub.localeCompare(b.sub));
  const issues: PoetryTextIssue[] = [];
  for (let i = 0; i < ordered.length; i += 1) {
    const head = ordered[i];
    if (head.span === 0) {
      continue;
    }
    const group = ordered.slice(i, i + Math.max(1, head.span));
    const ids = group.map((text) => `${text.bcv}${text.sub}`);
    const words = ids.flatMap((id) => (own.get(id) ?? []).map((token) => token.id)).sort();
    if (words.length === 0) {
      continue;
    }
    const last = words.at(-1)!;
    const breaks = words.filter((id) => id !== last && ends.has(id));
    const lines = head.text.split('\n').length;
    if (lines !== breaks.length + 1) {
      const where = breaks.map((id) => `${id} ${tokens.find((token) => token.id === id)?.surface ?? ''}`).join('、');
      issues.push({
        bcv, clauseIds: ids, kind: 'lines',
        message: breaks.length === 0
          ? `${ids.join('+')} 在一个诗行里，译文不要分行（现有 ${lines} 行）`
          : `${ids.join('+')} 覆盖 ${breaks.length + 1} 个诗行（在 ${where} 后换行），译文要用 \\n 分成 ${breaks.length + 1} 行（现有 ${lines} 行）`,
      });
    }
    if (group.length > 1) {
      const colons = [...new Set(words.map((id) => colonOf.get(id)).filter((id): id is string => !!id))];
      const shared = colons.filter((id, k) => strophesOf.has(id) && colons.findIndex((other) => strophesOf.get(other) === strophesOf.get(id)) !== k);
      if (shared.length > 0) {
        issues.push({ bcv, clauseIds: ids, kind: 'merge', message: `${ids.join('+')} 合并跨越了同一个联里平行的两行（判据 C）：平行的诗行各自成句，不合并` });
      }
    }
  }
  return issues;
}

/** 判据 C 不许合并的相邻两句（同一个联里平行的两行），briefing 预先列出，免得译完才被退回。clauses 是一节的；连着的串起来：`a|b|c`、`d|e`。 */
export function parallelPairs(clauses: ClauseEntity[], tokens: Token[], content: PoetryContent): string[] {
  const own = clauses.map((clause) => parseClauseId(clause.id));
  const chains: string[][] = [];
  own.slice(1).forEach((next, index) => {
    const previous = own[index];
    const pair = [{ ...previous, span: 2, text: '' }, { ...next, span: 0, text: '' }];
    if (!poetryTextIssues(pair, clauses, tokens, content).some((issue) => issue.kind === 'merge')) return;
    if (chains.at(-1)?.at(-1) === previous.sub) chains.at(-1)!.push(next.sub);
    else chains.push([previous.sub, next.sub]);
  });
  return chains.map((chain) => chain.join('|'));
}

/** 已有译文里每个词的中文（取 renderings）。 */
export function renderedZh(texts: ClauseText[], verses: Map<number, Token[]>): Map<string, string> {
  const map = new Map<string, string>();
  for (const text of texts) {
    for (const rendering of text.renderings) {
      const [first, last] = parseTokenRange(rendering.tokens);
      for (const token of verses.get(text.bcv) ?? []) {
        if (token.id >= first && token.id <= last && !map.has(token.id)) {
          map.set(token.id, rendering.zh);
        }
      }
    }
  }
  return map;
}

export type PoetryReview = {
  /** 要改译的（1–3 档的诗行数、判据 C）。 */
  issues: Array<{ bcv: number; message: string }>;
  /** 只作提示：4、5 档的诗行问题，词对的译法。 */
  hints: string[];
  /** 子句改过后失效的诗歌结构：要重新分析。 */
  stale: string[];
};

/** 审校一章已存译文的诗歌部分。 */
export function poetryReview(content: PoetryContent, texts: ClauseText[], ctx: PoetryCtx, level: number): PoetryReview {
  const review: PoetryReview = { issues: [], hints: [], stale: stalePoetry(content, ctx) };
  const byVerse = new Map<number, ClauseText[]>();
  texts.forEach((text) => byVerse.set(text.bcv, [...(byVerse.get(text.bcv) ?? []), text]));
  for (const [bcv, rows] of byVerse) {
    const clauses = ctx.clauses.filter((clause) => parseClauseId(clause.id).bcv === bcv);
    const issues = poetryTextIssues(rows.map((text) => ({ bcv, sub: text.sub, span: text.translationSpan, text: segmentsText(text.formatted) })), clauses, ctx.verses.get(bcv) ?? [], content);
    for (const issue of issues) {
      if (isMeaningBased(rows[0].literalness ?? level)) {
        review.hints.push(`${verseLabel(bcv)} ${issue.message}`);
      } else {
        review.issues.push({ bcv, message: issue.message });
      }
    }
  }
  const zh = renderedZh(texts, ctx.verses);
  const tokensOf = (range: string) => {
    const [first, last] = parseTokenRange(range);
    return [...ctx.verses.values()].flat().filter((token) => token.id >= first && token.id <= last);
  };
  const zhOf = (range: string) => [...new Set(tokensOf(range).map((token) => zh.get(token.id)).filter(Boolean))].join('');
  for (const strophe of content.strophes) {
    for (const link of strophe.links) {
      const [a, b] = [zhOf(link.a), zhOf(link.b)];
      if (!a || !b) {
        continue;
      }
      if (link.kind === 'repetition') {
        // 只比两段里同一个词（lemma 相同）的译法：בְּתוֹרַת יְהוָה // בְּתוֹרָתוֹ 比的是两处「律法」，不连「耶和华」
        const [left, right] = [tokensOf(link.a), tokensOf(link.b)];
        for (const lemma of new Set(left.map((token) => token.lemma))) {
          const zhFor = (tokens: typeof left) => [...new Set(tokens.filter((token) => token.lemma === lemma).map((token) => zh.get(token.id)).filter(Boolean))].join('');
          const [x, y] = [zhFor(left), zhFor(right)];
          if (x && y && x !== y) {
            review.hints.push(`${link.a} / ${link.b} 是重复的词，${left.find((token) => token.lemma === lemma)!.surface} 的译法却不同（“${x}” / “${y}”）`);
          }
        }
      } else if (link.kind === 'synonym' && a === b) {
        review.hints.push(`${link.a} / ${link.b} 是同义词对（两个不同的词），却都译“${a}”`);
      }
    }
  }
  return review;
}
