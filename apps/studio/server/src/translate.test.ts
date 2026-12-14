/**
 * 「语法」「词典」页的翻译：存盘缓存（存过的直接返回，不调模型）与按内容分开的提示词（不测真的翻译）。
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { AcpHost } from '@bs/core';
import { Translator, translateMessage, translateSystemPrompt, translationKey } from './translate.js';
import type { Workspace } from './workspace.js';

test('存过的译文直接返回，按类别分开存；空内容、太长给 error', async () => {
  const workdir = mkdtempSync(path.join(tmpdir(), 'bs-tr-'));
  try {
    const ws = { workdir, config: { models: { chat: 'agy:none' } } } as unknown as Workspace;
    const translator = new Translator(ws, {} as AcpHost);
    assert.equal(translator.saved('grammar', '§ 1', 'body'), null);
    mkdirSync(path.join(workdir, '.studio/translations/grammar'), { recursive: true });
    writeFileSync(path.join(workdir, '.studio/translations/grammar', `${translationKey('§ 1', 'body')}.json`),
      JSON.stringify({ title: '§ 1', text: '正文', model: 'agy:x', at: '2026-12-05T00:00:00Z' }));
    assert.deepEqual(await translator.translate({ kind: 'grammar', title: '§ 1', text: 'body', context: '正在读：创 1:1' }), { text: '正文', model: 'agy:x', cached: true });
    assert.equal(translator.saved('lexicon', '§ 1', 'body'), null);
    assert.notEqual(translationKey('§ 1', 'body'), translationKey('§ 2', 'body'));
    assert.match((await translator.translate({ kind: 'lexicon', title: 't', text: '  ' }) as { error: string }).error, /没有要翻译/);
    assert.match((await translator.translate({ kind: 'lexicon', title: 't', text: 'x'.repeat(20_001) }) as { error: string }).error, /太长/);
  } finally {
    rmSync(workdir, { recursive: true, force: true });
  }
});

test('系统提示按内容分开：语法书带术语表，词典的释义 / 全文与简义各用各的，都带格式规则', () => {
  const grammar = translateSystemPrompt({ kind: 'grammar' });
  assert.match(grammar, /语法书/);
  assert.match(grammar, /不定式独立形/);
  assert.match(grammar, /附属形 \/ 附属结构/);
  const lexicon = translateSystemPrompt({ kind: 'lexicon', level: 'full' });
  assert.match(lexicon, /义项编号/);
  assert.match(lexicon, /Akk\. 阿卡德语/);
  assert.equal(translateSystemPrompt({ kind: 'lexicon', level: 'definition' }), lexicon);
  // 没给档位时按释义处理
  assert.equal(translateSystemPrompt({ kind: 'lexicon' }), lexicon);
  const gloss = translateSystemPrompt({ kind: 'lexicon', level: 'gloss' });
  assert.match(gloss, /只输出一行/);
  for (const prompt of [grammar, lexicon, gloss]) assert.match(prompt, /⟦数字⟧/);
});

test('用户消息只放出处、上下文与原文', () => {
  const message = translateMessage({ kind: 'lexicon', level: 'gloss', title: 'HALOT · בָּרָא H1254', context: '词头：בָּרָא（bara，H1254）', text: 'to create; to shape' });
  assert.equal(message, '出处：HALOT · בָּרָא H1254\n词头：בָּרָא（bara，H1254）\n\n简义：\n\nto create; to shape');
  assert.equal(translateMessage({ kind: 'grammar', title: '', text: 'r\n\nGn 31:15' }), '原文：\n\nr\n\nGn 31:15');
  // 释义档截断的摘录：标明是摘录、照译
  assert.match(translateMessage({ kind: 'lexicon', level: 'definition', title: 'BDAG · ἀπολύω', text: 'set free; ① legal t.t. … Diod S 3, 7…' }), /^出处：BDAG · ἀπολύω\n\n原文（词条开头的摘录，截在末尾「…」处；照译，只输出译文）：\n\n/);
  assert.match(translateMessage({ kind: 'lexicon', level: 'full', title: 't', text: 'a…' }), /^出处：t\n\n原文：/);
  assert.match(translateSystemPrompt({ kind: 'lexicon', level: 'definition' }), /不向用户提问/);
});
