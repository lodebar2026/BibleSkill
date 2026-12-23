import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { parseTahot, splitStrongGrammar, type TokenRow } from './stepbible.js';

/** TAHOT 一行：引用、原文、音译、译文、dStrongs、词法，第 12 列是展开的 Strong。 */
function parse(...cols: string[]): { rows: TokenRow[]; reports: string[] } {
  const dir = mkdtempSync(path.join(tmpdir(), 'bs-tahot-'));
  try {
    const file = path.join(dir, 'TAHOT.txt');
    writeFileSync(file, `${[...cols.slice(0, 6), '', '', '', '', '', cols[6] ?? ''].join('\t')}\n`);
    const rows: TokenRow[] = [];
    const reports: string[] = [];
    parseTahot(file, (kind) => reports.push(kind), (row) => rows.push(row), () => {});
    return { rows, reports };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const brief = (rows: TokenRow[]) => rows.map((row) => [row.id.slice(-2), row.surface, row.after, row.strong, row.morph, row.lemma, row.glossEn]);

test('读型把两个词写在一行：按词界切开，各有自己的词条、词法', () => {
  const { rows, reports } = parse('Rut.3.5#05=Q(K)', 'תֹּאמְרִ֥י/ /אֵלַ֖/י', 'tom.Ri/ /e.La/i', 'you are saying/ /to/ me', '{H0559}/ /{H0413}/H9030', 'HVqi2fs//Rd/Sp1bs',
    '{H0559=אָמַר=to say}/ /{H0413=אֶל=to(wards)}/H9030=Os1c=me');
  assert.deepEqual(brief(rows), [
    ['51', 'תֹּאמְרִ֥י', ' ', 'H0559', 'HVqi2fs', 'אָמַר', 'you are saying'],
    ['52', 'אֵלַ֖', '', 'H0413', 'HRd', 'אֶל', 'to'],
    ['53', 'י', ' ', 'H9030', 'HSp1bs', 'Os1c', 'me'],
  ]);
  assert.deepEqual(reports, []);
});

test('读型两词之间是 maqaf（H9014）或带 paseq', () => {
  const maqaf = parse('Exo.4.2#04=Q(K)', 'מַה/־/זֶּ֣ה', 'mah/-/zeh-', 'what/ /[is] this?', '{H4100}/H9014/{H2088}', 'HPi//Tm').rows;
  assert.deepEqual(maqaf.map((row) => [row.surface, row.after, row.strong]), [['מַה', '־', 'H4100'], ['זֶּ֣ה', ' ', 'H2088']]);
  const paseq = parse('Neh.2.13#17=Q(K)', 'הֵ֣ם\\׀/ /פְּרוּצִ֔ים', 'hem/ /fe.ru.tzim', 'they/ /[were] broken down', '{H1992}\\H9015/ /{H6555}', 'HPp3mp//Vqsmpa').rows;
  assert.deepEqual(paseq.map((row) => [row.surface, row.after, row.strong, row.morph]), [['הֵ֣ם', '׀ ', 'H1992', 'HPp3mp'], ['פְּרוּצִ֔ים', ' ', 'H6555', 'HVqsmpa']]);
});

test('一个专名分写成两段仍是一个词；普通的前后缀与词尾标点照旧', () => {
  const name = parse('Num.7.59#17=L(AH+B)', 'פְּדָה/ /צֽוּר\\׃\\ \\פ', 'pe.dah/ /tzur', 'Pedah/ /zur', '{H6301}+/ /{H6301}\\H9016\\ \\H9017', 'HNpm//Npm').rows;
  assert.deepEqual(name.map((row) => [row.surface, row.strong]), [['פְּדָה צֽוּר', 'H6301']]);
  const plain = parse('Gen.1.1#07=L', 'הָ/אָֽרֶץ\\׃', "ha./'A.retz", 'the/ earth', 'H9009/{H0776G}\\H9016', 'HTd/Ncbsa').rows;
  assert.deepEqual(plain.map((row) => [row.surface, row.after, row.strong]), [['הָ', '', 'H9009'], ['אָֽרֶץ', '׃ ', 'H0776G']]);
});

test('新约两个词合写：Strong 取第一个词，词法各段都留（徒 18:19 κἀκείνους 的宾格在后一段）', () => {
  assert.deepEqual(splitStrongGrammar('G2532=CONJ + G1565=D-APM'), { strong: 'G2532', morph: 'CONJ + D-APM' });
  assert.deepEqual(splitStrongGrammar('G3972G=N-NSM-P'), { strong: 'G3972G', morph: 'N-NSM-P' });
  assert.deepEqual(splitStrongGrammar(''), { strong: '', morph: '' });
});
