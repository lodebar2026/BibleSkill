import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { askWithBriefing, claudeArgs, skillMessages } from './agent.js';
import { parseModelSpec } from './config.js';

function workdir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'bs-agent-'));
  const skill = path.join(dir, '.claude/skills/bible-analyze');
  mkdirSync(path.join(skill, 'references'), { recursive: true });
  writeFileSync(path.join(skill, 'SKILL.md'), '---\nname: bible-analyze\n---\n# 分析\n开始前先读 references。\n');
  for (const file of ['principles.md', 'analyze-task.md', 'clause-type-guidance-hebrew.md', 'disputes.md']) {
    writeFileSync(path.join(skill, 'references', file), `${file} 全文\n`);
  }
  writeFileSync(path.join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { bibleskill: { command: 'x' } } }));
  return dir;
}

test('skillMessages：SKILL 正文与必读 references 进系统提示，用户消息只是请求', () => {
  const dir = workdir();
  try {
    const ot = skillMessages(dir, 'analyze', '切分 创 42:1-17。', true);
    assert.equal(ot.prompt, '切分 创 42:1-17。');
    assert.ok(ot.system.startsWith('# 分析'));
    assert.ok(!ot.system.includes('name: bible-analyze'));
    assert.match(ot.system, /<reference path="references\/principles.md">\nprinciples.md 全文\n<\/reference>/);
    assert.match(ot.system, /clause-type-guidance-hebrew.md 全文/);
    assert.doesNotMatch(ot.system, /disputes.md 全文/);
    assert.doesNotMatch(skillMessages(dir, 'analyze', 'x', false).system, /clause-type-guidance-hebrew.md 全文/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('skillMessages：取好的资料附在用户消息里；旧约的诗把诗歌说明并进系统提示，新约不并', () => {
  const dir = workdir();
  writeFileSync(path.join(dir, '.claude/skills/bible-analyze/references/poetry-genre.md'), 'poetry-genre.md 全文\n');
  try {
    const poem = skillMessages(dir, 'analyze', '切分 何 5:1-15。', true, undefined, '## task: analyze\n\n## poetry\ngenre: check');
    assert.match(poem.prompt, /^切分 何 5:1-15。\n\n[\s\S]*不要再调 build_analysis_briefing[\s\S]*<briefing>\n## task: analyze[\s\S]*<\/briefing>$/);
    assert.match(poem.system, /poetry-genre.md 全文/);
    assert.doesNotMatch(skillMessages(dir, 'analyze', 'x', true, undefined, '## task: analyze').system, /poetry-genre.md 全文/);
    assert.doesNotMatch(skillMessages(dir, 'analyze', 'x', false, undefined, '## poetry\nrhetoric: …').system, /poetry-genre.md 全文/);
    // 对照纠错仍由模型自己取
    assert.equal(askWithBriefing('compare', '对照', '资料'), '对照');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('claudeArgs：系统提示用 --append-system-prompt，没写思考级别时 medium', () => {
  const dir = workdir();
  try {
    const args = claudeArgs({ workdir: dir, spec: parseModelSpec('claude:opus'), prompt: '切分', systemPrompt: '系统' });
    assert.deepEqual(args.slice(0, 8), ['-p', '切分', '--append-system-prompt', '系统', '--model', 'opus', '--effort', 'medium']);
    assert.ok(!claudeArgs({ workdir: dir, spec: parseModelSpec('claude:opus@high'), prompt: 'x' }).includes('--append-system-prompt'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
