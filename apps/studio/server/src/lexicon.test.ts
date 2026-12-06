/**
 * 「词典」页：本处义项的判定、出处码换节、扩展返回的解析；有 data/bible.sqlite 时再查两个真词。
 */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { BibleDb, type LexiconSense } from '@bs/core';
import { hereSense, localLexicon, maculaVersePrefix, parseExtArticle, parseExtResult } from './lexicon.js';

const DB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../data/bible.sqlite');

const sense = (id: string, code: string, refs: string[]): LexiconSense => ({ id, code, gloss: id, def: '', domains: [], subDomains: [], coreDomains: [], refs });

test('出处码换成 Macula 节前缀', () => {
  assert.equal(maculaVersePrefix('00100100100006'), 'o01001001');
  assert.equal(maculaVersePrefix('04300100100004'), 'n43001001');
  assert.equal(maculaVersePrefix('x'), null);
});

test('本处义项：新约按 LN 号，旧约按出处里的本节且只认唯一的一个', () => {
  const nt = [sense('a', '68.1', []), sense('b', '67.65', [])];
  assert.equal(hereSense(nt, { id: 'n43001001002', sense: '67.65' }, []), 1);
  assert.equal(hereSense(nt, { id: 'n43001001002', sense: null }, []), -1);
  assert.equal(hereSense(nt, { id: 'n43001001002', sense: '25.291 67.65' }, []), 1);
  const ot = [sense('a', '', ['00100100100006']), sense('b', '', ['02602102400042'])];
  assert.equal(hereSense(ot, { id: 'o010010010021', sense: 'x' }, ['o010010010021']), 0);
  const both = [sense('a', '', ['00100100100006']), sense('b', '', ['00100100100010'])];
  assert.equal(hereSense(both, { id: 'o010010010021', sense: 'x' }, ['o010010010021']), -1);
});

test('扩展返回：词典列表、找不到、不可用', () => {
  const ok = parseExtResult(JSON.stringify({ wordId: 'n1', entries: [], fooLexicons: [{ resource: 'a', resourceTitle: 'A', glosses: ['x'] }, { resource: 'b', title: 'B', glosses: [], definition: 'd' }] }));
  assert.deepEqual(ok, { lexicons: [{ resource: 'a', title: 'A', glosses: ['x'] }, { resource: 'b', title: 'B', glosses: [], definition: 'd' }] });
  assert.deepEqual(parseExtResult(JSON.stringify({ lexicons: [{ resource: 'a', title: 'A', glosses: [] }] })).lexicons.length, 1);
  assert.equal(parseExtResult(JSON.stringify({ found: false, reason: '没有' })).error, '没有');
  assert.equal(parseExtResult(JSON.stringify({ fooLexicons: { available: false, reason: '服务没起' } })).error, '服务没起');
  assert.ok(parseExtResult('oops').error);
});

test('扩展返回：整篇词条', () => {
  assert.deepEqual(parseExtArticle('a', JSON.stringify({ fooLexicons: { resource: 'a', resourceTitle: 'A', html: '<p>x</p>' } })), { resource: 'a', title: 'A', html: '<p>x</p>' });
  assert.equal(parseExtArticle('a', JSON.stringify({ fooLexicons: { resource: 'a', notFound: true, reason: '无此词', html: '' } })).error, '无此词');
});

test('本库：约 1:1 ἀρχή、创 1:1 בָּרָא 标出本处义项与出处', { skip: !existsSync(DB) }, () => {
  const db = new BibleDb(DB);
  try {
    const arche = localLexicon(db, 'n43001001002');
    assert.equal(arche.ubs?.senses.find((item) => item.here)?.code, '67.65');
    assert.ok(arche.ubs!.senses[0].places.length > 0);
    const bara = localLexicon(db, 'o010010010021');
    assert.equal(bara.ubs?.senses.find((item) => item.here)?.gloss, '创造');
    assert.ok(bara.step.length > 0);
  } finally {
    db.close();
  }
});
