/**
 * UBS 中文词典里「这一处用的是哪个义项」：编辑器「词典」页标出本处义项，翻译 briefing 只给本处义项的简义与释义。
 */
import type { BibleDb, LexiconEntry, LexiconSense, Token } from './db.js';

/** UBS 出处码 BBBCCCVVVWWWWW 的一节，写成 Macula 编号的节前缀（o / n + 书 2 + 章 3 + 节 3）。 */
export function maculaVersePrefix(ref: string): string | null {
  const match = /^(\d{3})(\d{3})(\d{3})/.exec(ref);
  if (!match) return null;
  const book = Number(match[1]);
  return `${book <= 39 ? 'o' : 'n'}${String(book).padStart(2, '0')}${match[2]}${match[3]}`;
}

/**
 * 本处用的是哪个义项：新约按 LN 号（token.sense 即 LN，可能是空格分隔的几个，取第一个对得上的）；
 * 旧约 UBS 词典与 Macula 的义项编号不是一套，改看哪个义项的出处含本节（按 Macula 的节号，即希伯来节号），只有一个时才算。
 * 对不上时为 -1。
 */
export function hereSense(senses: LexiconSense[], token: Pick<Token, 'id' | 'sense'>, maculaIds: string[]): number {
  if (token.id.startsWith('n')) {
    for (const code of token.sense?.split(/\s+/) ?? []) {
      const index = senses.findIndex((sense) => sense.code === code);
      if (index >= 0) return index;
    }
    return -1;
  }
  const verses = new Set(maculaIds.map((id) => id.slice(0, 9)));
  const hits = senses.flatMap((sense, index) => (sense.refs.some((ref) => verses.has(maculaVersePrefix(ref) ?? '')) ? [index] : []));
  return hits.length === 1 ? hits[0] : -1;
}

export function parseSenses(json: string | null | undefined): LexiconSense[] {
  if (!json) return [];
  try {
    return JSON.parse(json) as LexiconSense[];
  } catch {
    return [];
  }
}

/** 这个词在 UBS 中文词典里的词条与本处义项（对不上义项时 sense 为 null）；没有词条时为 null。 */
export function ubsSenseAt(db: BibleDb, token: Token): { entry: LexiconEntry; senses: LexiconSense[]; sense: LexiconSense | null } | null {
  const entry = db.lookupLexicon(token.strong).find((item) => item.source === 'UBS-zh');
  if (!entry) return null;
  const senses = parseSenses(entry.senses);
  const index = hereSense(senses, token, db.maculaIds(token.id));
  return { entry, senses, sense: index >= 0 ? senses[index] : null };
}
