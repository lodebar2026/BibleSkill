#!/usr/bin/env node
/**
 * 从本地开放数据构建 data/bible.sqlite。
 *
 *   pnpm data:build --step <STEPBible-Data> --macula-hebrew <macula-hebrew> \
 *     --macula-greek <macula-greek> --ubs <ubs-open-license> [--out data/bible.sqlite] [--critical-text <ubs5.json|na28.json> …]
 *     [--paragraphs <paragraphs.json> …] [--uxlc <Tanach.xml/Books>] [--nt-readings <readings.json>]
 *
 * 四个数据目录都必须显式给出；构建产物不进仓库、不分发。
 * --critical-text：校勘本原文（UBS5 / NA28，scripts/fetch-critical-text.mjs 用扩展工具取来），可给多份，逐节取优先的一份
 *     （UBS5 先于 NA28）；新约主干按它挑 TAGNT 的词行（见 critical-text.ts），标点与引语开头也按它（见 critical-punctuation.ts）；
 * 不给时照 TAGNT 版本列（TAGNT 中 NA28 的词），标点照 THGNT。
 * --paragraphs：分段与小标题（格式见 paragraphs.ts），可给多个（如新约 UBS5、旧约 ESV 各一个）；不给时 paragraph 表为空，分段由模型自拟。
 * --uxlc：tanach.us 的 UXLC（Books 目录），旧约词形改以它为准（见 uxlc.ts）；分段文件里没有的旧约书卷按 UXLC 的 פ / ס 分段。
 * --nt-readings：`[{ "ref": "Act.9.12#04", "note": … }]`，点名把 TAGNT 归为异文的词行收进新约主干（译文照它译的）；公开网站的库用它。
 * --step 目录里有 Proper Nouns/TIPNR*.txt 时一并导入圣经专名（「背景」面板的公开数据，见 tipnr.ts），没有就跳过。
 */
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import { SCHEMA_SQL, SCHEMA_VERSION } from '@bs/core';
import { readMorphCodes, readStepLexicon, readUbsLexicon } from './lexicon.js';
import { processMacula } from './macula.js';
import { loadCriticalText, mergeCriticalTexts } from './critical-text.js';
import { applyCriticalPunctuation, markSpeechStarts } from './critical-punctuation.js';
import { loadParagraphs, locateParagraphs, locateVerseLines } from './paragraphs.js';
import { fillMissingLemmas, parseTagnt, parseTahot, type Report, type TokenRow, type VariantRow } from './stepbible.js';
import { parseTipnr, type TipnrEntity } from './tipnr.js';
import { applyUxlc, loadUxlc, uxlcParagraphBreaks } from './uxlc.js';

const { values } = parseArgs({
  options: {
    step: { type: 'string' },
    'macula-hebrew': { type: 'string' },
    'macula-greek': { type: 'string' },
    ubs: { type: 'string' },
    out: { type: 'string', default: 'data/bible.sqlite' },
    'critical-text': { type: 'string', multiple: true },
    paragraphs: { type: 'string', multiple: true },
    uxlc: { type: 'string' },
    'nt-readings': { type: 'string' },
  },
});

function requireDir(name: keyof typeof values): string {
  const value = values[name];
  if (typeof value !== 'string' || !existsSync(value)) {
    throw new Error(`缺少或找不到 --${name} 目录: ${value ?? '(未给出)'}`);
  }
  return path.resolve(value);
}

const stepDir = requireDir('step');
const maculaHebrewDir = requireDir('macula-hebrew');
const maculaGreekDir = requireDir('macula-greek');
const ubsDir = requireDir('ubs');
const uxlcDir = values.uxlc ? requireDir('uxlc') : undefined;
const outPath = path.resolve(values.out ?? 'data/bible.sqlite');
const criticalTextPaths = (values['critical-text'] ?? []).map((file) => path.resolve(file));
for (const file of criticalTextPaths) {
  if (!existsSync(file)) {
    throw new Error(`找不到 --critical-text 文件: ${file}`);
  }
}
const criticalTexts = criticalTextPaths.map((file) => loadCriticalText(file));
const criticalText = criticalTexts.length > 0 ? mergeCriticalTexts(criticalTexts) : undefined;
/** 实际用上的校勘本来源（按优先级），记进 meta 的 punctuation_source。 */
const criticalSources = criticalText ? [...new Set([...criticalText.values()].map((verse) => verse.source))] : [];
const paragraphsPaths = (values.paragraphs ?? []).map((file) => path.resolve(file));
for (const file of paragraphsPaths) {
  if (!existsSync(file)) {
    throw new Error(`找不到 --paragraphs 文件: ${file}`);
  }
}

const readingsPath = values['nt-readings'] ? path.resolve(values['nt-readings']) : undefined;
const ntReadings = new Set(readingsPath ? (JSON.parse(readFileSync(readingsPath, 'utf8')) as Array<{ ref: string }>).map((item) => item.ref) : []);

const reportRows: Array<[string, string, string]> = [];
const report: Report = (kind, ref, detail) => {
  reportRows.push([kind, ref, detail]);
};

function amalgamatedFiles(prefix: 'TAHOT' | 'TAGNT'): string[] {
  const dir = path.join(stepDir, 'Translators Amalgamated OT+NT');
  const files = readdirSync(dir).filter((name) => name.startsWith(prefix) && name.endsWith('.txt'));
  // 按书卷顺序：文件名里的首卷（Gen-Deu、Jos-Est、Job-Sng、Isa-Mal；Mat-Jhn、Act-Rev）
  const order = ['Gen', 'Jos', 'Job', 'Isa', 'Mat', 'Act'];
  return files
    .sort((a, b) => order.findIndex((book) => a.includes(` ${book}-`)) - order.findIndex((book) => b.includes(` ${book}-`)))
    .map((name) => path.join(dir, name));
}

function log(message: string): void {
  process.stderr.write(`${message}\n`);
}

let otTokens: TokenRow[] = [];
const ntTokens: TokenRow[] = [];
const variants: VariantRow[] = [];

for (const file of amalgamatedFiles('TAHOT')) {
  log(`读取 ${path.basename(file)}`);
  parseTahot(file, report, (row) => otTokens.push(row), (row) => variants.push(row));
}
for (const file of amalgamatedFiles('TAGNT')) {
  log(`读取 ${path.basename(file)}`);
  parseTagnt(file, report, (row) => ntTokens.push(row), (row) => variants.push(row), criticalText, ntReadings);
}
if (ntReadings.size > 0) {
  throw new Error(`--nt-readings 里的词行在 TAGNT 里找不到：${[...ntReadings].join('、')}`);
}
fillMissingLemmas(ntTokens, report);
const uxlc = uxlcDir ? loadUxlc(uxlcDir) : undefined;
let uxlcStats: ReturnType<typeof applyUxlc>['stats'] | undefined;
if (uxlc) {
  log('旧约词形改按 UXLC…');
  ({ tokens: otTokens, stats: uxlcStats } = applyUxlc(otTokens, uxlc, report, (row) => variants.push(row)));
}
const paragraphSources = paragraphsPaths.map((file) => loadParagraphs(file));
if (uxlc) {
  // 分段文件里没有的旧约书卷，用 UXLC 的 פ / ס
  const covered = new Set(paragraphSources.flatMap((item) => item.breaks.map((row) => row.book)));
  const breaks = uxlcParagraphBreaks(uxlc).filter((row) => !covered.has(row.book));
  if (breaks.length > 0) {
    paragraphSources.push({ source: 'UXLC פ/ס', breaks, lines: [] });
  }
}
const paragraphSource = paragraphSources.length > 0
  ? { source: paragraphSources.map((item) => item.source).join(' + '), breaks: paragraphSources.flatMap((item) => item.breaks) }
  : undefined;
const paragraphs = paragraphSource ? locateParagraphs([...otTokens, ...ntTokens], paragraphSource.breaks, report) : [];
const verseLineSource = paragraphSources.flatMap((item) => item.lines);
const verseLines = locateVerseLines([...otTokens, ...ntTokens], verseLineSource, report);

function assertUniqueIds(rows: TokenRow[]): void {
  const seen = new Set<string>();
  for (const row of rows) {
    if (seen.has(row.id)) {
      throw new Error(`主干词 id 重复: ${row.id}（${row.ref}）`);
    }
    seen.add(row.id);
  }
}
assertUniqueIds(otTokens);
assertUniqueIds(ntTokens);

log('对齐 Macula Hebrew…');
const ot = processMacula('OT', path.join(maculaHebrewDir, 'WLC/lowfat'), otTokens, report);
log('对齐 Macula Greek (SBLGNT)…');
const nt = processMacula('NT', path.join(maculaGreekDir, 'SBLGNT/lowfat'), ntTokens, report, ot.syntaxNodes.length + 1);

let punctuation: { changed: number; speech: number } | undefined;
if (criticalText) {
  log(`按 ${criticalSources.join(' + ')} 改新约标点…`);
  // 在对齐 Macula 之后改：词形里的问号挪到词后，不影响上面的对齐
  const { changed, capitals } = applyCriticalPunctuation(ntTokens, criticalText, report);
  punctuation = { changed, speech: markSpeechStarts(ntTokens, (bcv) => criticalText.get(bcv)?.source, capitals) };
}

log('读取词典…');
const lexicon = [...readStepLexicon(stepDir, 'TBESH'), ...readStepLexicon(stepDir, 'TBESG'), ...readUbsLexicon(ubsDir)];
const morphCodes = readMorphCodes(stepDir);

const tipnrDir = path.join(stepDir, 'Proper Nouns');
const tipnrFile = existsSync(tipnrDir) ? readdirSync(tipnrDir).find((name) => name.startsWith('TIPNR') && name.endsWith('.txt')) : undefined;
let tipnr: TipnrEntity[] = [];
if (tipnrFile) {
  log('读取圣经专名（TIPNR）…');
  tipnr = parseTipnr(readFileSync(path.join(tipnrDir, tipnrFile), 'utf8'), report);
}

log(`写入 ${outPath}`);
for (const suffix of ['', '-wal', '-shm']) {
  rmSync(`${outPath}${suffix}`, { force: true });
}
const db = new DatabaseSync(outPath);
db.exec('pragma journal_mode = off; pragma synchronous = off;');
db.exec(SCHEMA_SQL);
db.exec('begin');

const insertMeta = db.prepare('insert into meta (key, value) values (?, ?)');
insertMeta.run('schema_version', String(SCHEMA_VERSION));
insertMeta.run('built_at', new Date().toISOString());
insertMeta.run('sources', JSON.stringify({ stepDir, maculaHebrewDir, maculaGreekDir, ubsDir, criticalText: criticalTextPaths.length > 0 ? criticalTextPaths : null, uxlc: uxlcDir ?? null, ntReadings: readingsPath ?? null, paragraphs: paragraphsPaths.length > 0 ? paragraphsPaths : null }));
if (paragraphSource) {
  insertMeta.run('paragraph_source', paragraphSource.source);
}
insertMeta.run('punctuation_source', punctuation ? criticalSources.join('+') : 'THGNT');

const insertToken = db.prepare(`insert into token
  (id, ref, bcv, ord, surface, after, translit, lemma, strong, morph, gloss_en, gloss_zh, sense, editions, text_type, variant_note, significant, na_bracket,
   qere, ketiv, speech_start)
  values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
for (const row of [...otTokens, ...ntTokens]) {
  insertToken.run(row.id, row.ref, row.bcv, row.ord, row.surface, row.after, row.translit, row.lemma, row.strong, row.morph,
    row.glossEn, row.glossZh, row.sense, row.editions, row.textType, row.variantNote, row.significant ? 1 : 0, row.naBracket ? 1 : 0,
    row.qere ? 1 : 0, row.ketiv, row.speechStart ? 1 : 0);
}

const insertVariant = db.prepare(`insert into variant_token
  (ref, bcv, word_no, pos_id, significant, surface, strong, morph, gloss_en, editions, text_type) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
for (const row of variants) {
  insertVariant.run(row.ref, row.bcv, row.wordNo, row.posId, row.significant ? 1 : 0, row.surface, row.strong, row.morph, row.glossEn, row.editions, row.textType);
}

const insertLink = db.prepare('insert or ignore into token_macula (token_id, macula_id) values (?, ?)');
for (const [tokenId, maculaId] of [...ot.links, ...nt.links]) {
  insertLink.run(tokenId, maculaId);
}

const insertSeed = db.prepare(`insert into seed_clause
  (seed_id, bcv_first, bcv_last, parent_seed_id, rule, role, attributive, predicate_token, subject_tokens, tokens)
  values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
for (const seed of [...ot.seeds, ...nt.seeds]) {
  insertSeed.run(seed.seedId, seed.bcvFirst, seed.bcvLast, seed.parentSeedId, seed.rule, seed.role,
    seed.attributive ? 1 : 0, seed.predicateToken, seed.subjectTokens.length > 0 ? seed.subjectTokens.join(',') : null, seed.tokens.join(','));
}

const insertNode = db.prepare('insert into syntax_node (id, parent_id, role, rule, class, clause_type) values (?, ?, ?, ?, ?, ?)');
for (const node of [...ot.syntaxNodes, ...nt.syntaxNodes]) {
  insertNode.run(node.id, node.parentId, node.role, node.rule, node.cls, node.clauseType);
}
const insertTokenSyntax = db.prepare('insert into token_syntax (token_id, node_id, role) values (?, ?, ?)');
for (const row of [...ot.tokenSyntax, ...nt.tokenSyntax]) {
  insertTokenSyntax.run(row.tokenId, row.nodeId, row.role);
}

const insertParagraph = db.prepare('insert into paragraph (token_id, bcv, heading) values (?, ?, ?)');
for (const row of paragraphs) {
  insertParagraph.run(row.tokenId, row.bcv, row.heading);
}

const insertVerseLine = db.prepare('insert into verse_line (token_id, bcv, kind, level) values (?, ?, ?, ?)');
for (const row of verseLines) {
  insertVerseLine.run(row.tokenId, row.bcv, row.kind, row.level);
}

const insertLexicon = db.prepare('insert into lexicon (strong, source, lemma, translit, pos, gloss, definition, senses) values (?, ?, ?, ?, ?, ?, ?, ?)');
for (const row of lexicon) {
  insertLexicon.run(row.strong, row.source, row.lemma, row.translit, row.pos, row.gloss, row.definition, row.senses);
}

const insertMorph = db.prepare('insert into morph_code (code, expansion) values (?, ?)');
for (const [code, expansion] of morphCodes) {
  insertMorph.run(code, expansion);
}

const insertTipnr = db.prepare('insert or ignore into tipnr_entity (id, kind, name, summary, article, lat, lon, family) values (?, ?, ?, ?, ?, ?, ?, ?)');
const insertTipnrRef = db.prepare('insert or ignore into tipnr_ref (entity_id, bcv) values (?, ?)');
const insertTipnrStrong = db.prepare('insert or ignore into tipnr_strong (strong, entity_id) values (?, ?)');
for (const entity of tipnr) {
  insertTipnr.run(entity.id, entity.kind, entity.name, entity.summary, entity.article, entity.lat, entity.lon, JSON.stringify(entity.family));
  for (const bcv of entity.refs) insertTipnrRef.run(entity.id, bcv);
  for (const strong of entity.strongs) insertTipnrStrong.run(strong, entity.id);
}

const insertReport = db.prepare('insert into build_report (kind, ref, detail) values (?, ?, ?)');
for (const row of reportRows) {
  insertReport.run(...row);
}
db.exec('commit');
db.close();

function percent(part: number, whole: number): string {
  return whole === 0 ? '-' : `${((part / whole) * 100).toFixed(2)}%`;
}

const kinds = new Map<string, number>();
for (const [kind] of reportRows) {
  kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
}
log('');
if (uxlcStats) {
  log(`旧约词形按 UXLC：${uxlcStats.verses} 节，换了 ${uxlcStats.changedTokens} 个语素；人工核过的 ${uxlcStats.reviewed} 个词；保留 TAHOT 的 ${uxlcStats.unmatchedWords} 个词`);
}
log(`旧约主干 ${otTokens.length} 语素，映射 Macula ${percent(ot.stats.mappedTokens, ot.stats.baseTokens)}；Macula 词覆盖 ${percent(ot.stats.mappedWords, ot.stats.maculaWords)}；子句种子 ${ot.seeds.length}`);
log(`新约主干 ${ntTokens.length} 词（含 SBL ${nt.stats.baseTokens}），映射 Macula ${percent(nt.stats.mappedTokens, nt.stats.baseTokens)}；Macula 词覆盖 ${percent(nt.stats.mappedWords, nt.stats.maculaWords)}；子句种子 ${nt.seeds.length}`);
log(`短语树结点 旧约 ${ot.syntaxNodes.length}、新约 ${nt.syntaxNodes.length}；挂上短语树的主干词 旧约 ${percent(ot.tokenSyntax.length, otTokens.length)}、新约 ${percent(nt.tokenSyntax.length, ntTokens.length)}`);
if (paragraphSource) {
  log(`分段（${paragraphSource.source}）${paragraphs.length}/${paragraphSource.breaks.length}，带小标题 ${paragraphs.filter((row) => row.heading).length}`);
}
if (verseLineSource.length > 0) {
  log(`引诗排法 ${verseLines.length}/${verseLineSource.length}：诗行 ${verseLines.filter((row) => row.kind === 'line').length}、短诗句 ${verseLines.filter((row) => row.kind === 'short').length}`);
}
if (punctuation) {
  log(`新约标点按 ${criticalSources.join(' + ')}：改了 ${punctuation.changed} 个词后的标点，标出引语开头 ${punctuation.speech} 处`);
}
log(`异文词 ${variants.length}；词典条目 ${lexicon.length}；词法代码 ${morphCodes.length}`);
if (tipnr.length > 0) {
  log(`圣经专名（TIPNR）人物 ${tipnr.filter((entity) => entity.kind === 'person').length}、地点 ${tipnr.filter((entity) => entity.kind === 'place').length}（有坐标 ${tipnr.filter((entity) => entity.lat !== null).length}）`);
}
log(`build_report: ${[...kinds].map(([kind, count]) => `${kind}=${count}`).join(', ')}`);
