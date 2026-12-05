/**
 * 「语法」「词典」页翻译的存盘缓存：存过的直接返回，不调模型（不测真的翻译）。
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Translator, translatePrompt, translationKey } from './translate.js';
import type { Workspace } from './workspace.js';

test('存过的译文直接返回，按类别分开存；空内容、太长给 error', async () => {
  const workdir = mkdtempSync(path.join(tmpdir(), 'bs-tr-'));
  try {
    const ws = { workdir, config: { models: { chat: 'agy:none' } } } as unknown as Workspace;
    const translator = new Translator(ws, process.env);
    assert.equal(translator.saved('grammar', '§ 1', 'body'), null);
    mkdirSync(path.join(workdir, '.studio/translations/grammar'), { recursive: true });
    writeFileSync(path.join(workdir, '.studio/translations/grammar', `${translationKey('§ 1', 'body')}.json`),
      JSON.stringify({ title: '§ 1', text: '正文', model: 'agy:x', at: '2026-12-05T00:00:00Z' }));
    assert.deepEqual(await translator.translate('grammar', '§ 1', 'body'), { text: '正文', model: 'agy:x', cached: true });
    assert.equal(translator.saved('lexicon', '§ 1', 'body'), null);
    assert.notEqual(translationKey('§ 1', 'body'), translationKey('§ 2', 'body'));
    assert.match((await translator.translate('lexicon', 't', '  ') as { error: string }).error, /没有要翻译/);
    assert.match((await translator.translate('lexicon', 't', 'x'.repeat(20_001)) as { error: string }).error, /太长/);
  } finally {
    rmSync(workdir, { recursive: true, force: true });
  }
});

test('提示词按类别，带标题与原文', () => {
  const grammar = translatePrompt('grammar', '§ 113', 'r\n\nGn 31:15');
  assert.match(grammar, /语法书/);
  assert.match(grammar, /标题：§ 113/);
  assert.ok(grammar.endsWith('r\n\nGn 31:15'));
  assert.match(translatePrompt('lexicon', 'BDB', 'x'), /词典的词条.*\n[\s\S]*义项编号/);
});
