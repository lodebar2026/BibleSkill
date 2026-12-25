/**
 * 结构图的诗歌数据：旧约诗按诗行排（每行是它的成分块与这一行的中文），联给出格局（a b c // a′ b′ c′、同序、交错、省略）；
 * 新约与散文里的修辞结构（成员是子句的联）只给对应标记，叠在子句树上显示。
 */
import { clauseWords } from './clause-words.js';
import type { Token } from './db.js';
import type { ChipRole, DiagramClause, DiagramText } from './diagram.js';
import { cellFields, coverCuts, orderTexts, rowWords, wordCover, type WordCell } from './diagram-align.js';
import { parseTokenRange } from './ids.js';
import { acrosticLetters, colaById, colonGender, type Colon } from './poetry.js';
import { PATTERN_ORDER_LABELS, patternSummary, strophePattern, type PatternRun } from './poetry-pattern.js';
import {
  DEVICE_LABELS, STROPHE_KIND_LABELS, STROPHE_PATTERN_LABELS, WORD_PAIR_LABELS, memberBcv, parseColonId, parseMemberRange, type PoetryContent,
} from './poetry-schema.js';
import { parseClauseId } from './ref.js';
import { briefPlaces } from './brief.js';
import type { ClauseEntity, ClauseText } from './schemas.js';
import { ADDED_STYLE, parseFormatted } from './segments.js';

export type DiagramColonChip = {
  role: ChipRole | null;
  wordIds: string[];
  clauseId: string;
  /** 格局字母（a、b′…）；不在任何对应里为 null。 */
  label: string | null;
  /** 对应链（同一链的几段互相对应，同色）；没有为 null。 */
  chain: number | null;
  /** 动词前的前置成分；属于交错时不标（是交错造成的语序，不一定是强调）。 */
  fronted?: true;
  /** 引子：在平行之外的行首词（strophe.intro）。 */
  intro?: true;
};

export type DiagramColon = {
  id: string;
  bcv: number;
  index: number;
  wordIds: string[];
  chips: DiagramColonChip[];
  /** 这一行的中文（按子句译文的换行切出）。 */
  zh: DiagramText;
  /** 从这一行起头的从句：挂在哪里（不画树线，只写一句）。 */
  subs: Array<{ clauseId: string; text: string }>;
  /** 这一行起头的子句的逻辑关系。 */
  logic: Array<{ clauseId: string; text: string }>;
  /** 所在的联（DiagramPoetry.strophes 的下标）与在联里是第几行。 */
  strophe: number | null;
  member: number | null;
  acrostic?: string;
  gender?: 'm' | 'f' | 'mixed';
};

export type DiagramStrophe = {
  members: string[];
  /** 成员是诗行（旧约诗）还是子句（新约、散文里的修辞）。 */
  unit: 'colon' | 'clause';
  /** 一句话的格局，如「交错」「同序，省略 a」。 */
  summary: string | null;
  /** 各行与首行相比是同序还是交错（下标 0 为 null）。 */
  orders: Array<string | null>;
  /** 可按列对齐的几行（行的下标）与各列的字母，见 poetry-pattern.ts。 */
  runs: PatternRun[];
  gaps: string[][];
  /** 与 gaps 一一对应，∅ 占位上写的带撇号的字母。 */
  gapLabels: string[][];
  kind: string | null;
  pattern: string | null;
  chains: Array<{ index: number; letter: string; kinds: string[]; ballast: boolean; antonym: boolean }>;
  /** 对应的各段词：哪一链、标什么字母（子句成员的联用它给词着色）。 */
  marks: Array<{ wordIds: string[]; chain: number; label: string | null }>;
  note: string | null;
};

export type DiagramPoetry = {
  colons: DiagramColon[];
  strophes: DiagramStrophe[];
  stanzas: Array<{ first: string; last: string; title: string | null }>;
  devices: Array<{ kind: string; label: string; wordIds: string[][]; note: string | null }>;
  chiasms: Array<{ elements: Array<{ label: string; memberIds: string[]; wordIds: string[] }>; note: string | null }>;
  quotes: Array<{ clauseIds: string[]; ot: string; kind: string; note: string | null; translation: string[] }>;
  /** 按节的离合字母（诗 111、112 之外的离合诗）。 */
  acrostic: Record<string, string>;
};

/** 一句译文按换行切成几行（补词标记保留），各段按词级对照切开、带所译的原文词（w）。 */
function textLines(text: ClauseText, tokens: Token[], row: Token[], stored?: WordCell[]): DiagramText[] {
  const segments = parseFormatted(text.formatted);
  const plain = segments.map((segment) => segment.text).join('');
  const cover = stored && stored.length === plain.length ? stored : wordCover(text, plain, tokens, row);
  const briefs = briefPlaces(text);
  const lines: DiagramText[] = [[]];
  let offset = 0;
  for (const segment of segments) {
    const end = offset + segment.text.length;
    const cuts = [...new Set([...coverCuts(cover, offset, end), ...[...briefs.keys()].filter((at) => at > offset && at < end)])].sort((a, b) => a - b);
    for (let i = 0; i + 1 < cuts.length; i += 1) {
      segment.text.slice(cuts[i] - offset, cuts[i + 1] - offset).split('\n').forEach((value, index) => {
        if (index > 0) {
          lines.push([]);
        }
        if (value) {
          lines.at(-1)!.push({
            text: value,
            ...(segment.styleName === ADDED_STYLE ? { added: true as const, ...(segment.note ? { note: segment.note } : {}) } : {}),
            ...cellFields(cover[cuts[i]]),
          });
        }
      });
      const brief = briefs.get(cuts[i + 1]);
      if (brief && cuts[i + 1] > cuts[i]) lines.at(-1)!.push({ text: '', brief });
    }
    offset += segment.text.length;
  }
  // 行首、行尾的空白去掉（原先逐段 trim；切细后只修两头，段间空格保留）
  return lines.map((line) => {
    if (line.length > 0) {
      line[0] = { ...line[0], text: line[0].text.trimStart() };
      const last = line.map((part) => part.text !== '').lastIndexOf(true);
      if (last >= 0) line[last] = { ...line[last], text: line[last].text.trimEnd() };
    }
    return line.filter((part) => part.text || part.brief);
  });
}

/** 诗行的简写：节.行，如 3.2。 */
export function colonLabel(id: string): string {
  const parsed = parseColonId(id);
  return parsed ? `${parsed.bcv % 1000}.${parsed.index}` : id;
}

/** 能被后一行承前省略的成分：谓语、主语、宾语、表语（状语、连词、呼格不算）。 */
const GAPPABLE = new Set(['v', 's', 'o', 'o2', 'io', 'p']);

function compareClauseIds(a: string, b: string): number {
  const [x, y] = [parseClauseId(a), parseClauseId(b)];
  return x.bcv - y.bcv || x.sub.length - y.sub.length || x.sub.localeCompare(y.sub);
}

export type PoetryViewInput = {
  poetry: PoetryContent;
  tokens: Token[];
  clauses: ClauseEntity[];
  texts: ClauseText[];
  diagramClauses: DiagramClause[];
  /** 已有的旧约译文（新约引用旧约时悬停显示），按引用出处给。 */
  quoteTranslations?: Map<string, string[]>;
  /** 存好的词级对照（同 DiagramInput.alignments）。 */
  alignments?: Map<string, WordCell[]>;
};

export function buildPoetryView(input: PoetryViewInput): DiagramPoetry | undefined {
  const { poetry, tokens } = input;
  const verses = new Map<number, Token[]>();
  tokens.forEach((token) => verses.set(token.bcv, [...(verses.get(token.bcv) ?? []), token]));
  const inRange = (bcv: number) => verses.has(bcv);
  const cola = [...colaById(poetry, verses).values()];
  const strophes = poetry.strophes.filter((strophe) => strophe.members.some((id) => inRange(memberBcv(id))));
  if (cola.length === 0 && strophes.length === 0 && poetry.quotes.length === 0) {
    return undefined;
  }
  const tokenById = new Map(tokens.map((token) => [token.id, token]));
  const diagramById = new Map(input.diagramClauses.map((clause) => [clause.id, clause]));
  const colonById = new Map(cola.map((colon) => [colon.id, colon]));
  const colonOfWord = new Map(cola.flatMap((colon) => colon.words.map((id) => [id, colon.id] as const)));

  // 每行的成分块：各子句的成分块按行切开
  const chipsOf = (colon: Colon): DiagramColonChip[] => {
    const set = new Set(colon.words);
    return input.diagramClauses.flatMap((clause) => clause.chips.map((chip) => ({ chip, clauseId: clause.id })))
      .map(({ chip, clauseId }) => ({ role: chip.role, wordIds: chip.wordIds.filter((id) => set.has(id)), clauseId, label: null, chain: null, ...(chip.fronted && chip.role ? { fronted: true as const } : {}) }))
      .filter((chip) => chip.wordIds.length > 0)
      .sort((a, b) => a.wordIds[0].localeCompare(b.wordIds[0]));
  };

  // 联与格局
  const memberWords = (id: string): string[] => {
    const colon = colonById.get(id);
    if (colon) {
      return colon.words;
    }
    const clause = input.clauses.find((item) => item.id === id);
    return clause ? tokens.filter((token) => token.id >= clause.firstWordId && token.id <= clause.lastWordId).map((token) => token.id) : [];
  };
  // 一个成分块里有两段各自对应别的行（וְיֶלֶד לְחַבֻּרָתִי 的「少年人」与「为了我的创伤」），按对应切成几块，字母各标各的
  const linkGroup = new Map<string, number>();
  strophes.flatMap((strophe) => strophe.links).flatMap((link) => [link.a, link.b]).forEach((range, group) => {
    const [first, last] = parseTokenRange(range);
    tokens.filter((token) => token.id >= first && token.id <= last).forEach((token) => linkGroup.set(token.id, group));
  });
  const introWords = new Set<string>();
  strophes.flatMap((strophe) => strophe.intro ?? []).forEach((range) => {
    const [first, last] = parseTokenRange(range);
    tokens.filter((token) => token.id >= first && token.id <= last).forEach((token) => {
      introWords.add(token.id);
      linkGroup.set(token.id, -1);
    });
  });
  const splitChip = (chip: DiagramColonChip): DiagramColonChip[] => {
    const runs: string[][] = [];
    let current: number | undefined;
    for (const id of chip.wordIds) {
      const group = linkGroup.get(id);
      if (runs.length === 0 || (group !== undefined && current !== undefined && group !== current)) {
        runs.push([]);
      }
      runs.at(-1)!.push(id);
      current = group ?? current;
    }
    return runs.map((wordIds, i) => ({ ...chip, wordIds, ...(i > 0 ? { fronted: undefined } : {}) }))
      .map(({ fronted, ...rest }) => (fronted ? { ...rest, fronted } : rest));
  };
  const colonChips = new Map(cola.map((colon) => [colon.id, chipsOf(colon).flatMap(splitChip)
    .map((chip) => (chip.wordIds.every((id) => introWords.has(id)) ? { ...chip, intro: true as const } : chip))]));
  const stropheOf = new Map<string, [number, number]>();
  const viewStrophes: DiagramStrophe[] = strophes.map((strophe, index) => {
    const unit = parseColonId(strophe.members[0]) ? 'colon' as const : 'clause' as const;
    const members = strophe.members.map((id) => {
      const chips = unit === 'colon' ? (colonChips.get(id) ?? []).filter((chip) => chip.role !== 'conj' && !chip.intro) : [];
      return {
        id,
        words: memberWords(id),
        ...(unit === 'colon' ? {
          constituents: chips.map((chip) => chip.wordIds),
          // 名词句的表语也算这一行自己的谓语（拿 2:6b בְּרִחֶיהָ בַעֲדִי）
          ownPredicate: chips.some((chip) => chip.role === 'v' || chip.role === 'p'),
          gappable: chips.map((chip) => GAPPABLE.has(chip.role ?? '')),
        } : {}),
      };
    });
    members.forEach((member, k) => stropheOf.set(member.id, [index, k]));
    const pattern = strophePattern(members, strophe.links);
    const antonymChains = new Set(pattern.chains.filter((chain) => chain.kinds.includes('antonym')).map((chain) => chain.index));
    // 成分块标上字母与链
    if (unit === 'colon') {
      for (const slot of pattern.slots) {
        const chips = colonChips.get(strophe.members[slot.member]) ?? [];
        for (const chip of chips) {
          if (slot.label && chip.wordIds.some((id) => slot.words.includes(id))) {
            chip.label = slot.label;
            chip.chain = slot.chain;
          }
        }
      }
      // 交错造成的前置不当强调
      if (pattern.orders.some((order) => order === 'chiastic' || order === 'partial-chiastic')) {
        strophe.members.forEach((id) => (colonChips.get(id) ?? []).forEach((chip) => {
          if (chip.label) delete chip.fronted;
        }));
      }
    }
    return {
      members: strophe.members,
      unit,
      summary: patternSummary(pattern) ?? null,
      orders: pattern.orders.map((order) => (order ? PATTERN_ORDER_LABELS[order] : null)),
      runs: pattern.runs,
      gaps: pattern.gaps,
      gapLabels: pattern.gapLabels,
      kind: strophe.kind ? STROPHE_KIND_LABELS[strophe.kind] : null,
      pattern: strophe.pattern ? STROPHE_PATTERN_LABELS[strophe.pattern] : null,
      chains: pattern.chains.map((chain) => ({ ...chain, kinds: chain.kinds.map((kind) => WORD_PAIR_LABELS[kind]), antonym: antonymChains.has(chain.index) })),
      marks: pattern.slots.filter((slot) => slot.chain !== null).map((slot) => ({ wordIds: slot.words, chain: slot.chain!, label: slot.label })),
      note: strophe.note ?? null,
    };
  });

  // 每行的中文：子句（合并组）的译文按换行，依次分给它跨过的各行
  const own = clauseWords(input.clauses, tokens);
  const zhOf = new Map<string, DiagramText>();
  const rowsOf = rowWords(input.texts, input.clauses, tokens);
  const textByKey = new Map(input.texts.map((text) => [`${text.bcv}${text.sub}`, text]));
  const ordered = orderTexts(input.texts);
  ordered.forEach((head, i) => {
    if (head.translationSpan === 0) {
      return;
    }
    const group = ordered.slice(i, i + Math.max(1, head.translationSpan)).map((text) => `${text.bcv}${text.sub}`);
    const words = group.flatMap((id) => (own.get(id) ?? []).map((token) => token.id)).sort();
    const lineIds = [...new Set(words.map((id) => colonOfWord.get(id)).filter((id): id is string => !!id))];
    if (lineIds.length === 0) {
      return;
    }
    const lines = textLines(textByKey.get(group[0])!, tokens, rowsOf.get(group[0]) ?? [], input.alignments?.get(group[0]));
    const parts = lines.length === lineIds.length ? lines : [lines.flat()];
    parts.forEach((part, k) => {
      const id = lineIds[Math.min(k, lineIds.length - 1)];
      const current = zhOf.get(id) ?? [];
      zhOf.set(id, current.length > 0 ? [...current, ...part] : part);
    });
  });

  const letters = acrosticLetters(verses, poetry);
  // 各行起头的从句；父句在诗外的（整首诗是「他说」的内容）记下 key，几行都一样时只在第一行写一次
  const rawSubs = new Map(cola.map((colon) => [colon.id, input.clauses
    .filter((clause) => colonOfWord.get(clause.firstWordId) === colon.id)
    .flatMap((clause) => {
      const view = diagramById.get(clause.id);
      if (!clause.parentId || !view) {
        return [];
      }
      const parentLine = input.clauses.find((item) => item.id === clause.parentId);
      const where = parentLine ? colonOfWord.get(parentLine.firstWordId) : undefined;
      const label = view.wireLabel ? `${view.wireLabel}从句` : '从句';
      const text = `${label}${view.link ? ` · ${view.link}` : ''}`;
      return [{ clauseId: clause.id, text: `${text}${where && where !== colon.id ? `（属 ${colonLabel(where)} 行）` : ''}`, outer: where ? null : `${clause.parentId}|${text}` }];
    })]));
  const outerColons = new Map<string, string[]>();
  for (const [colonId, subs] of rawSubs) {
    for (const sub of subs) {
      if (sub.outer) {
        const list = outerColons.get(sub.outer) ?? [];
        if (list.at(-1) !== colonId) list.push(colonId);
        outerColons.set(sub.outer, list);
      }
    }
  }
  const outerShown = new Set<string>();
  const viewColons: DiagramColon[] = cola.map((colon) => {
    const words = colon.words.map((id) => tokenById.get(id)!).filter(Boolean);
    const starting = input.clauses.filter((clause) => colonOfWord.get(clause.firstWordId) === colon.id);
    const subs = (rawSubs.get(colon.id) ?? []).flatMap(({ clauseId, text, outer }) => {
      const lines = outer ? outerColons.get(outer)! : [];
      if (!outer || lines.length < 2) {
        return [{ clauseId, text }];
      }
      if (outerShown.has(outer)) {
        return [];
      }
      outerShown.add(outer);
      return [{ clauseId, text: `${text}（至 ${colonLabel(lines.at(-1)!)} 行）` }];
    });
    const logic = starting.flatMap((clause) => {
      const view = diagramById.get(clause.id);
      return view?.logic ? [{ clauseId: clause.id, text: `${view.logic.label} → ${view.logic.targetText}` }] : [];
    });
    const [strophe, member] = stropheOf.get(colon.id) ?? [null, null];
    return {
      id: colon.id,
      bcv: colon.bcv,
      index: colon.index,
      wordIds: colon.words,
      chips: colonChips.get(colon.id) ?? [],
      zh: zhOf.get(colon.id) ?? [],
      subs,
      logic,
      strophe,
      member,
      ...(letters.get(colon.id) ? { acrostic: letters.get(colon.id) } : {}),
      ...(colonGender(words) ? { gender: colonGender(words) } : {}),
    };
  });

  const expand = (range: string) => {
    const [first, last] = parseTokenRange(range);
    return tokens.filter((token) => token.id >= first && token.id <= last).map((token) => token.id);
  };
  const memberRange = (range: string) => {
    const [first, last] = parseMemberRange(range);
    const ordered = [...colonById.keys(), ...input.clauses.map((clause) => clause.id)];
    const from = ordered.indexOf(first);
    const to = ordered.indexOf(last);
    return from >= 0 && to >= from ? ordered.slice(from, to + 1) : [first];
  };
  const touches = (ids: string[]) => ids.some((id) => inRange(/^[on]/.test(id) ? Number(id.slice(1, 9)) : memberBcv(id)));
  return {
    colons: viewColons,
    strophes: viewStrophes,
    stanzas: poetry.stanzas.filter((stanza) => touches([stanza.first, stanza.last])).map((stanza) => ({ first: stanza.first, last: stanza.last, title: stanza.title ?? null })),
    devices: poetry.devices.filter((device) => touches(device.ranges)).map((device) => ({
      kind: device.kind, label: DEVICE_LABELS[device.kind], wordIds: device.ranges.map(expand), note: device.note ?? null,
    })),
    chiasms: poetry.chiasms.filter((chiasm) => touches(chiasm.elements.map((element) => element.range.split('-')[0]))).map((chiasm) => ({
      elements: chiasm.elements.map((element) => (/^[on]\d/.test(element.range)
        ? { label: element.label, memberIds: [], wordIds: expand(element.range) }
        : { label: element.label, memberIds: memberRange(element.range), wordIds: [] })),
      note: chiasm.note ?? null,
    })),
    quotes: poetry.quotes.filter((quote) => quote.clauses.split('-').some((id) => inRange(parseClauseId(id).bcv))).map((quote) => {
      const [first, last] = quote.clauses.split('-');
      const ids = input.clauses.map((clause) => clause.id).filter((id) => compareClauseIds(id, first) >= 0 && compareClauseIds(id, last ?? first) <= 0);
      return { clauseIds: ids, ot: quote.ot, kind: quote.kind, note: quote.note ?? null, translation: input.quoteTranslations?.get(quote.ot) ?? [] };
    }),
    acrostic: Object.fromEntries([...letters].filter(([key]) => !key.includes('.'))),
  };
}
