import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { DiagramData } from '@bs/core';
import { fakeFont } from './fixture.js';
import { fontLicense } from './font.js';
import { preview } from './preview.js';
import { readingRows } from './reading.js';

test('静态经文：段首、合译跨节、פ 记号、补词与转义', () => {
  const word = (text: string, after = ' ') => ({ text, after });
  const verse = (n: number, ids: string[], zh: object[], extra = {}) => ({ bcv: 1001000 + n, verse: n, wordIds: ids, translation: zh, paragraphs: [], ...extra });
  const html = readingRows({
    isOT: true, words: { a: word('א'), b: word('ב', '׃ פ '), c: word('ג') }, clauses: [], lexicon: {},
    verses: [
      verse(1, ['a'], [{ text: '甲<' }, { text: '补', added: true }], { through: 1001002, paragraphs: [{ title: '标题', wordId: 'a', at: 0 }] }),
      verse(2, ['b'], []), verse(3, ['c'], [{ text: '丙' }]),
    ],
  } as unknown as DiagramData);
  assert.match(html, /<div class="ptitle">标题<\/div>\n<div class="vrow pstart" id="v1"/);
  assert.match(html, /甲&lt;<span class="added">补<\/span>/);
  assert.match(html, /<span id="v2"><\/span>.*<span class="pesamekh" title="[^"]+">פ<\/span>.*1-2/);
  assert.equal(html.match(/class="vrow/g)!.length, 2);
});

test('字体许可取 name 表 13 号，没有就报错', () => {
  assert.equal(fontLicense(fakeFont()), '版权\n\n许可全文\n');
  assert.throws(() => fontLicense(fakeFont({ 0: '版权' })), /没有许可全文/);
});

test('预览：目录补斜杠，出不了网站目录，.git 不给看', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'bs-preview-'));
  mkdirSync(path.join(dir, 'out/a'), { recursive: true });
  mkdirSync(path.join(dir, 'out/.git'));
  for (const name of ['out/a/index.html', 'out/.git/config', 'secret']) writeFileSync(path.join(dir, name), name);
  const server = await preview(path.join(dir, 'out'), 0);
  try {
    const { port, address } = server.address() as AddressInfo;
    assert.equal(address, '127.0.0.1');
    const get = (url: string) => fetch(`http://127.0.0.1:${port}${url}`, { redirect: 'manual' });
    assert.equal((await get('/a')).headers.get('location'), '/a/');
    assert.equal(await (await get('/a/')).text(), 'out/a/index.html');
    assert.deepEqual(await Promise.all(['/..%2fsecret', '/.git/config', '/none', '/%'].map(async (url) => (await get(url)).status)), [404, 404, 404, 400]);
  } finally {
    server.closeAllConnections();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
