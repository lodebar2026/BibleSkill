import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PoetryContent, ScriptureRange, Token } from '@bs/core';
import { submitPoetry } from './poetry-briefing.js';
import type { Deps } from './service.js';

const word = (bcv: number, index: number) => ({
  id: `o${String(bcv).padStart(8, '0')}${String(index).padStart(3, '0')}1`, bcv, ord: index, surface: `w${index}`, after: ' ', morph: 'HNcmsa', strong: 'H1234', lemma: '',
}) as Token;

test('范围跨章时，联与诗节存进自己那一章（书卷号 1–9，节号 7 位）', async () => {
  // 撒上 1:28（散文）接 2:1（两行诗）
  const tokens = [word(9001028, 1), word(9001028, 2), word(9002001, 1), word(9002001, 2), word(9002001, 3), word(9002001, 4)];
  const files = new Map<number, PoetryContent>();
  const empty = (): PoetryContent => ({ spans: [], breaks: [], strophes: [], stanzas: [], devices: [], chiasms: [], quotes: [] });
  const deps = {
    db: { tokensInRange: (first: number, last: number) => tokens.filter((token) => token.bcv >= first && token.bcv <= last) },
    store: {
      readPoetry: async (_book: string, chapter: number) => files.get(chapter) ?? empty(),
      readClauseEntities: async () => [],
      writePoetry: async (_book: string, chapter: number, content: PoetryContent) => { files.set(chapter, content); },
    },
  } as unknown as Deps;
  const range = { bookId: 9, bookName: '撒母耳记上', startBcv: 9001028, endBcv: 9002001, isOT: true } as ScriptureRange;
  const result = await submitPoetry(deps, range, {
    spans: [{ first: tokens[2].id, last: tokens[5].id }],
    breaks: [tokens[3].id],
    strophes: [{ members: ['9002001.1', '9002001.2'], kind: 'advance', links: [] }],
    stanzas: [{ first: '9002001.1', last: '9002001.2', title: '称颂' }],
  });
  assert.deepEqual(result, { written: true, errors: [] });
  assert.equal(files.get(1)?.strophes.length ?? 0, 0);
  assert.equal(files.get(1)?.stanzas.length ?? 0, 0);
  assert.equal(files.get(2)?.strophes.length, 1);
  assert.equal(files.get(2)?.stanzas.length, 1);
});
