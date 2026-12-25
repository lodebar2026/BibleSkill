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
