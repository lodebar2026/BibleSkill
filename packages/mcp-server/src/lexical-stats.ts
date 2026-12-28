/**
 * 按词义统计一词多译、多词一译：读每章的词级对照（alignment.json，过期的行在内存里现算，不写盘），
 * 每个原文词的译法只取它的词义字（去掉复数「们」、完成体「了」等语法带出的字），语法字按来源另外统计。
 *
 * 实词（名词、动词、形容词等）按 senseKey 归并，与 consistency.ts 的报告一致；
 * 虚词（连词、介词、冠词、代词、代词词尾等）按 Strong 号归并，另列；靠推断对上的（没有 rendering）标出次数。
 * 几个词合译成同一段中文（`首-末` 短语、合译）的不进一词多译、多词一译，只计数。
 */
import {
  alignmentCells,
  ensureAlignment,
  isContentWord,
  listBooks,
  morphInfo,
  rowWords,
  toBcv,
  type BibleDb,
  type Token,
  type WordCell,
  type WorkFileStore,
} from '@bs/core';
import { listChapterDirs, tokenSenseKey } from './consistency.js';

export type LexicalUse = {
  token: Token;
  /** 这个词的词义字（被隔开的用「…」连起来）；没对上为 null。 */
  lexical: string | null;
  /** 语法带出的字，按来源。 */
  grammar: Array<{ kind: string; zh: string }>;
  /** 词义靠推断对上（没有 rendering）。 */
  inferred: boolean;
  /** 与别的词合译成同一段中文。 */
  phrase: boolean;
  rowKey: string;
};

/** 一行里各词的词义字、语法字。 */
function usesOfRow(rowKey: string, cells: WordCell[], plain: string[], words: Token[], inferred: Set<string>): LexicalUse[] {
  const contentIds = new Set(words.filter((token) => isContentWord(token.morph, token.strong)).map((token) => token.id));
  return words.map((token) => {
    let lexical = '';
    let lastIn = -2;
    let phrase = false;
    const grammar: Array<{ kind: string; zh: string; end: number }> = [];
    cells.forEach((cell, offset) => {
      const ids = cell.w ? cell.w.split(' ') : [];
      if (ids.includes(token.id)) {
        if (lexical && lastIn !== offset - 1) lexical += '…';
        lexical += plain[offset];
        lastIn = offset;
        // 动词与它带的介词合译（ἴσχυσεν κατ᾽「胜过」）：字算动词的译法，介词算合译；几个实词合译的都算合译
        if (ids.length > 1 && !(contentIds.has(token.id) && ids.every((id) => id === token.id || !contentIds.has(id)))) phrase = true;
      }
      if (cell.g && cell.g.split(' ').includes(token.id)) {
        const kind = cell.k || '语法';
        const last = grammar.at(-1);
        if (last && last.kind === kind && last.end === offset) {
          last.zh += plain[offset];
          last.end = offset + 1;
        } else {
          grammar.push({ kind, zh: plain[offset], end: offset + 1 });
        }
      }
    });
    return {
      token, lexical: lexical || null, grammar: grammar.map(({ kind, zh }) => ({ kind, zh })),
      inferred: inferred.has(token.id), phrase, rowKey,
    };
  });
}

/** 各章已译的每个词（每行译文所译的词，含没对上的）的用法。books 不给时统计全部书卷。 */
export async function collectLexicalUses(store: WorkFileStore, db: BibleDb, books?: Set<string>): Promise<LexicalUse[]> {
  const bookIds = new Map(listBooks().map((book) => [book.name, book.id]));
  const uses: LexicalUse[] = [];
  for (const { bookName, chapter } of listChapterDirs(store, books)) {
    const bookId = bookIds.get(bookName)!;
    const tokens = db.tokensInRange(toBcv(bookId, chapter, 0), toBcv(bookId, chapter, 999));
    if (tokens.length === 0) continue;
    const { file } = await ensureAlignment(store, bookName, chapter, tokens, { write: false });
    const [texts, clauses] = await Promise.all([store.readClauseTexts(bookName, chapter), store.readClauseEntities(bookName, chapter)]);
    const rows = rowWords(texts, clauses, tokens);
    const cellsByRow = alignmentCells(file);
    for (const [rowKey, row] of Object.entries(file.rows)) {
      const plain = row.segments.flatMap((segment) => segment.t.split(''));
      uses.push(...usesOfRow(rowKey, cellsByRow.get(rowKey)!, plain, rows.get(rowKey) ?? [], new Set(row.inferred)));
    }
  }
  return uses;
}

type Distribution = Array<{ zh: string; count: number; inferred: number; examples: string[] }>;

function distribution(uses: LexicalUse[]): Distribution {
  const map = new Map<string, { count: number; inferred: number; examples: string[] }>();
  for (const use of uses) {
    const entry = map.get(use.lexical!) ?? { count: 0, inferred: 0, examples: [] };
    entry.count += 1;
    if (use.inferred) entry.inferred += 1;
    if (entry.examples.length < 5) entry.examples.push(use.rowKey);
    map.set(use.lexical!, entry);
  }
  return [...map].map(([zh, entry]) => ({ zh, ...entry })).sort((a, b) => b.count - a.count);
}

export type LexicalGroupReport = {
  oneToMany: Array<{ key: string; strong: string; lemma: string; glossEn: string; total: number; renderings: Distribution }>;
  manyToOne: Array<{ zh: string; words: Array<{ key: string; lemma: string; glossEn: string; count: number }> }>;
};

function groupReport(uses: LexicalUse[], keyOf: (token: Token) => string): LexicalGroupReport {
  const byKey = new Map<string, LexicalUse[]>();
  for (const use of uses) byKey.set(keyOf(use.token), [...(byKey.get(keyOf(use.token)) ?? []), use]);
  const oneToMany: LexicalGroupReport['oneToMany'] = [];
  // 多词一译按 Strong 号（不带字母后缀）归并：同一个词的不同义项、同名的不同人物译成同一个字不算
  const byZh = new Map<string, Map<string, { key: string; lemma: string; glossEn: string; count: number }>>();
  for (const [key, list] of byKey) {
    const renderings = distribution(list);
    const { strong, lemma, glossEn } = list[0].token;
    if (renderings.length > 1) oneToMany.push({ key, strong, lemma, glossEn, total: list.length, renderings });
    for (const item of renderings) {
      const words = byZh.get(item.zh) ?? new Map();
      // 去掉字母后缀：扩展 Strong 用后缀分同名的不同人物、同形词的细分（H4918A 与 H4918B 都是 מְשֻׁלָּם）
      const base = strong.replace(/[A-Za-z]+$/, '');
      const known = words.get(base);
      words.set(base, { key: base, lemma, glossEn: known?.glossEn ?? glossEn, count: (known?.count ?? 0) + item.count });
      byZh.set(item.zh, words);
    }
  }
  const manyToOne = [...byZh].filter(([, words]) => words.size > 1)
    .map(([zh, words]) => ({ zh, words: [...words.values()].sort((a, b) => b.count - a.count) }))
    .sort((a, b) => b.words.length - a.words.length || b.words.reduce((s, w) => s + w.count, 0) - a.words.reduce((s, w) => s + w.count, 0));
  oneToMany.sort((a, b) => b.total - a.total);
  return { oneToMany, manyToOne };
}

export type LexicalReport = {
  /** 实词，按 senseKey。 */
  content: LexicalGroupReport;
  /** 虚词、代词、代词词尾等，按 Strong 号。 */
  function: LexicalGroupReport;
  /** 语法带出的字：各来源（复数、完成体…）译成了哪些字。 */
  grammar: Array<{ kind: string; total: number; zh: Array<{ zh: string; count: number }> }>;
  counts: { words: number; aligned: number; inferred: number; phrase: number; unaligned: number };
};

export function buildLexicalReport(uses: LexicalUse[]): LexicalReport {
  const single = uses.filter((use) => use.lexical && !use.phrase);
  const content = single.filter((use) => isContentWord(use.token.morph, use.token.strong) && morphInfo(use.token).cls !== 'pron');
  const functional = single.filter((use) => !content.includes(use));
  const grammar = new Map<string, Map<string, number>>();
  for (const use of uses) {
    for (const { kind, zh } of use.grammar) {
      for (const part of kind.split('、')) {
        const counts = grammar.get(part) ?? new Map<string, number>();
        counts.set(zh, (counts.get(zh) ?? 0) + 1);
        grammar.set(part, counts);
      }
    }
  }
  return {
    content: groupReport(content, tokenSenseKey),
    function: groupReport(functional, (token) => `${token.strong.replace(/[A-Z]$/, '')} ${token.lemma}`),
    grammar: [...grammar].map(([kind, counts]) => ({
      kind, total: [...counts.values()].reduce((sum, count) => sum + count, 0),
      zh: [...counts].map(([zh, count]) => ({ zh, count })).sort((a, b) => b.count - a.count),
    })).sort((a, b) => b.total - a.total),
    counts: {
      words: uses.length,
      aligned: uses.filter((use) => use.lexical).length,
      inferred: uses.filter((use) => use.lexical && use.inferred).length,
      phrase: uses.filter((use) => use.phrase).length,
      unaligned: uses.filter((use) => !use.lexical).length,
    },
  };
}

