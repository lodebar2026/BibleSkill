/**
 * studio 服务：token、参数校验、编辑接口的版本冲突、对话一轮的改动与撤销。
 * 不调真模型：PATH 里放一个假的 claude，直接改工作目录的译文文件并输出 stream-json。
 * 需要 data/bible.sqlite（pnpm data:build）；没有时跳过。
 */
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createStudio } from './app.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const DB = path.join(ROOT, 'data/bible.sqlite');
const skip = existsSync(DB) ? false : '没有 data/bible.sqlite';

let base = '';
let dir = '';
let close: () => Promise<void> = async () => {};
const TOKEN = 'test-token';
const BOOK = '创世记';

const row = (text: string, version = 1) => ({
  bcv: 1001001, sub: 'a', translationSpan: 1, formatted: JSON.stringify([{ text }]), paraTitle: null,
  renderings: [], alternatives: [], sources: ['ai'], version,
});

async function call(pathname: string, body?: unknown, token = TOKEN): Promise<{ status: number; json: any }> {
  const response = await fetch(`${base}${pathname}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'x-bs-token': token, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, json: await response.json() };
}

async function waitTurn(sessionId: string, index: number, tries = 100): Promise<any> {
  for (let i = 0; i < tries; i += 1) {
    const { json } = await call(`/api/sessions/${sessionId}`);
    const turn = json.turns[index];
    if (turn && !['queued', 'running'].includes(turn.status)) return turn;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('这一轮没有结束');
}

before(async () => {
  if (skip) return;
  dir = mkdtempSync(path.join(tmpdir(), 'bs-studio-'));
  process.env.BS_STUDIO_STATE = path.join(dir, 'studio.json');
  const workdir = path.join(dir, 'wd');
  mkdirSync(path.join(workdir, BOOK, 'ch01'), { recursive: true });
  writeFileSync(path.join(workdir, 'config.json'), JSON.stringify({ dataDb: DB }));
  writeFileSync(path.join(workdir, '.mcp.json'), JSON.stringify({ mcpServers: {} }));
  writeFileSync(path.join(workdir, BOOK, 'ch01', 'clauses.json'), JSON.stringify([row('起初')]));
  for (const skill of ['bible-analyze', 'bible-translate']) {
    mkdirSync(path.join(workdir, '.claude/skills', skill), { recursive: true });
    writeFileSync(path.join(workdir, '.claude/skills', skill, 'SKILL.md'), `---\nname: ${skill}\n---\n${skill} 的说明`);
  }
  // 假 claude：把 1:1a 改成「太初」，版本号加一（模拟模型经 MCP 写入）
  const bin = path.join(dir, 'bin');
  mkdirSync(bin);
  writeFileSync(path.join(bin, 'claude'), `#!${process.execPath}
const fs = require('fs');
const file = process.cwd() + '/${BOOK}/ch01/clauses.json';
const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
rows[0].formatted = JSON.stringify([{ text: '太初' }]);
rows[0].version += 1;
fs.writeFileSync(file, JSON.stringify(rows));
console.log(JSON.stringify({ type: 'system', session_id: 's1' }));
console.log(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tu1', name: 'mcp__bibleskill__submit_translation', input: { bookName: '${BOOK}' } }] } }));
console.log(JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu1', content: [{ type: 'text', text: '已保存 1 行' }] }] } }));
console.log(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: '改好了' }] } }));
console.log(JSON.stringify({ type: 'result', is_error: false, session_id: 's1', duration_ms: 1500, usage: { input_tokens: 10, cache_read_input_tokens: 90, output_tokens: 5 } }));
`);
  chmodSync(path.join(bin, 'claude'), 0o755);
  const studio = createStudio({ token: TOKEN, workdir, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
  close = studio.close;
  await new Promise<void>((resolve) => studio.server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(studio.server.address() as AddressInfo).port}`;
});

after(async () => {
  await close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

test('接口要 token；已有数据的章列在 library 里', { skip }, async () => {
  assert.equal((await call('/api/state', undefined, 'wrong')).status, 403);
  const { json } = await call('/api/library');
  assert.equal(json[0].bookName, BOOK);
  assert.equal(json[0].chapters[0].translated, 1);
  const books = (await call('/api/books')).json as Array<{ bookName: string; abbr: string; chapters: number }>;
  assert.equal(books.length, 66);
  const acts = books.find((book) => book.bookName === '使徒行传')!;
  assert.deepEqual({ abbr: acts.abbr, chapters: acts.chapters }, { abbr: '徒', chapters: 28 });
  assert.equal(books.find((book) => book.bookName === '约翰一书')?.abbr, '约一');
});

test('界面偏好记在 studio.json，重开（换端口）后仍在', { skip }, async () => {
  assert.equal((await call('/api/prefs', { key: 'bs-view-mode', value: 'diagram' })).status, 200);
  assert.equal((await call('/api/prefs', { key: 'bs-read-layout', value: 'cols' })).status, 200);
  assert.deepEqual((await call('/api/prefs')).json, { 'bs-view-mode': 'diagram', 'bs-read-layout': 'cols' });
  assert.equal(JSON.parse(readFileSync(process.env.BS_STUDIO_STATE!, 'utf8')).ui['bs-read-layout'], 'cols');
  assert.equal((await call('/api/prefs', { key: 'x', value: 1 })).status, 400);
});

test('参数不对返回 400', { skip }, async () => {
  assert.equal((await call('/api/jobs', { range: '创 1', steps: [] })).status, 400);
  assert.equal((await call('/api/chat', { range: '创 1', message: ' ' })).status, 400);
  assert.equal((await call('/api/jobs', { range: '创 1', steps: ['analyze'], models: { analyze: 'gpt:x' } })).status, 400);
});

test('编辑走提交校验：没有子句分析的节不能存译文', { skip }, async () => {
  const { status, json } = await call('/api/edit', {
    bookName: BOOK, chapter: 1, versions: { '1001001a': 1 }, target: 'texts',
    op: { kind: 'paraTitle', key: '1001001a', title: '创造' },
  });
  assert.equal(status, 400);
  assert.match(json.error, /1001001a|子句/);
});

test('改译一处：定不到要改的文字时 400，说明原因', { skip }, async () => {
  const { status, json } = await call('/api/edit', {
    bookName: BOOK, chapter: 1, versions: { '1001001a': 1 }, target: 'texts',
    op: { kind: 'reviseWord', to: '太初', from: '光', bcv: 1001001 },
  });
  assert.equal(status, 400);
  assert.match(json.error, /找不到「光」/);
  const words = await call('/api/edit', {
    bookName: BOOK, chapter: 1, versions: {}, target: 'texts', op: { kind: 'reviseWord', to: '太初', tokens: ['o010010010011'] },
  });
  assert.equal(words.status, 400);
});

test('诗行编辑：分行后联的成员跟着改号；版本号不对 409；越出诗的范围被校验拒绝', { skip }, async () => {
  const file = path.join(dir, 'wd', BOOK, 'ch02', 'poetry.json');
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({
    version: 0, spans: [{ first: 'o010020230031', last: 'o010020230151' }], breaks: ['o010020230083'],
    strophes: [{ members: ['1002023.1', '1002023.2'], links: [] }], stanzas: [], devices: [], chiasms: [], quotes: [],
  }));
  const edit = (op: unknown, version: number) => call('/api/edit', { bookName: BOOK, chapter: 2, versions: { poetry: version }, target: 'poetry', op });
  const split = await edit({ kind: 'toggleBreak', wordId: 'o010020230042' }, 0);
  assert.equal(split.status, 200, JSON.stringify(split.json));
  assert.deepEqual(split.json.errors, []);
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual(saved.breaks, ['o010020230042', 'o010020230083']);
  assert.deepEqual(saved.strophes[0].members, ['1002023.1', '1002023.3']);
  assert.equal((await edit({ kind: 'toggleBreak', wordId: 'o010020230063' }, 0)).status, 409);
  const outside = await edit({ kind: 'toggleBreak', wordId: 'o010020230011' }, saved.version);
  assert.ok(outside.json.errors.length > 0);
});

test('撤销时本轮改过的地方之后又被改了：409，不覆盖', { skip }, async () => {
  const { json: started } = await call('/api/chat', { range: '创 1:1', message: '改', model: 'claude:sonnet' });
  const turn = await waitTurn(started.sessionId, 0);
  const file = path.join(dir, 'wd', BOOK, 'ch01', 'clauses.json');
  const rows = JSON.parse(readFileSync(file, 'utf8'));
  rows[0].formatted = JSON.stringify([{ text: '人工又改' }]);
  rows[0].version += 1;
  writeFileSync(file, JSON.stringify(rows));
  assert.equal((await call(`/api/sessions/${started.sessionId}/undo`, { turnId: turn.id })).status, 409);
  assert.equal(JSON.parse(JSON.parse(readFileSync(file, 'utf8'))[0].formatted)[0].text, '人工又改');
  rows[0].formatted = JSON.stringify([{ text: '起初' }]);
  rows[0].version += 1;
  writeFileSync(file, JSON.stringify(rows));
});

test('对话一轮：记下改动，撤销后写回、记为 human，不能重复撤销', { skip }, async () => {
  const { json: started } = await call('/api/chat', { range: '创 1:1', message: '改一下', model: 'claude:sonnet' });
  const turn = await waitTurn(started.sessionId, 0);
  assert.equal(turn.status, 'done', turn.error);
  assert.deepEqual(turn.tools, ['mcp__bibleskill__submit_translation']);
  assert.deepEqual(turn.changes.map((change: any) => [change.key, change.before, change.after]), [['1001001a', '起初', '太初']]);
  assert.deepEqual(turn.usage, { input: 100, output: 5, cacheRead: 90, seconds: 1.5 });
  // 完整记录：提示词、工具调用的参数与结果、模型文字、用量
  const log = (await call(`/api/sessions/${started.sessionId}/log/${turn.id}`)).json as any[];
  assert.deepEqual(log.map((entry) => entry.kind), ['prompt', 'tool', 'tool-result', 'text', 'usage']);
  assert.match(log[0].text, /改一下/);
  assert.deepEqual(log[1].input, { bookName: BOOK });
  assert.equal(log[2].output, '已保存 1 行');
  assert.equal(log[3].text, '改好了\n');
  assert.equal((await call(`/api/sessions/${started.sessionId}/undo`, { turnId: turn.id })).status, 200);
  const rows = JSON.parse(readFileSync(path.join(dir, 'wd', BOOK, 'ch01', 'clauses.json'), 'utf8'));
  assert.equal(JSON.parse(rows[0].formatted)[0].text, '起初');
  const history = (await call(`/api/history?book=${encodeURIComponent(BOOK)}&key=1001001a`)).json;
  assert.equal(history[0].origin, 'human');
  assert.equal((await call(`/api/sessions/${started.sessionId}/undo`, { turnId: turn.id })).status, 400);
});

test('接着聊时 claude 用上一轮的会话（--resume）', { skip }, async () => {
  const { json: first } = await call('/api/chat', { range: '创 1:1', message: '一', model: 'claude:sonnet' });
  await waitTurn(first.sessionId, 0);
  const { json: session } = await call(`/api/sessions/${first.sessionId}`);
  assert.equal(session.claudeSessionId, 's1');
});

test('上次关闭时还在跑的轮次：打开时标为中断，不一直显示进行中', { skip }, async () => {
  const sessions = path.join(dir, 'wd', '.studio', 'sessions');
  mkdirSync(sessions, { recursive: true });
  const steps = [{ task: 'analyze', status: 'done' }, { task: 'translate', status: 'running' }, { task: 'diagram', status: 'queued' }];
  writeFileSync(path.join(sessions, 'old-1.json'), JSON.stringify({
    id: 'old-1', bookName: BOOK, range: '创 1', title: '译读 创 1', createdAt: '2026-01-01T00:00:00Z',
    turns: [{ id: 't1', kind: 'job', request: '分析 → 翻译 → 结构图', steps, status: 'running', output: '', tools: [], changes: [] }],
  }));
  const { json } = await call('/api/sessions/old-1');
  assert.equal(json.turns[0].status, 'failed');
  assert.deepEqual(json.turns[0].steps.map((step: any) => step.status), ['done', 'failed', 'cancelled']);
  assert.equal(JSON.parse(readFileSync(path.join(sessions, 'old-1.json'), 'utf8')).turns[0].status, 'failed');
});

test('长的译读按段首分块，每块单独调一次模型，界面只打开第一块所在的章', { skip }, async () => {
  const { status, json } = await call('/api/jobs', { range: '创 1-3', steps: ['translate'], models: { translate: 'claude:opus' } });
  assert.equal(status, 200);
  assert.equal(json.open, '创世记 1');
  const turn = await waitTurn(json.sessionId, 0, 400);
  assert.equal(turn.status, 'done', turn.error);
  assert.ok(turn.chunks.length > 1);
  assert.ok(turn.chunks.every((chunk: any) => chunk.translate === 'done'));
  assert.equal(turn.chunks.reduce((sum: number, chunk: any) => sum + chunk.verses, 0), 31 + 25 + 24);
  const log = (await call(`/api/sessions/${json.sessionId}/log/${turn.id}`)).json;
  const prompts = log.filter((entry: any) => entry.kind === 'prompt');
  assert.equal(prompts.length, turn.chunks.length);
  assert.match(prompts[0].text, new RegExp(turn.chunks[0].range));
});

test('勾了跳过已做完的段：没有分析过的块照做', { skip }, async () => {
  const { json } = await call('/api/jobs', { range: '创 1-3', steps: ['analyze'], skipDone: true, models: { analyze: 'claude:opus' } });
  const turn = await waitTurn(json.sessionId, 0, 400);
  // 假模型不写分析，所以每块都没分析过，都照做
  assert.ok(turn.chunks.every((chunk: any) => chunk.analyze === 'done'));
});

test('对照阅读里问 AI：提示词带上选中的文字与所在节的现译；不在会话范围的引用 400', { skip }, async () => {
  const quote = { side: 'translation', text: '起初', startBcv: 1001001, endBcv: 1001001 };
  assert.equal((await call('/api/chat', { range: '创 1:1', message: '为什么', quote: { ...quote, startBcv: 1002001, endBcv: 1002001 } })).status, 400);
  const { json: started } = await call('/api/chat', { range: '创 1:1', message: '为什么这样译', quote, model: 'claude:sonnet' });
  const turn = await waitTurn(started.sessionId, 0);
  assert.deepEqual(turn.quote, quote);
  const log = (await call(`/api/sessions/${started.sessionId}/log/${turn.id}`)).json as any[];
  assert.match(log[0].text, /## 用户选中的文字\n创世记 1:1 译文：「起初」/);
  assert.match(log[0].text, /- 创世记 1:1 原文：\S+/);
  assert.match(log[0].text, /现译：（创世记 1:1a）\S+/);
  assert.match(log[0].text, /只回答，不要提交修改/);
});
