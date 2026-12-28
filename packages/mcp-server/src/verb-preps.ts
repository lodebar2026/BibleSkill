/**
 * 动词带的介词没有关联到译文的候选：介词的意思并进了动词的译法（ἴσχυσεν κατ᾽ αὐτῶν「胜过他们」），
 * 用词对照却只写了动词。句法树给出动词所在子句的介词（隔开的也算），词级对照里没有着落的才列出，
 * 再按学术词典整篇词条分档。只列清单：介词的意思是否真的并进了动词，要看译文定。
 */
import { alignmentCells, ensureAlignment, inTokenRanges, isContentWord, rowWords, toBcv, type BibleDb, type LexiconTool, type Token, type WorkFileStore } from '@bs/core';
import { articleText, citationPositions } from './citation-sense.js';
import type { ExtClient } from './ext-client.js';
import { fullArticle, ruleResources } from './ext-lexicon.js';

/**
 * verse：词典在本节出处前写了这个介词；pattern：没写在本节，但词条列有这个介词的搭配（κατά τινος、w. εἰς）；
 * none：词典没提这个搭配，多半是时间、处所状语；unknown：没查词典或词典里没有这个词。
 */
export type PrepEvidence = { level: 'verse' | 'pattern' | 'none' | 'unknown'; quote?: string };

export type VerbPrepCandidate = {
  clauseId: string;
  verb: Token;
  prep: Token;
  /** 动词现在的译法、本行译文。 */
  zh: string;
  text: string;
  /** 从动词到介词的原文，中间隔着别的词时照写。 */
  surface: string;
  /** 改成关联两个词时 tokens 的写法。 */
  tokens: string;
  evidence: PrepEvidence;
};

/** 去掉重音、smooth breathing，保留粗气符（ἐν 与 ἕν、εἰς 与 εἷς 要分开），小写。 */
const bare = (text: string) => text.normalize('NFD').replace(/(?!\u0314)\p{M}/gu, '').toLowerCase();

/** 介词在元音前的省音形。 */
const ELIDED: Record<string, string[]> = {
  απο: ['απ', 'αφ'], επι: ['επ', 'εφ'], κατα: ['κατ', 'καθ'], μετα: ['μετ', 'μεθ'], παρα: ['παρ'], δια: ['δι'], αντι: ['αντ', 'ανθ'], ανα: ['αν'],
  εκ: ['εξ'], [bare('ὑπό')]: [bare('ὑπ'), bare('ὑφ')],
};

/** 希伯来文、亚兰文介词按 Strong 号对到词典里的写法（只去重音符，元音要留：אֶל 与 אֵל、עִם 与 עַם 要分开）。 */
const HEBREW: Array<{ strong: RegExp; forms: string[] }> = [
  { strong: /^H9003/, forms: ['בְּ', 'בְ', 'ב'] },
  { strong: /^H9005/, forms: ['לְ', 'ל'] },
  { strong: /^H9004/, forms: ['כְּ', 'כְ', 'כ'] },
  { strong: /^H(?:9006|4480|4481)/, forms: ['מִן', 'מִ', 'מ'] },
  { strong: /^H592[12]/, forms: ['עַל'] },
  { strong: /^H0413/, forms: ['אֶל'] },
  { strong: /^H0854/, forms: ['אֵת', 'אֶת'] },
  { strong: /^H597[34]/, forms: ['עִם'] },
  { strong: /^H570[45]/, forms: ['עַד'] },
];
const points = (text: string) => text.normalize('NFD').replace(/[\u0591-\u05af\u05bd]/g, '');

/** 词典里认介词用的名字：希腊文用原形，希伯来文用上表的第一种写法。 */
const prepName = (prep: Pick<Token, 'strong' | 'lemma'>) => HEBREW.find((item) => item.strong.test(prep.strong))?.forms[0] ?? prep.lemma;

/** 纯文本词条里各个希伯来文介词出现处。 */
function hebrewPreps(text: string): Array<{ name: string; start: number; end: number }> {
  return [...text.matchAll(/[א-ת][א-ת\p{M}]*/gu)].flatMap((match) => {
    const item = HEBREW.find(({ forms }) => forms.some((form) => points(form) === points(match[0])));
    return item ? [{ name: item.forms[0], start: match.index!, end: match.index! + match[0].length }] : [];
  });
}

/**
 * 希伯来文词典（HALOT、CDCH）把介词写在出处前：with בְּ Dt 28:52 Ju 9:26；with עַל 2K 18:20；לְ of obj. Gn 45:26。
 * 出处前最近的一个介词才是为它写的；CDCH 另有写在出处后括号里的（Jg 3:12 ( + עַל against)）。
 */
function hebrewEvidence(text: string, bcv: number, name: string): PrepEvidence {
  const preps = hebrewPreps(text);
  for (const end of citationPositions(text, bcv)) {
    const after = preps.find((prep) => prep.start >= end);
    if (after?.name === name && /^\s*\(\s*\+\s*$/.test(text.slice(end, after.start))) return { level: 'verse', quote: text.slice(Math.max(0, end - 25), after.end + 25).trim() };
    // 义项号、分号隔开的是另一种用法
    const from = Math.max(end - VERSE_WINDOW, 0);
    const last = preps.filter((prep) => prep.start >= from && prep.end <= end).at(-1);
    if (last?.name === name && !/;|—|\b\d+[a-z]?\. /.test(text.slice(last.end, end))) return { level: 'verse', quote: text.slice(Math.max(0, last.start - 30), end).trim() };
  }
  const pattern = preps.find((prep) => prep.name === name
    && (/(?:\bwith|\bw\.|\+|\()\s*$/.test(text.slice(0, prep.start)) || /^\s*of (?:obj|place|dir)/.test(text.slice(prep.end))));
  return pattern ? { level: 'pattern', quote: text.slice(Math.max(0, pattern.start - 30), pattern.end + 45).trim() } : { level: 'none' };
}

/** 介词在纯文本词条里的各出现处。 */
function prepPositions(text: string, lemma: string): Array<{ start: number; end: number }> {
  const forms = new Set([bare(lemma), ...(ELIDED[bare(lemma)] ?? [])]);
  // 省音符 ᾽ 也属希腊文字，但不是字母，不能算进词里
  return [...text.matchAll(/(?:(?=\p{Script=Greek})\p{L}|\p{M})+/gu)].filter((match) => forms.has(bare(match[0])))
    .map((match) => ({ start: match.index!, end: match.index! + match[0].length }));
}

/** 本节出处前多近算是为本节写的搭配。 */
const VERSE_WINDOW = 160;
const MARKER = /[①-⑳ⓐ-ⓩ]/gu;

/** 按整篇词条给「动词 + 介词」定档；lemma 是希腊文介词的原形，或希伯来文介词在词典里的写法。 */
export function prepEvidence(html: string, bcv: number, lemma: string): PrepEvidence {
  const text = articleText(html).replace(/[\u27ea\u27eb]/g, '').replace(/\s+/g, ' ');
  if (/^[א-ת]/.test(lemma)) return hebrewEvidence(text, bcv, lemma);
  const preps = prepPositions(text, lemma);
  // 开头落在词中间时从下一个词起
  const quote = (from: number, to: number) => (from > 0 ? text.slice(from - 1, to).replace(/^\S+\s/, '') : text.slice(from, to)).trim();
  for (const end of citationPositions(text, bcv)) {
    const marker = [...text.slice(0, end).matchAll(MARKER)].at(-1)?.index ?? 0;
    const from = Math.max(marker, end - VERSE_WINDOW);
    const near = preps.filter((prep) => prep.start >= from && prep.end <= end).at(-1);
    if (near) return { level: 'verse', quote: quote(Math.max(from, near.start - 25), end) };
  }
  // 词典写搭配的格式：介词后接 τινος / τινι / τινα / τι，或前面有 w. / with / foll. by
  const pattern = preps.find((prep) => /^[᾽’ʼ']?\s*(?:τιν[οόιίαά]ς?|τι|τὶ|τί)(?![\p{L}\p{M}])/u.test(text.slice(prep.end))
    || /(?:\bw\.|\bwith|\bfoll\. by)\s*$/.test(text.slice(0, prep.start)));
  return pattern ? { level: 'pattern', quote: quote(Math.max(0, pattern.start - 30), pattern.end + 45) } : { level: 'none' };
}

/** 查「动词 + 介词」的词典依据；词条在里面按词典与 Strong 缓存，跨章共用。 */
export type PrepEvidenceLookup = (verb: Token, prep: Token) => Promise<PrepEvidence>;

/** 一章里的候选；evidence 不给时不查词典（都记 unknown）；only 只看这几节。 */
export async function chapterVerbPreps(
  deps: { db: BibleDb; store: WorkFileStore; evidence?: PrepEvidenceLookup },
  book: { id: number; name: string }, chapter: number, only?: (bcv: number) => boolean,
): Promise<VerbPrepCandidate[]> {
  const { db, store } = deps;
  const [from, to] = [toBcv(book.id, chapter, 0), toBcv(book.id, chapter, 999)];
  const [texts, clauses] = await Promise.all([store.readClauseTexts(book.name, chapter), store.readClauseEntities(book.name, chapter)]);
  if (texts.length === 0) return [];
  const tokens = db.tokensInRange(from, to);
  const byId = new Map(tokens.map((token) => [token.id, token]));
  const { file } = await ensureAlignment(store, book.name, chapter, tokens, { write: false });
  const cells = alignmentCells(file);
  const rowOf = new Map<string, string>();
  for (const [key, words] of rowWords(texts, clauses, tokens)) words.forEach((word) => rowOf.set(word.id, key));
  const textOf = new Map(texts.map((text) => [`${text.bcv}${text.sub}`, text]));

  const found: VerbPrepCandidate[] = [];
  for (const pair of db.verbPrepositions(from, to)) {
    const [verb, prep] = [byId.get(pair.verb), byId.get(pair.prep)];
    const key = rowOf.get(pair.verb);
    if (verb && only && !only(verb.bcv)) continue;
    if (!verb || !prep || !key || rowOf.get(pair.prep) !== key || !isContentWord(verb.morph, verb.strong)) continue;
    const text = textOf.get(key)!;
    // 介词已有着落（有 rendering，或词级对照对上了字）的不列
    if (text.renderings.some((item) => inTokenRanges(item.tokens, prep.id))) continue;
    if ((cells.get(key) ?? []).some((cell) => cell.w.split(' ').includes(prep.id) || cell.g.split(' ').includes(prep.id))) continue;
    const rendering = text.renderings.find((item) => inTokenRanges(item.tokens, verb.id));
    if (!rendering || rendering.zh === '∅') continue;
    const [first, last] = [verb.id, prep.id].sort();
    const between = tokens.filter((token) => token.id >= first && token.id <= last);
    const adjacent = between.length === 2 && rendering.tokens === verb.id;
    found.push({
      clauseId: key, verb, prep, zh: rendering.zh,
      text: file.rows[key]?.segments.map((segment) => segment.t).join('').replace(/\s*\n\s*/g, ' ') ?? '',
      surface: between.map((token) => token.surface + (token.id.startsWith('o') ? token.after : ' ')).join('').trim(),
      tokens: adjacent ? `${first}-${last}` : [rendering.tokens, prep.id].sort().join(','),
      evidence: await deps.evidence?.(verb, prep) ?? { level: 'unknown' },
    });
  }
  return found;
}

const RANK: Array<PrepEvidence['level']> = ['verse', 'pattern', 'none', 'unknown'];

/** 接扩展学术词典的依据查法；connect 取不到连接时记 unknown。 */
export function lexiconEvidence(db: BibleDb, lexicon: LexiconTool, connect: () => Promise<ExtClient | null>): PrepEvidenceLookup {
  const articles = new Map<string, string | null>();
  const ofResource = async (client: ExtClient, verb: Token, name: string, resource: string): Promise<PrepEvidence> => {
    const key = `${resource}|${verb.strong}|${verb.lemma}`;
    if (!articles.has(key)) {
      // 词条是按词查的，个别词在扩展里没有词号映射：换同一个词的别处出现再查
      let html: string | null = null;
      const errors: string[] = [];
      for (const id of [verb.id, ...db.tokensOfStrong(verb.strong, 6).filter((other) => other !== verb.id)]) {
        const wordId = db.maculaIds(id)[0];
        if (!wordId) continue;
        const article = await fullArticle(client, lexicon, wordId, resource);
        if (article && 'error' in article) {
          errors.push(article.error);
          continue;
        }
        html = article?.html ?? null;
        break;
      }
      if (html === null && errors.length > 0) process.stderr.write(`查不到词条（${verb.lemma}，${resource}）：${errors[0].slice(0, 200)}\n`);
      articles.set(key, html);
    }
    const html = articles.get(key);
    return html ? prepEvidence(html, verb.bcv, name) : { level: 'unknown' };
  };
  return async (verb, prep) => {
    const client = await connect();
    if (!client) return { level: 'unknown' };
    // 旧约两部词典都查，取依据最足的；新约一部（BDAG）
    const ranked = ruleResources(lexicon, verb) ?? lexicon.briefing ?? [];
    const found: PrepEvidence[] = [];
    for (const resource of verb.id.startsWith('o') ? ranked : ranked.slice(0, 1)) {
      found.push(await ofResource(client, verb, prepName(prep), resource));
    }
    return found.sort((a, b) => RANK.indexOf(a.level) - RANK.indexOf(b.level))[0] ?? { level: 'unknown' };
  };
}

/** 提示最多列几处；其余只给总数。 */
const HINT_LIMIT = 20;

/** 给模型看的提示：只列词典在本节写了搭配的；没有时为 undefined。 */
export function prepHints(candidates: VerbPrepCandidate[]): { total: number; items: Array<{ clauseId: string; verb: string; zh: string; prep: string; merged: string; preposition: string }>; note: string } | undefined {
  const list = candidates.filter((item) => item.evidence.level === 'verse');
  if (list.length === 0) return undefined;
  return {
    total: list.length,
    items: list.slice(0, HINT_LIMIT).map((item) => ({ clauseId: item.clauseId, verb: item.verb.lemma, zh: item.zh, prep: item.prep.lemma, merged: item.tokens, preposition: item.prep.id })),
    note: '词典在本节写了这个「动词 + 介词」搭配，介词却没有关联到译文。只是提醒，译文已照常处理。逐条看译文：介词的意思已并进动词译法（zh）的，用 merged 作 tokens 与动词写成一条；'
      + '介词在译文里另有自己的字的，用 preposition 单独写一条；与后面的词合成一个说法的，与那个词写成一条；是时间、处所状语或译文里没有对应字的不用改。',
  };
}

const LEVELS: Array<{ level: PrepEvidence['level']; title: string; hint: string }> = [
  { level: 'verse', title: '词典在本节写了这个搭配', hint: '介词多半是动词带的；译法已含它的意思就可以关联。' },
  { level: 'pattern', title: '词典列有这个搭配，但没写在本节', hint: '按同类用法推断，要逐条看。' },
  { level: 'unknown', title: '没有词典依据可查', hint: '' },
  { level: 'none', title: '词典没提这个搭配', hint: '多半是时间、处所、方式状语，默认不并入。' },
];

/** 候选清单（Markdown）：按档分节，同一个「动词 + 介词」归在一起。 */
export function verbPrepsMarkdown(candidates: VerbPrepCandidate[], scope: string, date: string): string {
  const lines = [`# 动词＋介词待关联（${scope}）`, '',
    `${date} 生成，共 ${candidates.length} 处。列的是动词所在子句里、译文中没有着落的介词；只供挑选，没有改动译文。`, ''];
  for (const { level, title, hint } of LEVELS) {
    const list = candidates.filter((item) => item.evidence.level === level);
    if (list.length === 0) continue;
    lines.push(`## ${title}（${list.length} 处）`, '', ...(hint ? [hint, ''] : []));
    const groups = new Map<string, VerbPrepCandidate[]>();
    for (const item of list) {
      const key = `${item.verb.lemma} + ${item.prep.lemma}`;
      groups.set(key, [...(groups.get(key) ?? []), item]);
    }
    for (const [key, items] of [...groups].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))) {
      lines.push(`### ${key}（${items.length}）`, '');
      for (const item of items) {
        const quote = item.evidence.quote ? `；词典：${item.evidence.quote}` : '';
        lines.push(`- ${item.clauseId} 「${item.zh}」 ${item.surface} ｜ ${item.text} ｜ \`${item.tokens}\`${quote}`);
      }
      lines.push('');
    }
  }
  return `${lines.join('\n').trimEnd()}\n`;
}
