/**
 * data/bible.sqlite 的表结构。构建端（data-build）建表写入，读取端（core/db.ts）只读打开。
 * 改表结构要同时改 SCHEMA_VERSION，读取端会拒绝打开版本不符的库。
 */
export const SCHEMA_VERSION = 11;

export const SCHEMA_SQL = `
create table meta (key text primary key, value text not null);

-- 主干词流：旧约 TAHOT（L/Q/R 文本，语素级；给了 UXLC 时词形按 UXLC），新约 TAGNT（NA28 中有的词，给了校勘本原文时按它挑）
create table token (
  id text primary key,          -- o010010010072 / n40001001003，见 core/ids.ts
  ref text not null,            -- STEPBible 原始引用 Gen.1.1#07=L
  bcv integer not null,         -- 英文版本节号（NRSV）
  ord integer not null,         -- 节内全序（0 起）
  surface text not null,
  after text not null,          -- 词后的空格/标点（希伯来 maqaf、sof pasuq 等；新约构建时给了校勘本原文则是 UBS5 / NA28 的标点）
  translit text not null,
  lemma text not null,
  strong text not null,         -- 扩展 Strong，如 H7225G；希伯来前缀如 H9003
  morph text not null,          -- 希伯来带语言前缀（HNcfsa）；希腊 Robinson（N-NSF）
  gloss_en text not null,       -- STEPBible 语境译词
  gloss_zh text,                -- Macula mandarin（仅映射上的词）
  sense text,                   -- Macula 义项：旧约 sdbh、新约 ln（仅映射上的词），用词统一按它细分
  editions text,                -- 仅新约：NA28+NA27+SBL+...
  text_type text not null,      -- L / Q(K) / NKO …（STEPBible 原始类型码）
  variant_note text,            -- 拼写/意义异文说明
  significant integer not null,  -- 1 = 有影响翻译的异文（STEPBible 大写标记）
  na_bracket integer not null,   -- 1 = 在 NA28 双括号 [[ ]] 内（编者判为后加、但印在正文中）
  qere integer not null default 0, -- 1 = 旧约读型（Qere），主干按读型读
  ketiv text,                   -- 旧约写型（Ketiv）原文，记在读型词（或有写无读处前一个词）的末语素上
  -- 只在构建时给了校勘本原文（--critical-text，UBS5 / NA28）时有，见 data-build/critical-punctuation.ts
  speech_start integer not null default 0 -- 1 = 引语从这个词开始（NA28 在说话动词后用上点 ·，UBS5 引语首词大写）
);
create index token_bcv on token(bcv, ord);

-- 不进主干的异文词（新约非 NA28 词、旧约 LXX 补入的 X 文本），只供展示与注释
create table variant_token (
  ref text not null,
  bcv integer not null,
  word_no integer not null,
  pos_id text not null,         -- 在主干词序中的位置（同格式词 id），用来判断落在哪个子句
  significant integer not null, -- 1 = 主要译本中有翻译（KJV 底本、其他版本、LXX 补文）
  surface text not null,
  strong text not null,
  morph text not null,
  gloss_en text not null,
  editions text,
  text_type text not null
);
create index variant_token_bcv on variant_token(bcv);

-- 主干词 ↔ Macula 词（Macula 编号空间，不得写进工作文件）
create table token_macula (
  token_id text not null,
  macula_id text not null,
  primary key (token_id, macula_id)
);
create index token_macula_macula on token_macula(macula_id);

-- Macula lowfat 子句组（已换算成主干词 id），作为子句切分的第二意见
create table seed_clause (
  seed_id text primary key,     -- 以 Macula 首词 id 命名：o010010010011
  bcv_first integer not null,
  bcv_last integer not null,
  parent_seed_id text,
  rule text,
  role text,
  attributive integer not null,
  predicate_token text,
  subject_tokens text,          -- Macula 标为主语（role="s"）的直属成分的主干词 id，逗号分隔；无则 null
  tokens text not null          -- 本子句自身（不含嵌套子句）的主干词 id，逗号分隔、有序
);
create index seed_clause_bcv on seed_clause(bcv_first, bcv_last);

-- Macula lowfat 短语树（结构图按它分成分框、折行）：每个 wg 一行，只存结构，不存 Macula 编号
create table syntax_node (
  id integer primary key,
  parent_id integer,            -- 句子顶层的 wg 为 null
  role text,                    -- s / v / vc / o / o2 / io / adv / p / aux …（小写），无则 null
  rule text,                    -- PrepNp、DetCL、S-V-O …
  class text,                   -- cl / np / pp / adjp …（小写）
  clause_type text              -- nominalized 等
);

-- 主干词所在的最低一级 wg 与词本身的 role（一个主干词对上多个 Macula 词时取第一个）
create table token_syntax (
  token_id text primary key,
  node_id integer not null,
  role text
);

-- 分段（可选，构建时给 --paragraphs，如新约 UBS5、旧约 ESV）：段首的主干词与段前的小标题（原样；只用来给长篇分块，不给模型，译文的小标题由模型自拟）
create table paragraph (
  token_id text primary key,    -- 段首词；一节可有多处分段（节中分段）
  bcv integer not null,
  heading text                  -- 没有小标题为 null
);
create index paragraph_bcv on paragraph(bcv);

-- 新约引诗的排法（可选，随 --paragraphs 文件的 lines 给出，如 UBS5 的 q 行）：
-- kind = line（两行以上引诗的行首，level 为缩进级 1–3）| short（一行的短诗句）| end（引诗结束、正文接回处）
create table verse_line (
  token_id text primary key,
  bcv integer not null,
  kind text not null,
  level integer
);
create index verse_line_bcv on verse_line(bcv);

create table lexicon (
  strong text not null,         -- TBESH/TBESG 用扩展 Strong；UBS 用基础号（H0430/A0002/G0976）
  source text not null,         -- TBESH | TBESG | UBS-zh
  lemma text not null,
  translit text,
  pos text,
  gloss text not null,
  definition text not null,
  senses text                   -- 仅 UBS-zh：逐义项 JSON（id、LN 号、简义、释义、语义域、出处），见 core/db.ts LexiconSense
);
create index lexicon_strong on lexicon(strong);

create table morph_code (code text primary key, expansion text not null);

-- 圣经专名（STEPBible TIPNR，CC BY；可选：--step 目录里有 Proper Nouns/TIPNR*.txt 才有，没有这三张表的库照常可用）。
-- 「背景」面板的公开数据：人物与地点的英文简介、地点坐标（OpenBible）、近亲；专名词按 (strong, bcv) 对到实体。
create table tipnr_entity (
  id text primary key,          -- UniqueName，如 Joseph@Gen.30.24-Rev
  kind text not null,           -- person | place
  name text not null,
  summary text not null,        -- 一句话简介（英文）
  article text not null,        -- 短文 HTML：<p> 与经文链接 <a data-bcv="起-止">
  lat real,
  lon real,
  family text not null          -- JSON [{ id, relation: father|mother|sibling|spouse|child }]
);
create table tipnr_ref (entity_id text not null, bcv integer not null, primary key (entity_id, bcv));
create index tipnr_ref_bcv on tipnr_ref(bcv);
create table tipnr_strong (strong text not null, entity_id text not null, primary key (strong, entity_id));

-- 构建过程中对不上、被舍弃或作了判断的地方。STEPBible 许可要求记录对数据的改动，这里即是记录。
create table build_report (kind text not null, ref text not null, detail text not null);
create index build_report_kind on build_report(kind);
`;
