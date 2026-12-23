/**
 * studio 服务：token、参数校验、编辑接口的版本冲突、对话一轮的改动与撤销。
 * 不调真模型：BS_ACP_CLAUDE 指向一个假的 ACP agent，直接改工作目录的译文文件、报工具调用与文字。
 * 需要 data/bible.sqlite（pnpm data:build）；没有时跳过。
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
  // 假的 ACP agent（claude）：每轮把 1:1a 改成「太初」、版本号加一（模拟模型经 MCP 写入），报一次工具调用、一段文字与用量；
  // 收到的每轮提示词记到 prompts.jsonl。session 只在这个进程里有，resume 不认识的 id 报错
  const fake = path.join(dir, 'fake-acp.mjs');
  writeFileSync(fake, `
import fs from 'node:fs';
import readline from 'node:readline';
const sessions = new Set();
const systems = new Map();
let count = 0;
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\\n');
const update = (sessionId, update) => send({ method: 'session/update', params: { sessionId, update } });
const configOptions = [{ id: 'model', category: 'model', type: 'select', currentValue: 'sonnet', options: [{ value: 'sonnet' }, { value: 'opus' }] }];
// 译读：像模型经 MCP 那样给范围内每节写一个子句与译文；第 50 章模拟没连上工具，什么都不写
const VERSES = { 1: 31, 2: 25, 3: 24, 4: 26, 5: 32, 6: 22 };
const readRows = (file) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : []);
function writeJob(text) {
  const match = text.match(/(\\d+):(\\d+)-(?:(\\d+):)?(\\d+)/);
  if (!match) return;
  const [c1, v1] = [Number(match[1]), Number(match[2])];
  const [c2, v2] = [match[3] ? Number(match[3]) : c1, Number(match[4])];
  for (let chapter = c1; chapter <= c2 && VERSES[chapter]; chapter += 1) {
    const dir = process.cwd() + '/${BOOK}/ch' + String(chapter).padStart(2, '0');
    fs.mkdirSync(dir, { recursive: true });
    const entities = readRows(dir + '/clause_entities.json');
    const rows = readRows(dir + '/clauses.json');
    for (let verse = chapter === c1 ? v1 : 1; verse <= (chapter === c2 ? v2 : VERSES[chapter]); verse += 1) {
      const bcv = 1000000 + chapter * 1000 + verse;
      const word = 'o0' + bcv + '0011';
      if (!entities.some((item) => item.id === bcv + 'a')) {
        entities.push({ id: bcv + 'a', type: '', parentId: null, modifies: null, firstWordId: word, lastWordId: word, verbRange: null, verbPerson: null, verbStem: null,
          subjectRange: null, br: null, alone: false, status: 'accepted', alternatives: [], seedDiff: null, sources: ['ai'], note: '', version: 0 });
      }
      if (!rows.some((item) => item.bcv === bcv && item.sub === 'a')) {
        rows.push({ bcv, sub: 'a', translationSpan: 1, formatted: JSON.stringify([{ text: '译文' }]), paraTitle: null, renderings: [], alternatives: [], sources: ['ai'], version: 0 });
      }
    }
    fs.writeFileSync(dir + '/clause_entities.json', JSON.stringify(entities));
    fs.writeFileSync(dir + '/clauses.json', JSON.stringify(rows));
  }
}
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  if (method === 'initialize') return send({ id, result: { protocolVersion: 1, agentCapabilities: { loadSession: false, sessionCapabilities: { resume: {}, close: {} } } } });
  if (method === 'auth/status') return send({ id, result: { state: 'authenticated', accounts: [{ label: 'Claude Team', active: true, _meta: { claudeCode: { kind: 'account', plan: 'team' } } }] } });
  if (method === 'session/new') {
    const sessionId = 's' + (++count);
    sessions.add(sessionId);
    systems.set(sessionId, (params.systemPrompt?.content ?? []).map((block) => block.text).join(''));
    fs.appendFileSync(${JSON.stringify(path.join(dir, 'sessions.jsonl'))}, JSON.stringify({ sessionId, env: params._meta?.claudeCode?.options?.env }) + '\\n');
    return send({ id, result: { sessionId, configOptions } });
  }
  if (method === 'session/resume') return sessions.has(params.sessionId) ? send({ id, result: { configOptions } }) : send({ id, error: { code: -32002, message: 'not found' } });
  if (method === 'session/set_config_option') return send({ id, result: { configOptions } });
  if (method === 'session/close') return send({ id, result: {} });
  if (method === 'session/prompt') {
    const text = params.prompt.map((block) => block.text).join('');
    fs.appendFileSync(${JSON.stringify(path.join(dir, 'prompts.jsonl'))}, JSON.stringify({ sessionId: params.sessionId, text }) + '\\n');
    // skill 正文在系统提示里（runSkill 的 skillMessages），用户消息只是请求
    if (/bible-(analyze|translate) 的说明/.test(systems.get(params.sessionId) ?? '')) writeJob(text);
    // 模拟模型改到会话范围以外的章（如「整卷统一」）：给第 7 章加一行译文
    if (text.includes('顺手改第 7 章')) {
      const dir7 = process.cwd() + '/${BOOK}/ch07';
      fs.mkdirSync(dir7, { recursive: true });
      fs.writeFileSync(dir7 + '/clauses.json', JSON.stringify([{ bcv: 1007001, sub: 'a', translationSpan: 1, formatted: JSON.stringify([{ text: '第七章' }]), paraTitle: null, renderings: [], alternatives: [], sources: ['ai'], version: 0 }]));
    }
    // 模拟 agy 刚启动时 MCP 工具还没加载：第一次只回一句「没接入」，不调工具
    if (text.includes('模拟没连上工具') && !global.toldMissing) {
      global.toldMissing = true;
      update(params.sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '当前会话里没有接入 bibleskill MCP 工具，无法修改。' } });
      return send({ id, result: { stopReason: 'end_turn' } });
    }
    const file = process.cwd() + '/${BOOK}/ch01/clauses.json';
    const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
    rows[0].formatted = JSON.stringify([{ text: '太初' }]);
    rows[0].version += 1;
    fs.writeFileSync(file, JSON.stringify(rows));
    update(params.sessionId, { sessionUpdate: 'tool_call', toolCallId: 'tu1', name: 'mcp__bibleskill__submit_translation', title: 'submit', status: 'pending', rawInput: {} });
    update(params.sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 'tu1', rawInput: { bookName: '${BOOK}' } });
    update(params.sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 'tu1', status: 'completed', rawOutput: [{ type: 'text', text: '已保存 1 行' }] });
    update(params.sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '改好了' } });
    update(params.sessionId, { sessionUpdate: 'session_info_update', title: '标题 ' + params.sessionId });
    return send({ id, result: { stopReason: 'end_turn', usage: { inputTokens: 10, outputTokens: 5, cachedReadTokens: 90, totalTokens: 105 } } });
  }
  send({ id, error: { code: -32601, message: 'method not found' } });
});
`);
  const studio = createStudio({ token: TOKEN, workdir, env: { ...process.env, BS_ACP_CLAUDE: `${process.execPath} ${fake}` } });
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

test('撤销时本轮改过的地方之后又被改了：409，不覆盖', { skip }, async (t) => {
  const file = path.join(dir, 'wd', BOOK, 'ch01', 'clauses.json');
  // 中途失败也把 1:1a 改回来，免得连累后面的测试
  t.after(() => {
    const now = JSON.parse(readFileSync(file, 'utf8'));
    now[0].formatted = JSON.stringify([{ text: '起初' }]);
    now[0].version += 1;
    writeFileSync(file, JSON.stringify(now));
  });
  const { json: started } = await call('/api/chat', { range: '创 1:1', message: '改', model: 'claude:sonnet' });
  const turn = await waitTurn(started.sessionId, 0);
  const rows = JSON.parse(readFileSync(file, 'utf8'));
  rows[0].formatted = JSON.stringify([{ text: '人工又改' }]);
  rows[0].version += 1;
  writeFileSync(file, JSON.stringify(rows));
  assert.equal((await call(`/api/sessions/${started.sessionId}/undo`, { turnId: turn.id })).status, 409);
  assert.equal(JSON.parse(JSON.parse(readFileSync(file, 'utf8'))[0].formatted)[0].text, '人工又改');
});

test('模型改到会话范围以外的章：照样列在改动里，能撤销', { skip }, async () => {
  const { json: started } = await call('/api/chat', { range: '创 1:1', message: '顺手改第 7 章', model: 'claude:sonnet' });
  const turn = await waitTurn(started.sessionId, 0);
  assert.equal(turn.status, 'done', turn.error);
  assert.deepEqual(turn.changes.map((change: any) => [change.chapter, change.key, change.change]), [[1, '1001001a', 'changed'], [7, '1007001a', 'added']]);
  assert.equal((await call(`/api/sessions/${started.sessionId}/undo`, { turnId: turn.id })).status, 200);
  assert.deepEqual(JSON.parse(readFileSync(path.join(dir, 'wd', BOOK, 'ch07', 'clauses.json'), 'utf8')), []);
  // 存下的快照只有改过的两章，不是整卷
  const saved = JSON.parse(readFileSync(path.join(dir, 'wd', '.studio', 'sessions', `${started.sessionId}.json`), 'utf8'));
  assert.deepEqual(saved.turns[0].before.map((item: any) => item.chapter), [1, 7]);
});

test('对话一轮：记下改动，撤销后写回、记为 human，不能重复撤销', { skip }, async () => {
  const { json: started } = await call('/api/chat', { range: '创 1:1', message: '改一下', model: 'claude:sonnet' });
  const turn = await waitTurn(started.sessionId, 0);
  assert.equal(turn.status, 'done', turn.error);
  assert.deepEqual(turn.tools, ['mcp__bibleskill__submit_translation']);
  assert.deepEqual(turn.changes.map((change: any) => [change.key, change.before, change.after]), [['1001001a', '起初', '太初']]);
  const { seconds, ...usage } = turn.usage;
  assert.deepEqual(usage, { input: 100, output: 5, cacheRead: 90 });
  assert.equal(typeof seconds, 'number');
  // 完整记录：用的哪个模型会话、提示词、模型、工具调用的参数与结果、模型文字、用量
  const log = (await call(`/api/sessions/${started.sessionId}/log/${turn.id}`)).json as any[];
  assert.deepEqual(log.map((entry) => entry.kind), ['log', 'prompt', 'init', 'tool', 'tool-result', 'text', 'usage']);
  assert.match(log[1].text, /改一下/);
  assert.equal(log[2].model, 'claude:sonnet@medium');
  assert.deepEqual(log[3].input, { bookName: BOOK });
  assert.equal(log[4].output, '已保存 1 行');
  assert.equal(log[5].text, '改好了');
  assert.equal((await call(`/api/sessions/${started.sessionId}/undo`, { turnId: turn.id })).status, 200);
  const rows = JSON.parse(readFileSync(path.join(dir, 'wd', BOOK, 'ch01', 'clauses.json'), 'utf8'));
  assert.equal(JSON.parse(rows[0].formatted)[0].text, '起初');
  const history = (await call(`/api/history?book=${encodeURIComponent(BOOK)}&key=1001001a`)).json;
  assert.equal(history[0].origin, 'human');
  assert.equal((await call(`/api/sessions/${started.sessionId}/undo`, { turnId: turn.id })).status, 400);
});

/** 假 agent 收到的各轮提示词。 */
const prompts = (): Array<{ sessionId: string; text: string }> => readFileSync(path.join(dir, 'prompts.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));

test('同一节接着聊：用同一个模型会话，第二轮不再发开场说明；选「新开」时新开', { skip }, async () => {
  const { json: first } = await call('/api/chat', { range: '创 1:1', message: '第一句', model: 'claude:sonnet', chapter: 1, sessionMode: 'new' });
  const one = await waitTurn(first.sessionId, 0);
  assert.equal(one.status, 'done', one.error);
  assert.match(one.agentNote ?? "", /新开模型会话/);
  const { json: second } = await call('/api/chat', { sessionId: first.sessionId, range: '创 1:1', message: '第二句', model: 'claude:opus', chapter: 1 });
  const two = await waitTurn(first.sessionId, 1);
  assert.equal(two.status, 'done', two.error);
  assert.equal(second.sessionId, first.sessionId);
  assert.equal(two.agentSessionId, one.agentSessionId);
  assert.match(two.agentNote ?? "", /接着模型会话「标题 /);
  const sent = prompts().filter((item) => item.sessionId === one.agentSessionId);
  assert.match(sent.at(-2)!.text, /结构图编辑器里和用户对话[\s\S]*## 用户这次说\n\n第一句/);
  assert.equal(sent.at(-1)!.text, '## 用户这次说\n\n第二句\n');
  // 订阅登录：Claude Code 用 1 小时的缓存期，会话 60 分钟内都接着用
  const created = readFileSync(path.join(dir, 'sessions.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(created.find((item) => item.sessionId === one.agentSessionId).env.CLAUDE_CODE_PROMPT_CACHE_TTL, '1h');
  // 界面上看到的：这一节会接着刚才的会话，标题是模型给的
  const view = (await call(`/api/agent-sessions?range=${encodeURIComponent('创 1:1')}&chapter=1&model=claude:sonnet`)).json;
  assert.equal(view.pick.sessionId, one.agentSessionId);
  assert.equal(view.pick.title, `标题 ${one.agentSessionId}`);
  // 缓存倒计时从最近一轮结束时算起，不是第一轮
  assert.ok(Date.parse(view.pick.lastUsedAt) >= Date.parse(two.startedAt), `${view.pick.lastUsedAt} < ${two.startedAt}`);
  const third = await call('/api/chat', { sessionId: first.sessionId, range: '创 1:1', message: '第三句', model: 'claude:sonnet', sessionMode: 'new' });
  assert.equal(third.status, 200);
  const three = await waitTurn(first.sessionId, 2);
  assert.notEqual(three.agentSessionId, one.agentSessionId);
  // 新开的会话补上之前各轮
  assert.match(prompts().at(-1)!.text, /## 之前各轮[\s\S]*用户：第二句/);
});

test('模型说没接入 bibleskill 工具、也没调工具：新开模型会话重发一次，失败的那次不进之前各轮的要点', { skip }, async () => {
  const { json } = await call('/api/chat', { range: '创 1:1', message: '模拟没连上工具', model: 'claude:sonnet', sessionMode: 'new' });
  const turn = await waitTurn(json.sessionId, 0);
  assert.equal(turn.status, 'done', turn.error);
  assert.match(turn.output, /没连上 bibleskill 工具，新开模型会话重发一次/);
  assert.match(turn.output, /改好了/);
  const sent = prompts().filter((item) => item.text.includes('模拟没连上工具'));
  assert.equal(sent.length, 2);
  assert.notEqual(sent[0].sessionId, sent[1].sessionId);
  assert.equal(turn.agentSessionId, sent[1].sessionId);
});

test('模型预检：claude 不用预检，直接可用', { skip }, async () => {
  assert.deepEqual((await call('/api/agent-status?model=claude:sonnet')).json, { ok: true });
});

test('过了缓存期默认新开；指定会话时照样接着用', { skip }, async () => {
  const { json: first } = await call('/api/chat', { range: '创 1:1', message: '甲', model: 'claude:sonnet', sessionMode: 'new' });
  const one = await waitTurn(first.sessionId, 0);
  const index = path.join(dir, 'wd', '.studio', 'agent-sessions.json');
  const entries = JSON.parse(readFileSync(index, 'utf8'));
  for (const entry of entries) entry.lastUsedAt = '2026-01-01T00:00:00.000Z';
  writeFileSync(index, JSON.stringify(entries));
  // 索引在内存里有一份：换个工作目录再打开才读到改过的文件
  assert.equal((await call('/api/workdir', { path: path.join(dir, 'wd') })).status, 200);
  const view = (await call(`/api/agent-sessions?range=${encodeURIComponent('创 1:1')}&model=claude:sonnet&last=${one.agentSessionId}`)).json;
  assert.equal(view.reason, 'expired');
  // 历史对话上次用的模型会话：照样给出缓存状态（界面上写「已过期」）
  assert.equal(view.last.sessionId, one.agentSessionId);
  assert.equal(view.last.expired, true);
  await call('/api/chat', { sessionId: first.sessionId, range: '创 1:1', message: '乙', model: 'claude:sonnet' });
  const two = await waitTurn(first.sessionId, 1);
  assert.notEqual(two.agentSessionId, one.agentSessionId);
  assert.match(two.agentNote ?? "", /已过缓存期/);
  // 指定刚才那个（换了工作目录，agent 进程重启过：resume 不认识，新开）
  await call('/api/chat', { sessionId: first.sessionId, range: '创 1:1', message: '丙', model: 'claude:sonnet', agentSessionId: two.agentSessionId });
  const three = await waitTurn(first.sessionId, 2);
  assert.equal(three.agentSessionId, two.agentSessionId);
  assert.match(three.agentNote ?? "", /接着模型会话/);
});

test('先译读再对话：对话接着译读那一块的会话，补发开场说明', { skip }, async () => {
  const { json } = await call('/api/jobs', { range: '创 1:1-2', steps: ['translate'], models: { translate: 'claude:sonnet' } });
  const job = await waitTurn(json.sessionId, 0, 400);
  assert.equal(job.status, 'done', job.error);
  const jobSession = job.steps[0].agentSessionIds.at(-1);
  await call('/api/chat', { sessionId: json.sessionId, range: '创 1:1-2', message: '再看看', model: 'claude:sonnet', chapter: 1 });
  const chat = await waitTurn(json.sessionId, 1);
  assert.equal(chat.agentSessionId, jobSession);
  const last = prompts().at(-1)!;
  assert.equal(last.sessionId, jobSession);
  assert.match(last.text, /结构图编辑器里和用户对话/);
  // 译读本身就在这个会话里，不用再补要点
  assert.doesNotMatch(last.text, /## (之前各轮|你没参与的几轮)/);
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
  // 创 1-3 前面的测试已经译过；4-6 没分析过，每块都照做
  const { json } = await call('/api/jobs', { range: '创 4-6', steps: ['analyze'], skipDone: true, models: { analyze: 'claude:opus' } });
  const turn = await waitTurn(json.sessionId, 0, 400);
  assert.equal(turn.status, 'done', turn.error);
  assert.ok(turn.chunks.length > 1);
  assert.ok(turn.chunks.every((chunk: any) => chunk.analyze === 'done'));
  const again = await waitTurn((await call('/api/jobs', { range: '创 4-6', steps: ['analyze'], skipDone: true, models: { analyze: 'claude:opus' } })).json.sessionId, 0, 400);
  assert.ok(again.chunks.every((chunk: any) => chunk.analyze === 'skipped'));
});

test('模型说做完了但没写入（agy 刚启动时第一个会话可能没连上 MCP）：新开会话重做一次，仍没写入就报失败、不往下做', { skip }, async () => {
  const { json } = await call('/api/jobs', { range: '创 50:1-3', steps: ['analyze', 'translate'], models: { analyze: 'claude:opus', translate: 'claude:opus' } });
  const turn = await waitTurn(json.sessionId, 0, 400);
  assert.equal(turn.status, 'failed');
  assert.match(turn.error, /分析没有写全：50:1、50:2、50:3 没有写入/);
  assert.equal(turn.steps[0].agentSessionIds.length, 2);
  assert.equal(turn.steps[1].status, 'cancelled');
  assert.match(turn.output, /新开会话重做 创世记 50:1-3/);
});

test('整章取译本：不在同一章的 400；没配置时说明原因、state 里标不能换', { skip }, async () => {
  assert.equal((await call('/api/compare/chapter?start=1001001&end=1002003&call=0')).status, 400);
  const { status, json } = await call('/api/compare/chapter?start=1001001&end=1001031&call=0');
  assert.equal(status, 200);
  assert.deepEqual(json.entries, []);
  assert.match(json.error, /comparison\.chapter/);
  assert.equal((await call('/api/state')).json.comparison.chapter, false);
});

test('对照阅读里问 AI：提示词带上选中的文字与所在节的现译；不在会话范围的引用 400', { skip }, async () => {
  const quote = { side: 'translation', text: '起初', startBcv: 1001001, endBcv: 1001001 };
  assert.equal((await call('/api/chat', { range: '创 1:1', message: '为什么', quote: { ...quote, startBcv: 1002001, endBcv: 1002001 } })).status, 400);
  const { json: started } = await call('/api/chat', { range: '创 1:1', message: '为什么这样译', quote, model: 'claude:sonnet' });
  const turn = await waitTurn(started.sessionId, 0);
  assert.deepEqual(turn.quote, quote);
  const log = (await call(`/api/sessions/${started.sessionId}/log/${turn.id}`)).json as any[];
  const prompt = log.find((entry) => entry.kind === 'prompt').text;
  assert.match(prompt, /## 用户选中的文字\n创世记 1:1 译文：「起初」/);
  assert.match(prompt, /- 创世记 1:1 原文：\S+/);
  assert.match(prompt, /现译：（创世记 1:1a）\S+/);
  assert.match(prompt, /只回答，不要提交修改/);
});

test('状态一变成结束，改动就已记好、能撤销（做完与失败都是）', { skip }, async () => {
  // 不停地查，第一次看到结束就检查：收尾要读整卷，状态若写早了这里会看到没有 endedAt 的结束
  const firstEnded = async (sessionId: string) => {
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      const turn = (await call(`/api/sessions/${sessionId}`)).json.turns[0];
      if (!['queued', 'running'].includes(turn.status)) return turn;
    }
    throw new Error('这一轮没有结束');
  };
  const chat = (await call('/api/chat', { range: '创 1:1', message: '改', model: 'claude:sonnet' })).json;
  const done = await firstEnded(chat.sessionId);
  assert.equal(done.status, 'done', done.error);
  assert.ok(done.endedAt);
  const undo = await call(`/api/sessions/${chat.sessionId}/undo`, { turnId: done.id });
  assert.equal(undo.status, 200, JSON.stringify(undo.json));
  const job = (await call('/api/jobs', { range: '创 50:1-3', steps: ['analyze'], models: { analyze: 'claude:opus' } })).json;
  const failed = await firstEnded(job.sessionId);
  assert.equal(failed.status, 'failed');
  assert.match(failed.error, /没有写全/);
  assert.ok(failed.endedAt);
});

test('译读先由程序取好资料附在请求里；取资料报错时这一步失败，不调模型', { skip }, async () => {
  const config = path.join(dir, 'wd', '.mcp.json');
  const server = path.join(ROOT, 'packages/mcp-server/dist/server.js');
  writeFileSync(config, JSON.stringify({ mcpServers: { bibleskill: { command: process.execPath, args: [server], env: { BS_WORKDIR: path.join(dir, 'wd'), BS_DATA_DB: DB } } } }));
  try {
    const { json } = await call('/api/jobs', { range: '创 4:1-7', steps: ['analyze'], models: { analyze: 'claude:opus' } });
    const turn = await waitTurn(json.sessionId, 0, 400);
    assert.equal(turn.status, 'done', turn.error);
    assert.match(prompts().at(-1)!.text, /^切分 [\s\S]*<briefing>\n## task: analyze[\s\S]*## tokens[\s\S]*<\/briefing>$/);
    const count = prompts().length;
    const { json: next } = await call('/api/jobs', { range: '创 50:1-3', steps: ['translate'], models: { translate: 'claude:opus' } });
    const failed = await waitTurn(next.sessionId, 0, 400);
    assert.equal(failed.status, 'failed');
    assert.match(failed.error, /还没有子句分析/);
    assert.equal(prompts().length, count);
  } finally {
    writeFileSync(config, JSON.stringify({ mcpServers: {} }));
  }
});
