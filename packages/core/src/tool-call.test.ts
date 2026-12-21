import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mergeToolLines, toolArgsSummary, toolCallLine, toolLabel, unwrapToolCall } from './tool-call.js';

test('unwrapToolCall 认 agy 预先载入的工具名 mcp_<服务器>_<工具>，claude 的 mcp__ 原样', () => {
  assert.equal(unwrapToolCall('mcp_bibleskill_b4acc8ea_submit_translation', { range: '徒 1' }).name, 'mcp__bibleskill_b4acc8ea__submit_translation');
  assert.equal(unwrapToolCall('mcp_bibleskill_lookup_lexicon', {}).name, 'mcp__bibleskill__lookup_lexicon');
  assert.equal(unwrapToolCall('mcp__bibleskill__get_passage', {}).name, 'mcp__bibleskill__get_passage');
});

test('unwrapToolCall 把 agy 的 call_mcp_tool 拆成服务器、工具与参数', () => {
  const call = unwrapToolCall('call_mcp_tool', { Arguments: { range: '徒 14:5' }, ServerName: 'bibleskill', ToolName: 'build_translation_briefing' });
  assert.deepEqual(call, { name: 'mcp__bibleskill__build_translation_briefing', input: { range: '徒 14:5' } });
  // Arguments 是 JSON 字符串时也解开
  assert.deepEqual(unwrapToolCall('call_mcp_tool', { Arguments: '{"strong":"G3730"}', ServerName: 'x', ToolName: 'y' }).input, { strong: 'G3730' });
  // 其他工具、缺字段的原样返回
  assert.deepEqual(unwrapToolCall('read_file', { Path: 'a' }), { name: 'read_file', input: { Path: 'a' } });
  assert.deepEqual(unwrapToolCall('call_mcp_tool', { ToolName: 'y' }), { name: 'call_mcp_tool', input: { ToolName: 'y' } });
});

test('toolLabel 只显示中文名，不带服务器名，没列出的用原名', () => {
  assert.equal(toolLabel('mcp__bibleskill__lookup_lexicon'), '查词典');
  assert.equal(toolLabel('mcp__bibletranslation__lookup_lexicon'), '查词典');
  assert.equal(toolLabel('read_file'), '读文件');
  assert.equal(toolLabel('Read'), '读文件');
  assert.equal(toolLabel('mcp__other__some_tool'), 'some_tool');
  assert.equal(toolLabel('browser_click'), 'browser_click');
});

test('toolArgsSummary 数组写项数，路径去掉工作目录', () => {
  assert.equal(toolArgsSummary({ range: '徒 14:5', translations: [{}, {}] }), 'range=徒 14:5 translations=[2 项]');
  assert.equal(toolArgsSummary({ Path: '/w/a/b.json' }, '/w'), 'Path=a/b.json');
  assert.equal(toolArgsSummary({ text: 'x'.repeat(100) }).length, 'text='.length + 81);
  assert.equal(toolArgsSummary(undefined), '');
});

test('toolCallLine：读 skill 只写文件名，agy 的工具说明与长输出写成动作，单个参数只写值', () => {
  const home = '/Users/x/.gemini/antigravity-cli';
  assert.equal(toolCallLine('view_file', { Path: '.agents/skills/bible-analyze/references/principles.md' }), '读 skill bible-analyze：principles.md');
  assert.equal(toolCallLine('Read', { file_path: '/w/.claude/skills/bible-translate/SKILL.md', offset: 1, limit: 50 }, '/w'), '读 skill bible-translate：SKILL.md（第 1–50 行）');
  assert.equal(toolCallLine('view_file', { Path: `${home}/mcp/bibleskill/build_analysis_briefing.json` }), '查工具说明：取分析资料');
  assert.equal(toolCallLine('view_file', { Path: `${home}/brain/f3fe/x/output.txt`, StartLine: 1, EndLine: 800 }), '读工具输出：第 1–800 行');
  const steps = (id: string) => (id === '12' ? '取翻译资料：尼 2:1-10' : undefined);
  const output = `${home}/brain/7ebf/.system_generated/steps/12/output.txt`;
  assert.equal(toolCallLine('read_file', { Path: output, StartLine: 1, EndLine: 800 }, undefined, steps), '读工具输出：取翻译资料「尼 2:1-10」');
  assert.equal(toolCallLine('read_file', { Path: output, ByteOffset: 46080, StartLine: 1, EndLine: 800 }, undefined, steps), '读工具输出：取翻译资料「尼 2:1-10」（续，45 KB 起）');
  assert.equal(toolCallLine('read_file', { Path: output.replace('/12/', '/19/') }), '读工具输出：第 19 步');
  const persisted = '/Users/x/.claude/projects/-Users-x-w/844d/tool-results/toolu_015c.json';
  const claudeSteps = (id: string) => (id === 'toolu_015c' ? '取翻译资料：创 42:1-17' : undefined);
  assert.equal(toolCallLine('Read', { file_path: persisted }, '/w', claudeSteps), '读工具输出：取翻译资料「创 42:1-17」');
  assert.equal(toolCallLine('Read', { file_path: persisted, offset: 200, limit: 100 }, '/w', claudeSteps), '读工具输出：取翻译资料「创 42:1-17」（第 200–299 行）');
  assert.equal(toolCallLine('Read', { file_path: persisted.replace('.json', '.txt') }, '/w'), '读工具输出：超长输出');
  assert.equal(toolCallLine('view_file', { Path: '/w/创世记/ch01/clauses.json' }, '/w'), '读文件：创世记/ch01/clauses.json');
  assert.equal(toolCallLine('mcp__bibleskill__build_analysis_briefing', { range: '尼希米记 1:1-11' }), '取分析资料：尼希米记 1:1-11');
  assert.equal(toolCallLine('mcp__bibleskill__submit_translation', { bookName: '创世记', translations: [{}, {}] }), '提交译文 bookName=创世记 translations=[2 项]');
  assert.equal(toolCallLine('list_dir', {}), '列目录');
});

test('mergeToolLines：同一对象重复只留一个', () => {
  assert.deepEqual(mergeToolLines(['⚙ 读工具输出：取翻译资料「创 42:1-17」', '⚙ 读工具输出：取翻译资料「创 42:1-17」']), ['⚙ 读工具输出：取翻译资料「创 42:1-17」']);
});

test('mergeToolLines：相邻、冒号前相同的工具行合成一行', () => {
  assert.deepEqual(mergeToolLines([
    '⚙ 读 skill bible-analyze：SKILL.md',
    '⚙ 读 skill bible-analyze：principles.md',
    '⚙ 查工具说明：取分析资料',
    '⚙ 查工具说明：提交子句分析',
    '⚙ 取分析资料：尼希米记 1:1-11',
    '好的',
    '⚙ 取分析资料：尼希米记 2:1-8',
  ]), [
    '⚙ 读 skill bible-analyze：SKILL.md、principles.md',
    '⚙ 查工具说明：取分析资料、提交子句分析',
    '⚙ 取分析资料：尼希米记 1:1-11',
    '好的',
    '⚙ 取分析资料：尼希米记 2:1-8',
  ]);
});
