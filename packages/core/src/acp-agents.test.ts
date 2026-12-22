import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { AGY_AGENT, agentLaunch, sessionRequest } from './acp-agents.js';
import { parseModelSpec } from './config.js';

test('agy 开会话时经 ACP 带上 bibleskill（工作目录配置是懒加载的），其他服务器不带；只要文字时什么都不带', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'bs-acp-'));
  try {
    writeFileSync(path.join(dir, '.mcp.json'), JSON.stringify({ mcpServers: {
      bibleskill: { command: process.execPath, args: ['server.js'] },
      bibletranslation: { url: 'http://localhost:1/mcp' },
    } }));
    const spec = parseModelSpec('agy:gemini-helium-high');
    const request = sessionRequest('agy', dir, spec, {}, process.env);
    assert.deepEqual(request.mcpServers.map((server) => server.name), ['bibleskill']);
    // 经 ACP 传的这份声明常用工具预先载入；工作目录配置里那份不声明，免得进上下文两次
    assert.deepEqual((request.mcpServers[0] as { env: Array<{ name: string; value: string }> }).env, [{ name: 'BS_EAGER_TOOLS', value: '1' }]);
    assert.deepEqual(sessionRequest('agy', dir, spec, { purpose: 'text' }, process.env).mcpServers, []);
    // agy 不认 ACP 的 systemPrompt 字段：追加的系统提示放 _meta.antigravity.systemPrompt.append
    const withSystem = sessionRequest('agy', dir, spec, { systemPrompt: 'skill 全文' }, process.env) as Record<string, unknown>;
    assert.equal(withSystem.systemPrompt, undefined);
    assert.deepEqual(withSystem._meta, { antigravity: { systemPrompt: { append: 'skill 全文' } } });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('agentLaunch：agy 用 --agent 选精简 agent，claude 不加', () => {
  const env = { PATH: '' };
  assert.deepEqual(agentLaunch('agy', env).args, ['acp', '--dangerously-skip-permissions']);
  assert.deepEqual(agentLaunch('agy', env, 'bibleskill').args, ['acp', '--dangerously-skip-permissions', '--agent', 'bibleskill']);
  assert.deepEqual(agentLaunch('agy', { ...env, BS_ACP_AGY: 'fake-agy acp' }, 'bibleskill').args, ['acp', '--agent', 'bibleskill']);
  assert.ok(!agentLaunch('claude', env, 'bibleskill').args.includes('--agent'));
});

test('agent.md 的 name 与 --agent 一致（agy 按 name 找，对不上时悄悄改用默认 agent）', () => {
  const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../apps/studio/server/src/prompts/agy-agent.md');
  assert.equal(readFileSync(file, 'utf8').match(/^name: (.+)$/m)?.[1], AGY_AGENT);
});
