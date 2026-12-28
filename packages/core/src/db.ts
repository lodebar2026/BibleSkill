/**
 * data/bible.sqlite 只读访问。MCP server 与 viewer 共用。
 */
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { SCHEMA_VERSION } from './db-schema.js';
import { applyMorphOverride, type MorphOverride } from './morph-overrides.js';
import { framePart } from './frame.js';
import type { TipnrRow } from './background.js';

export type Token = {
  id: string;
  ref: string;
  bcv: number;
  ord: number;
  surface: string;
  after: string;
  translit: string;
  lemma: string;
  strong: string;
  morph: string;
  glossEn: string;
  glossZh: string | null;
  sense: string | null;
  editions: string | null;
  textType: string;
  variantNote: string | null;
  significant: boolean;
  /** 在 NA28 双括号内。 */
  naBracket: boolean;
  /** 旧约读型（Qere）。 */
  qere: boolean;
  /** 旧约写型（Ketiv）原文，跟在这个词后面展示；没有为 null。 */
  ketiv: string | null;
  /** 引语从这个词开始（按校勘本标点：NA28 说话动词后的上点 ·，UBS5 引语首词大写）。 */
  speechStart: boolean;
  /** 工作目录的词法覆盖改过时：数据库原来的词法（morph 已是覆盖后的）。 */
  morphOriginal?: string;
  /** 词法覆盖的理由。 */
  morphNote?: string;
};

/**
 * 新约 editions 列里的版本名。词序不同的版本带位移标记（`NA28»1`、`TR«3`），
 * 仍算有这个词，去掉标记再比较。
 */
export function editionNames(editions: string | null | undefined): string[] {
  return editions ? editions.split('+').map((edition) => edition.replace(/[«»]\d+$/, '')) : [];
}

export type SeedClause = {
  seedId: string;
  bcvFirst: number;
  bcvLast: number;
  parentSeedId: string | null;
  rule: string | null;
  role: string | null;
  attributive: boolean;
  predicateToken: string | null;
  /** Macula 标为主语的直属成分；无明示主语为空数组。 */
  subjectTokens: string[];
  tokens: string[];
};

/** Macula 短语树的一个结点（wg）。 */
export type SyntaxNode = { id: number; role: string | null; rule: string | null; cls: string | null; clauseType: string | null };

/** 一个主干词在短语树上的位置：词本身的 role，与从句子顶层到所在 wg 的祖先链。 */
export type TokenSyntax = { role: string | null; path: SyntaxNode[] };

export type LexiconEntry = {
  strong: string;
  source: string;
  lemma: string;
  translit: string | null;
  pos: string | null;
  gloss: string;
  definition: string;
  /** 仅 UBS-zh：逐义项 JSON（LexiconSense[]）。 */
  senses?: string | null;
};

/** UBS 词典的一个义项。code 是新约的 LN 号（旧约为空）；refs 是 UBS 出处码 BBBCCCVVVWWWWW（旧约按希伯来节号）。 */
export type LexiconSense = {
  id: string;
  code: string;
  gloss: string;
  def: string;
  domains: string[];
  subDomains: string[];
  coreDomains: string[];
  refs: string[];
};

/** 段首：段首词与段前的小标题（没有为 null）。 */
export type ParagraphBreak = { tokenId: string; bcv: number; heading: string | null };
/** 新约引诗的排法：line 为两行以上引诗的行首（level 缩进级），short 为一行的短诗句起点，end 为引诗结束、正文接回处。 */
export type VerseLine = { tokenId: string; bcv: number; kind: 'line' | 'short' | 'end'; level: number | null };

const TOKEN_COLUMNS = `id, ref, bcv, ord, surface, after, translit, lemma, strong, morph,
  gloss_en as glossEn, gloss_zh as glossZh, sense, editions, text_type as textType, variant_note as variantNote, significant,
  na_bracket as naBracket, qere, ketiv, speech_start as speechStart`;

/** sqlite 布尔列是 0/1。 */
function toToken(row: unknown): Token {
  const record = row as Omit<Token, 'significant' | 'naBracket' | 'qere' | 'speechStart'> & { significant: number; naBracket: number; qere: number; speechStart: number };
  return { ...record, significant: record.significant === 1, naBracket: record.naBracket === 1, qere: record.qere === 1, speechStart: record.speechStart === 1 };
}

export class BibleDb {
  private readonly db: DatabaseSync;
  private morphOverrides: () => ReadonlyMap<string, MorphOverride> = () => new Map();

  constructor(readonly filePath: string) {
    if (!existsSync(filePath)) {
      throw new Error(`找不到数据库 ${filePath}：先运行 pnpm data:build`);
    }
    this.db = new DatabaseSync(filePath, { readOnly: true });
    const row = this.db.prepare(`select value from meta where key = 'schema_version'`).get() as { value: string } | undefined;
    if (Number(row?.value) !== SCHEMA_VERSION) {
      throw new Error(`数据库 schema 版本 ${row?.value ?? '未知'} 与程序 ${SCHEMA_VERSION} 不符：重新运行 pnpm data:build`);
    }
  }

  /** 新约标点的来源：构建时给了校勘本原文为其来源（'UBS5'、'NA28'，两份都用上时 'UBS5+NA28'），否则 'THGNT'。 */
  punctuationSource(): string {
    const row = this.db.prepare(`select value from meta where key = 'punctuation_source'`).get() as { value: string } | undefined;
    return row?.value || 'THGNT';
  }

  /** 读词时套用的词法覆盖（工作目录 morph-overrides.json，见 morph-overrides.ts）。 */
  setMorphOverrides(source: () => ReadonlyMap<string, MorphOverride>): void {
    this.morphOverrides = source;
  }

  tokensInRange(startBcv: number, endBcv: number): Token[] {
    const overrides = this.morphOverrides();
    return this.db
      .prepare(`select ${TOKEN_COLUMNS} from token where bcv between ? and ? order by bcv, ord`)
      .all(startBcv, endBcv)
      .map((row) => applyMorphOverride(toToken(row), overrides));
  }

  /**
   * 一节里不进主干的新约异文词，补成与主干词同样的字段（异文表不记词条与转写：词条借同一 Strong 号的主干词，转写留空）。
   * id 是它在主干词序里的位置：与某个主干词相同就是替换那个词，否则是多出来的词。
   */
  variantsOfVerse(bcv: number): Token[] {
    const rows = this.db.prepare(`select pos_id as id, ref, bcv, surface, strong, morph, gloss_en as glossEn, editions, text_type as textType, significant
      from variant_token where bcv = ? and pos_id like 'n%' order by pos_id`).all(bcv) as Array<Pick<Token, 'id' | 'ref' | 'bcv' | 'surface' | 'strong' | 'morph' | 'glossEn' | 'editions' | 'textType'> & { significant: number }>;
    const lemma = this.db.prepare('select lemma from token where strong = ? limit 1');
    return rows.map((row) => ({
      ...row, ord: 0, after: ' ', translit: '', lemma: (lemma.get(row.strong) as { lemma: string } | undefined)?.lemma ?? row.surface, glossZh: null, sense: null,
      variantNote: null, significant: row.significant === 1, naBracket: false, qere: false, ketiv: null, speechStart: false,
    }));
  }

  /** 有这个 Strong 的各节（不带后缀的基本号含所有后缀变体），按经文次序。 */
  versesWithStrong(strong: string): number[] {
    const rows = /[A-Za-z]$/.test(strong)
      ? this.db.prepare('select distinct bcv from token where strong = ? order by bcv').all(strong)
      : this.db.prepare(`select distinct bcv from token where strong = ? or strong glob ? order by bcv`).all(strong, `${strong}[A-Za-z]`);
    return (rows as Array<{ bcv: number }>).map((row) => row.bcv);
  }

  tokensByIds(ids: string[]): Map<string, Token> {
    const result = new Map<string, Token>();
    const overrides = this.morphOverrides();
    const statement = this.db.prepare(`select ${TOKEN_COLUMNS} from token where id = ?`);
    for (const id of ids) {
      const row = statement.get(id);
      if (row) {
        result.set(id, applyMorphOverride(toToken(row), overrides));
      }
    }
    return result;
  }

  /** 这些词在短语树上的位置；没挂上树的词（未对齐、NA28 有而 SBL 没有）不在结果里。 */
  syntaxForTokens(ids: string[]): Map<string, TokenSyntax> {
    const result = new Map<string, TokenSyntax>();
    const leaf = this.db.prepare('select node_id as nodeId, role from token_syntax where token_id = ?');
    const chain = this.db.prepare(`with recursive up(id, parent_id, role, rule, class, clause_type, depth) as (
        select id, parent_id, role, rule, class, clause_type, 0 from syntax_node where id = ?
        union all
        select n.id, n.parent_id, n.role, n.rule, n.class, n.clause_type, up.depth + 1 from syntax_node n join up on n.id = up.parent_id)
      select id, role, rule, class as cls, clause_type as clauseType from up order by depth desc`);
    const paths = new Map<number, SyntaxNode[]>();
    for (const id of ids) {
      const row = leaf.get(id) as { nodeId: number; role: string | null } | undefined;
      if (!row) {
        continue;
      }
      if (!paths.has(row.nodeId)) {
        paths.set(row.nodeId, chain.all(row.nodeId) as unknown as SyntaxNode[]);
      }
      result.set(id, { role: row.role, path: paths.get(row.nodeId)! });
    }
    return result;
  }

  /**
   * 动词的搭配（术语表的 frame 用）：在 Macula 句法树上找动词所在的子句，取子句直属的介词短语的介词（PrepNp 里的介词词）
   * 与宾语（role o / o2，直属的词或成分）。返回各项的比较形式（见 framePart）：介词原形去元音、obj、obj2。
   * 只给作谓语的动词（role v）；不在树上、上面没有子句的词不在结果里。
   */
  clauseFrames(ids: string[]): Map<string, string[]> {
    const result = new Map<string, string[]>();
    const clauseOf = this.db.prepare(`with recursive up(id, parent_id, cls, depth) as (
        select n.id, n.parent_id, n.class, 0 from token_syntax ts join syntax_node n on n.id = ts.node_id where ts.token_id = ?
        union all
        select n.id, n.parent_id, n.class, up.depth + 1 from syntax_node n join up on n.id = up.parent_id)
      select id from up where cls = 'cl' order by depth limit 1`);
    const children = this.db.prepare('select id, role, class as cls from syntax_node where parent_id = ?');
    const directTokens = this.db.prepare('select ts.role, t.lemma, t.morph from token_syntax ts join token t on t.id = ts.token_id where ts.node_id = ? order by t.id');
    // 只认作谓语的动词（Macula role v）；作名词、定语的分词不在子句的谓语位置上，子句的介词短语不是它带的
    const predicate = this.db.prepare(`select t.morph from token t join token_syntax ts on ts.token_id = t.id where t.id = ? and ts.role = 'v'`);
    const byClause = new Map<number, string[]>();
    for (const id of ids) {
      const token = predicate.get(id) as { morph: string } | undefined;
      if (!token || !/^([HA]V|V-)/.test(token.morph)) continue;
      const clause = (clauseOf.get(id) as { id: number } | undefined)?.id;
      if (clause === undefined) continue;
      if (!byClause.has(clause)) {
        const features = new Set<string>();
        for (const row of directTokens.all(clause) as Array<{ role: string | null }>) {
          if (row.role === 'o' || row.role === 'o2') features.add(row.role === 'o' ? 'obj' : 'obj2');
        }
        for (const child of children.all(clause) as Array<{ id: number; role: string | null; cls: string | null }>) {
          if (child.role === 'o' || child.role === 'o2') features.add(child.role === 'o' ? 'obj' : 'obj2');
          if (child.cls !== 'pp') continue;
          // 介词是介词短语直属的第一个介词词（前缀 בְּ、לְ 也是单独的词）
          const prep = (directTokens.all(child.id) as Array<{ lemma: string; morph: string }>)
            .find((row) => /^[HA]R/.test(row.morph) || row.morph === 'PREP');
          if (prep) features.add(framePart(prep.lemma));
        }
        byClause.set(clause, [...features].sort());
      }
      result.set(id, byClause.get(clause)!);
    }
    return result;
  }

  /**
   * 范围内动词带的介词：[动词词 id, 介词词 id]，新旧约都认；旧约并列的介词短语各算一个，介词后接不定式的不算。与 clauseFrames 同一套认法（介词短语直属动词所在的子句），
   * 从介词往上找，中间隔着别的词也认得出（徒 3:26 ἀποστρέφειν ἕκαστον ἀπό）。Macula 不分补语与状语，时间、处所的也在内。
   */
  verbPrepositions(startBcv: number, endBcv: number): Array<{ verb: string; prep: string }> {
    const words = this.db.prepare(`select t.id, t.morph, ts.role, ts.node_id as nodeId from token t join token_syntax ts on ts.token_id = t.id
      where t.bcv between ? and ? and (t.morph = 'PREP' or t.morph glob '[HA]R*' or ((t.morph like 'V-%' or t.morph glob '[HA]V*') and ts.role = 'v')) order by t.id`)
      .all(startBcv, endBcv) as Array<{ id: string; morph: string; nodeId: number }>;
    const nodeOf = this.db.prepare('select parent_id as parentId, class as cls, rule from syntax_node where id = ?');
    const isPrep = (morph: string) => morph === 'PREP' || /^[HA]R/.test(morph);
    const verbs = new Map<number, string[]>();
    for (const word of words.filter((item) => !isPrep(item.morph))) {
      let id: number | null = word.nodeId;
      while (id !== null) {
        const node = nodeOf.get(id) as { parentId: number | null; cls: string | null } | undefined;
        if (!node) break;
        if (node.cls === 'cl') {
          verbs.set(id, [...(verbs.get(id) ?? []), word.id]);
          break;
        }
        id = node.parentId;
      }
    }
    const taken = new Set<number>();
    const pairs: Array<{ verb: string; prep: string }> = [];
    for (const word of words.filter((item) => isPrep(item.morph))) {
      const node = nodeOf.get(word.nodeId) as { parentId: number | null; cls: string | null; rule: string | null } | undefined;
      if (node?.cls !== 'pp' || node.parentId === null || taken.has(word.nodeId)) continue;
      taken.add(word.nodeId);
      let clause: number = node.parentId;
      if (/^[HA]R/.test(word.morph)) {
        // לְ + 不定式是另一个动词子句，不是搭配
        if (node.rule === 'PrepCL') continue;
        // 并列的介词短语（מֵאַרְצְךָ וּמִמּוֹלַדְתְּךָ）外面还套着一层 pp；套在另一个介词里的（מֵעַל）归外层那个介词
        for (let outer = nodeOf.get(clause) as typeof node; outer?.cls === 'pp' && outer.parentId !== null && !outer.rule?.startsWith('Prep');) {
          clause = outer.parentId;
          outer = nodeOf.get(clause) as typeof node;
        }
      }
      for (const verb of verbs.get(clause) ?? []) pairs.push({ verb, prep: word.id });
    }
    return pairs;
  }

  seedsInRange(startBcv: number, endBcv: number): SeedClause[] {
    const rows = this.db
      .prepare(`select seed_id as seedId, bcv_first as bcvFirst, bcv_last as bcvLast, parent_seed_id as parentSeedId,
          rule, role, attributive, predicate_token as predicateToken, subject_tokens as subjectTokens, tokens
        from seed_clause where bcv_last >= ? and bcv_first <= ? order by seed_id`)
      .all(startBcv, endBcv) as Array<Omit<SeedClause, 'attributive' | 'tokens' | 'subjectTokens'> & { attributive: number; tokens: string; subjectTokens: string | null }>;
    return rows.map((row) => ({
      ...row,
      attributive: row.attributive === 1,
      subjectTokens: row.subjectTokens ? row.subjectTokens.split(',') : [],
      tokens: row.tokens.split(','),
    }));
  }

  /**
   * 按扩展 Strong 查词典：TBESH/TBESG 精确匹配扩展号，UBS 中文按基础号
   * （希伯来与亚兰文在 STEPBible 里都用 H 号，UBS 亚兰词条用 A 号，两种都查）。
   */
  lookupLexicon(strong: string): LexiconEntry[] {
    const base = strong.slice(0, 5);
    const candidates = [strong, base];
    if (base.startsWith('H')) {
      candidates.push(`A${base.slice(1)}`);
    }
    const placeholders = candidates.map(() => '?').join(', ');
    return this.db
      .prepare(`select strong, source, lemma, translit, pos, gloss, definition, senses from lexicon
        where strong in (${placeholders}) order by case source when 'UBS-zh' then 0 else 1 end, strong`)
      .all(...candidates) as LexiconEntry[];
  }

  /** 主干词对应的 Macula 词 id（Macula 编号空间，只在运行时传给扩展，不得写进工作文件）。 */
  maculaIds(tokenId: string): string[] {
    return (this.db.prepare('select macula_id as id from token_macula where token_id = ? order by macula_id').all(tokenId) as Array<{ id: string }>).map((row) => row.id);
  }

  /** Macula 词 id 对应的主干词 id（maculaIds 的反查）；映射不上为 undefined。 */
  tokenOfMacula(maculaId: string): string | undefined {
    const row = this.db.prepare('select token_id as id from token_macula where macula_id = ? order by token_id limit 1').get(maculaId) as { id: string } | undefined;
    return row?.id;
  }

  /** 用这个 Strong 号（带后缀）的前几个词。 */
  tokensOfStrong(strong: string, limit: number): string[] {
    return (this.db.prepare('select id from token where strong = ? order by id limit ?').all(strong, limit) as Array<{ id: string }>).map((row) => row.id);
  }

  /** 用这个 Strong 号（带后缀）的第一个词；没有为 undefined。 */
  firstTokenOfStrong(strong: string): string | undefined {
    const row = this.db.prepare('select id from token where strong = ? order by id limit 1').get(strong) as { id: string } | undefined;
    return row?.id;
  }

  hasToken(id: string): boolean {
    return this.db.prepare('select 1 from token where id = ?').get(id) !== undefined;
  }

  /** 一节里第 ord 个词（0 起）的 id。 */
  tokenAtOrd(bcv: number, ord: number): string | undefined {
    const row = this.db.prepare('select id from token where bcv = ? and ord = ?').get(bcv, ord) as { id: string } | undefined;
    return row?.id;
  }

  /** 同一节里下一个词的词法代码；节末的词为 null。 */
  nextMorph(token: Pick<Token, 'bcv' | 'ord'>): string | null {
    const row = this.db.prepare('select morph from token where bcv = ? and ord = ?').get(token.bcv, token.ord + 1) as { morph: string } | undefined;
    return row?.morph ?? null;
  }

  /**
   * Macula 编号的一节（`o` / `n` + 书 2 + 章 3 + 节 3，旧约希伯来节号）换成本库的英文节号 bcv；
   * 找不到映射上的词时为 null。
   */
  bcvOfMaculaVerse(prefix: string): number | null {
    const row = this.db.prepare(`select t.bcv from token_macula m join token t on t.id = m.token_id
      where m.macula_id >= ? and m.macula_id < ? order by m.macula_id limit 1`).get(prefix, `${prefix}~`) as { bcv: number } | undefined;
    return row?.bcv ?? null;
  }

  /** 范围内的分段，按词序。 */
  paragraphsInRange(startBcv: number, endBcv: number): ParagraphBreak[] {
    return this.db
      .prepare('select token_id as tokenId, bcv, heading from paragraph where bcv between ? and ? order by token_id')
      .all(startBcv, endBcv) as ParagraphBreak[];
  }

  /** 范围内的引诗排法，按词序。 */
  verseLinesInRange(startBcv: number, endBcv: number): VerseLine[] {
    return this.db
      .prepare('select token_id as tokenId, bcv, kind, level from verse_line where bcv between ? and ? order by token_id')
      .all(startBcv, endBcv) as VerseLine[];
  }

  /** 范围内各节的首词与末词后的标点（旧约 פ / ס 段落记号就在这里），按节序。 */
  verseEdges(startBcv: number, endBcv: number): Array<{ bcv: number; firstId: string; lastAfter: string }> {
    const rows = this.db.prepare('select bcv, id, after from token where bcv between ? and ? order by id').all(startBcv, endBcv) as Array<{ bcv: number; id: string; after: string }>;
    const result: Array<{ bcv: number; firstId: string; lastAfter: string }> = [];
    for (const row of rows) {
      const last = result.at(-1);
      if (last?.bcv === row.bcv) {
        last.lastAfter = row.after;
      } else {
        result.push({ bcv: row.bcv, firstId: row.id, lastAfter: row.after });
      }
    }
    return result;
  }

  /** 这卷书的最后一节（bcv）；数据库里没有这卷书为 undefined。 */
  lastVerseOfBook(bookId: number): number | undefined {
    const low = bookId * 1_000_000;
    const row = this.db.prepare('select max(bcv) as bcv from token where bcv between ? and ?').get(low, low + 999_999) as { bcv: number | null };
    return row.bcv ?? undefined;
  }

  /** 这卷书有没有分段数据（构建时给了 --paragraphs，且文件含本书）。有才按它定段首，没有就由模型自拟。 */
  hasParagraphs(bookId: number): boolean {
    const low = bookId * 1_000_000;
    return this.db.prepare('select 1 from paragraph where bcv between ? and ? limit 1').get(low, low + 999_999) !== undefined;
  }

  /** 词法代码的英文展开；两个词合写的（`CONJ + D-APM`）各段展开以「 + 」相连，有一段认不得就不给。 */
  morphExpansion(code: string): string | null {
    if (code.includes(' + ')) {
      const parts = code.split(' + ').map((part) => this.morphExpansion(part));
      return parts.every((part) => part !== null) ? parts.join(' + ') : null;
    }
    const row = this.db.prepare('select expansion from morph_code where code = ?').get(code) as { expansion: string } | undefined;
    return row?.expansion ?? null;
  }

  /** 范围内实际有经文的首末节（整章范围写成 章:0 到 章:999）。 */
  verseBounds(startBcv: number, endBcv: number): { start: number; end: number } | undefined {
    const row = this.db.prepare('select min(bcv) as start, max(bcv) as end from token where bcv between ? and ?').get(startBcv, endBcv) as { start: number | null; end: number | null };
    return row.start !== null && row.end !== null ? { start: row.start, end: row.end } : undefined;
  }

  private tipnr?: boolean;

  /** 构建时导入了圣经专名（TIPNR，可选）。 */
  hasTipnr(): boolean {
    this.tipnr ??= this.db.prepare(`select 1 from sqlite_master where type = 'table' and name = 'tipnr_entity'`).get() !== undefined;
    return this.tipnr;
  }

  tipnrInRange(startBcv: number, endBcv: number): Array<TipnrRow & { bcv: number }> {
    if (!this.hasTipnr()) return [];
    return this.db.prepare(`select e.id, e.kind, e.name, e.summary, e.article, e.lat, e.lon, e.family, r.bcv
      from tipnr_ref r join tipnr_entity e on e.id = r.entity_id where r.bcv between ? and ? order by r.bcv`).all(startBcv, endBcv) as Array<TipnrRow & { bcv: number }>;
  }

  tipnrEntities(ids: string[]): TipnrRow[] {
    if (!this.hasTipnr() || ids.length === 0) return [];
    const statement = this.db.prepare('select id, kind, name, summary, article, lat, lon, family from tipnr_entity where id = ?');
    return ids.flatMap((id) => {
      const row = statement.get(id) as TipnrRow | undefined;
      return row ? [row] : [];
    });
  }

  tipnrTokens(startBcv: number, endBcv: number): Array<{ tokenId: string; bcv: number; entityId: string }> {
    if (!this.hasTipnr()) return [];
    return this.db.prepare(`select t.id as tokenId, t.bcv, s.entity_id as entityId
      from token t
      join tipnr_strong s on s.strong = t.strong
      join tipnr_ref r on r.entity_id = s.entity_id and r.bcv = t.bcv
      where t.bcv between ? and ? order by t.id`).all(startBcv, endBcv) as Array<{ tokenId: string; bcv: number; entityId: string }>;
  }

  close(): void {
    this.db.close();
  }
}
