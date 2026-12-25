/** 测试用的小网站：一个两节的章（诗 117），自带最小的公开库、工作目录和字体文件，不依赖本机数据。 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { SCHEMA_SQL, SCHEMA_VERSION } from '@bs/core';
import type { SiteOptions } from './build.js';

const WORDS: Array<[string, number, string, string, string, string]> = [
  ['o191170010011', 19117001, 'הַלְלוּ', 'halelu', 'H1984B', 'HVpv2mp'],
  ['o191170010021', 19117001, 'יְהוָה', 'yhwh', 'H3068G', 'HNpt'],
  ['o191170020011', 19117002, 'גָבַר', 'gavar', 'H1396', 'HVqp3ms'],
  ['o191170020021', 19117002, 'חַסְדּוֹ', 'chasdo', 'H2617A', 'HNcmsc'],
];

/** 只有 name 表的 TTF：版权（0）与许可全文（13）。 */
export function fakeFont(names: Record<number, string> = { 0: '版权', 13: '许可全文' }): Buffer {
  const records = Object.entries(names).map(([id, text]) => ({ id: Number(id), raw: Buffer.from(text, 'utf16le').swap16() }));
  const header = Buffer.alloc(28);
  header.writeUInt16BE(1, 4);
  header.write('name', 12, 'latin1');
  header.writeUInt32BE(28, 20);
  const table = Buffer.alloc(6 + records.length * 12);
  table.writeUInt16BE(records.length, 2);
  table.writeUInt16BE(table.length, 4);
  let offset = 0;
  records.forEach(({ id, raw }, index) => {
    const at = 6 + index * 12;
    [3, 1, 0x0409, id, raw.length, offset].forEach((value, i) => table.writeUInt16BE(value, at + i * 2));
    offset += raw.length;
  });
  return Buffer.concat([header, table, ...records.map((record) => record.raw)]);
}

export function createDb(file: string, sources: Record<string, unknown> = { criticalText: null, paragraphs: null }): void {
  const db = new DatabaseSync(file);
  db.exec(SCHEMA_SQL);
  const meta = db.prepare('insert into meta values (?, ?)');
  meta.run('schema_version', String(SCHEMA_VERSION));
  meta.run('sources', JSON.stringify(sources));
  const token = db.prepare(`insert into token (id, ref, bcv, ord, surface, after, translit, lemma, strong, morph, gloss_en, text_type, significant, na_bracket)
    values (?, ?, ?, ?, ?, ' ', ?, ?, ?, ?, '', 'L', 0, 0)`);
  WORDS.forEach(([id, bcv, surface, translit, strong, morph], index) => token.run(id, `Psa.117.${bcv % 1000}#${index}`, bcv, index % 2, surface, translit, surface, strong, morph));
  const lexicon = db.prepare(`insert into lexicon (strong, source, lemma, gloss, definition) values (?, ?, '', ?, '')`);
  lexicon.run('H1396', 'UBS-zh', '强盛');
  lexicon.run('H1984B', 'TBESH', 'to praise');
  db.close();
}

const clause = (id: string, firstWordId: string, lastWordId: string, status = 'accepted') => ({
  id, type: 'x', parentId: null, modifies: null, firstWordId, lastWordId, verbRange: null, verbPerson: null, verbStem: null,
  subjectRange: null, br: null, alone: false, status, alternatives: [], seedDiff: null, sources: ['ai'], note: '', version: 1,
});
const text = (bcv: number, zh: string, tokens: string, note: string, paraTitle: string | null) => ({
  bcv, sub: 'a', translationSpan: 1, formatted: JSON.stringify([{ text: zh }]), paraTitle, renderings: [{ tokens, zh: zh.slice(0, 2), at: 0, note }],
  alternatives: [], sources: ['ai'], version: 1,
});

export const chapterFile = (options: SiteOptions, name: string): string => path.join(options.workdir, '诗篇', 'ch117', name);
export function writeTexts(options: SiteOptions, first = '赞美耶和华！'): void {
  writeFileSync(chapterFile(options, 'clauses.json'), JSON.stringify([
    text(19117001, first, 'o191170010011', '祈使式，复数', '[{"text":"旧标题"}]'), text(19117002, '强盛是他的慈爱。', 'o191170020011', 'BDAG 解作「强盛」', null),
  ]));
}

/** dir 下建 wd（工作目录）、public.sqlite、font.ttf；out 是还不存在的输出目录。 */
export function createSite(): SiteOptions & { dir: string } {
  const dir = mkdtempSync(path.join(tmpdir(), 'bs-site-test-'));
  const options = { dir, workdir: path.join(dir, 'wd'), db: path.join(dir, 'public.sqlite'), out: path.join(dir, 'out'), font: path.join(dir, 'font.ttf') };
  mkdirSync(path.join(options.workdir, '诗篇', 'ch117'), { recursive: true });
  createDb(options.db);
  writeFileSync(options.font, fakeFont());
  writeFileSync(path.join(options.workdir, 'publish.yaml'), 'site:\n  title: 测试译读\n  url: https://example.com/reader\nchapters:\n  诗 117: {}\nforbidden: [SecretTool]\n');
  writeFileSync(path.join(options.workdir, '诗篇', 'outline.json'), JSON.stringify({
    units: [{ start: 'o191170010011', title: '万国颂赞', summary: '召唤万国' }], headings: [{ start: 'o191170010011', title: '万国当赞美', source: 'ai' }], covered: [[19117001, 19117002]], version: 1,
  }));
  writeFileSync(chapterFile(options, 'clause_entities.json'), JSON.stringify([
    clause('19117001a', 'o191170010011', 'o191170010021'), clause('19117002a', 'o191170020011', 'o191170020021', 'needs-review'),
  ]));
  writeTexts(options);
  return options;
}

/** 一份小语法稿：希伯来文、希腊文各一章；公开库里加上希腊文例句的那一节，带一个异文。返回稿子的目录。 */
export function createGrammar(dir: string, dbPath: string): string {
  const db = new DatabaseSync(dbPath);
  const token = db.prepare(`insert into token (id, ref, bcv, ord, surface, after, translit, lemma, strong, morph, gloss_en, text_type, significant, na_bracket)
    values (?, ?, 44009021, ?, ?, ' ', '', ?, ?, ?, '', 'NKO', 0, 0)`);
  ([['n44009021013', 'ἐν', 'G1722', 'PREP'], ['n44009021014', 'Ἰερουσαλὴμ', 'G2419', 'N']] as const)
    .forEach(([id, surface, strong, morph], index) => token.run(id, `Act.9.21#${index}`, index, surface, surface, strong, morph));
  db.exec(`insert into variant_token (ref, bcv, word_no, pos_id, significant, surface, strong, morph, gloss_en, editions, text_type)
    values ('Act.9.21#0=N', 44009021, 13, 'n44009021013', 0, 'εἰς', 'G1519', 'PREP', 'into', 'NA27', 'N')`);
  db.close();
  const root = path.join(dir, 'grammar');
  mkdirSync(path.join(root, '希伯来文'), { recursive: true });
  mkdirSync(path.join(root, '希腊文'), { recursive: true });
  writeFileSync(path.join(root, '总则.md'), '# 总则\n\n## 一、用到的语法书\n\n| 书 | 资源 |\n|---|---|\n| 某语法书 | PRIVATE-ID |\n\n## 二、别的\n\n| 不是书 | x |\n');
  writeFileSync(path.join(root, '希伯来文', 'H1.md'), `# H1 祈使

状态：初审过一遍，2026-01-01。写法与编号见[总则](../总则.md)。本章一条已写完。

## H1.1 祈使式

**结论**

| 编号 | 可能 | 怎么认 | 对理解的影响 | 例 |
|---|---|---|---|---|
| H1.1.1 | 召唤 | הַלְלוּ：复数（H1.1.1.1） | “要赞美” | 诗 117:1、创 1:1 |

הַלְלוּ … יְהוָה，开头是希伯来文，参看 G1.1 与 H1.1.1.1。

- יְהוָה、הַלְלוּ：列表也是

**经文**

| 类型 | 经文 | 原文 | 直译 |
|---|---|---|---|
| H1.1.1 | 诗 117:1 | **הַלְלוּ** <ins>יְהוָה</ins> | **要赞美**<ins>耶和华</ins> |
`);
  writeFileSync(path.join(root, '希腊文', 'G1.md'), `# G1 介词

状态：已审校，2026-01-01。

## G1.1 介词

| 类型 | 经文 | 原文 | 直译 |
|---|---|---|---|
| G1.1 | 徒 9:21 | **εἰς** Ἰερουσαλὴμ | **往**耶路撒冷 |
| G1.1 | 徒 9:21 | **ἐν** Ἰερουσαλὴμ | **在**耶路撒冷 |
`);
  return root;
}
