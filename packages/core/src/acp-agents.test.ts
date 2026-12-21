import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { sessionRequest } from './acp-agents.js';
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
    assert.deepEqual(sessionRequest('agy', dir, spec, { purpose: 'text' }, process.env).mcpServers, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
