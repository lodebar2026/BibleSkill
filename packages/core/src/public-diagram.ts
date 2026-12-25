/**
 * 公开网站用的结构图数据：从 DiagramData 逐字段抄出列明的内容，没列的（以后新加的字段也在内）不会流出去。
 *
 * - 不抄：义项编号（sense）、对照差异（compare）、分析与翻译记录（records）、待复核的理由（review）、词法覆盖的理由（morphNote）、
 *   编辑用的定位（row / at）；词典另外成文件，这里为空。
 * - 小标题只用传进来的大纲标题，不用译文里存的 paraTitle。
 * - 译注点名词典、其他译本、校勘本，或写着内部用语的，没有批准就不抄，列进 withheld。
 */
import { createHash } from 'node:crypto';
import type { DiagramClause, DiagramData, DiagramText, DiagramVerse, DiagramWord } from './diagram.js';
import type { DiagramPoetry } from './diagram-poetry.js';

/** 需要逐条看过才能公开的译注。 */
const SENSITIVE_NOTES: Array<[string, RegExp]> = [
  ['词典', /词典|辞典|BDAG|HALOT|CDCH|DCH|\bBDB\b|\bLSJ\b|\bTWOT\b|\bTDNT\b|Louw/],
  ['译本', /和合本|新译本|思高|吕振中|新汉语|环球|\b(ESV|NIV|NRSV(ue)?|NJPS|KJV|NET|CSB|NASB|NLT|NAB|REB)\b/],
  ['校勘本', /UBS|\bNA2[78]\b|Nestle/],
  ['内部用语', /用户|本项目|术语表|briefing|工作目录|锁定译法|既有译法|审校意见|原译|档位|语态规则|Macula|\bBT\b|提示词/],
];

export type WithheldNote = { hash: string; reason: string; text: string };

/** 译注的指纹：批准按文字，文字改了要重新看。 */
export const noteHash = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 12);

/** 需要人看过的理由；不需要时为 null。 */
export function sensitiveNote(text: string): string | null {
  const reasons = SENSITIVE_NOTES.filter(([, pattern]) => pattern.test(text)).map(([reason]) => reason);
  return reasons.length > 0 ? reasons.join('、') : null;
}

export type PublicDiagramOptions = {
  /** 段首子句的首词 id → 大纲标题。 */
  titles: Map<string, string>;
  /** 批准公开的译注指纹。 */
  approvedNotes?: ReadonlySet<string>;
  /** 新约所引的旧约出处能不能带译文（所引的章都已公开）。 */
  quoteAllowed?: (ot: string) => boolean;
};

function pick<T extends object, K extends keyof T>(source: T, keys: readonly K[]): Pick<T, K> {
  const result = {} as Pick<T, K>;
  for (const key of keys) {
    if (source[key] !== undefined) result[key] = source[key];
  }
  return result;
}

const WORD_KEYS = [
  'id', 'bcv', 'text', 'after', 'lemma', 'translit', 'strong', 'morph', 'morphExp', 'morphOriginal', 'glossEn', 'glossZh', 'rendering', 'phrase',
  'variant', 'qere', 'ketiv', 'gcase', 'tense', 'mood', 'voice', 'bound',
] as const satisfies ReadonlyArray<keyof DiagramWord>;
/** 一个词可以公开的部分；译注另经批准才加（toPublicDiagram）。 */
export const publicWord = (word: DiagramWord): DiagramWord => ({ ...pick(word, WORD_KEYS), sense: null, stem: word.stem ? pick(word.stem, ['name', 'family', 'passive']) : null });
const CLAUSE_KEYS = [
  'id', 'parentId', 'label', 'link', 'status', 'type', 'ntForm', 'gapFrom', 'fromWordId', 'targetWordId', 'targetWordIds', 'targetSlot', 'wholeClause',
  'above', 'wireLabel', 'mainline', 'cognate',
] as const satisfies ReadonlyArray<keyof DiagramClause>;
const TEXT_KEYS = ['text', 'added', 'aside', 'wordSource', 'marker', 'w', 'g', 'gk'] as const satisfies ReadonlyArray<keyof DiagramText[number]>;

export function toPublicDiagram(data: DiagramData, options: PublicDiagramOptions): { data: DiagramData; withheld: WithheldNote[] } {
  const withheld = new Map<string, WithheldNote>();
  const note = (text: string | null | undefined): string | undefined => {
    if (!text) return undefined;
    const reason = sensitiveNote(text);
    const hash = noteHash(text);
    if (!reason || options.approvedNotes?.has(hash)) return text;
    withheld.set(hash, { hash, reason, text });
    return undefined;
  };
  // 段数不能变：段首（paragraphs.at）、引诗（lines.at）按下标指到这里。注标的说明不公开时留一个空段占位
  const texts = (parts: DiagramText): DiagramText => parts.map((part) => {
    const own = note(part.note);
    const word = note(part.wordNote);
    const brief = note(part.brief);
    if ((part.marker && !own) || (part.brief && !brief)) return { text: '' };
    const copy: DiagramText[number] = { ...pick(part, TEXT_KEYS), ...(own ? { note: own } : {}), ...(brief ? { brief } : {}), ...(word ? { wordNote: word } : {}) };
    if (!word) delete copy.wordSource;
    return copy;
  });
  const title = (wordId: string) => options.titles.get(wordId) ?? null;

  const words: Record<string, DiagramWord> = {};
  for (const [id, word] of Object.entries(data.words)) {
    const rendering = note(word.renderingNote);
    words[id] = {
      ...publicWord(word),
      ...(rendering ? { renderingNote: rendering } : {}),
    };
  }
  const verses = data.verses.map((verse): DiagramVerse => ({
    ...pick(verse, ['bcv', 'verse', 'wordIds', 'sourceStarts', 'through']),
    translation: texts(verse.translation),
    paragraphs: verse.paragraphs.map((item) => ({ title: title(item.wordId), wordId: item.wordId, at: item.at })),
    ...(verse.lines ? { lines: verse.lines.map((line) => pick(line, ['wordId', 'kind', 'level', 'at'])) } : {}),
  }));
  const clauses = data.clauses.map((clause): DiagramClause => ({
    ...pick(clause, CLAUSE_KEYS),
    gist: texts(clause.gist),
    review: null,
    records: [],
    chips: clause.chips.map((chip) => ({
      ...pick(chip, ['role', 'wordIds', 'pauses', 'indents', 'fronted', 'apposOf']),
      ...(chip.slots ? { slots: chip.slots.map((slot) => pick(slot, ['id', 'at', 'clauseIds', 'pause'])) } : {}),
    })),
    logic: clause.logic ? { ...pick(clause.logic, ['relation', 'label', 'targetIds', 'targetText', 'line']), note: note(clause.logic.note) ?? null } : null,
    paragraph: clause.paragraph ? { title: title(clause.fromWordId) } : null,
  }));
  return {
    data: {
      ...pick(data, ['title', 'isOT', 'narrative']), verses, words, clauses, lexicon: {},
      ...(data.poetry ? { poetry: publicPoetry(data.poetry, texts, note, options) } : {}),
    },
    withheld: [...withheld.values()],
  };
}

function publicPoetry(poetry: DiagramPoetry, texts: (parts: DiagramText) => DiagramText, note: (text: string | null | undefined) => string | undefined,
  options: PublicDiagramOptions): DiagramPoetry {
  return {
    colons: poetry.colons.map((colon) => ({
      ...pick(colon, ['id', 'bcv', 'index', 'wordIds', 'strophe', 'member', 'acrostic', 'gender']),
      chips: colon.chips.map((chip) => pick(chip, ['role', 'wordIds', 'clauseId', 'label', 'chain', 'fronted', 'intro'])),
      zh: texts(colon.zh),
      subs: colon.subs.map((item) => pick(item, ['clauseId', 'text'])),
      logic: colon.logic.map((item) => pick(item, ['clauseId', 'text'])),
    })),
    strophes: poetry.strophes.map((strophe) => ({
      ...pick(strophe, ['members', 'unit', 'summary', 'orders', 'gaps', 'gapLabels', 'kind', 'pattern']),
      runs: strophe.runs.map((run) => pick(run, ['from', 'to', 'columns'])),
      chains: strophe.chains.map((chain) => pick(chain, ['index', 'letter', 'kinds', 'ballast', 'antonym'])),
      marks: strophe.marks.map((mark) => pick(mark, ['wordIds', 'chain', 'label'])),
      note: note(strophe.note) ?? null,
    })),
    stanzas: poetry.stanzas.map((stanza) => pick(stanza, ['first', 'last', 'title'])),
    devices: poetry.devices.map((device) => ({ ...pick(device, ['kind', 'label', 'wordIds']), note: note(device.note) ?? null })),
    chiasms: poetry.chiasms.map((chiasm) => ({
      elements: chiasm.elements.map((element) => pick(element, ['label', 'memberIds', 'wordIds'])), note: note(chiasm.note) ?? null,
    })),
    quotes: poetry.quotes.map((quote) => ({
      ...pick(quote, ['clauseIds', 'ot', 'kind']), note: note(quote.note) ?? null, translation: options.quoteAllowed?.(quote.ot) ? [...quote.translation] : [],
    })),
    acrostic: { ...poetry.acrostic },
  };
}

/** 还没有译文的节（合译并到前一节的不算）；有就不算整章译完。 */
export function untranslatedVerses(data: Pick<DiagramData, 'verses'>): number[] {
  let covered = 0;
  return data.verses.filter((verse) => {
    covered = Math.max(covered, verse.through ?? 0);
    return !verse.translation.some((part) => part.text) && verse.bcv > covered;
  }).map((verse) => verse.verse);
}
