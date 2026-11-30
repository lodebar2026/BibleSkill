import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toolArgsSummary, toolLabel, unwrapToolCall } from './tool-call.js';

test('unwrapToolCall 把 agy 的 call_mcp_tool 拆成服务器、工具与参数', () => {
  const call = unwrapToolCall('call_mcp_tool', { Arguments: { range: '徒 14:5' }, ServerName: 'bibleskill', ToolName: 'build_translation_briefing' });
  assert.deepEqual(call, { name: 'mcp__bibleskill__build_translation_briefing', input: { range: '徒 14:5' } });
  // Arguments 是 JSON 字符串时也解开
  assert.deepEqual(unwrapToolCall('call_mcp_tool', { Arguments: '{"strong":"G3730"}', ServerName: 'x', ToolName: 'y' }).input, { strong: 'G3730' });
  // 其他工具、缺字段的原样返回
  assert.deepEqual(unwrapToolCall('read_file', { Path: 'a' }), { name: 'read_file', input: { Path: 'a' } });
  assert.deepEqual(unwrapToolCall('call_mcp_tool', { ToolName: 'y' }), { name: 'call_mcp_tool', input: { ToolName: 'y' } });
});

test('toolLabel 显示中文名，扩展服务器的标出来，没列出的用原名', () => {
  assert.equal(toolLabel('mcp__bibleskill__lookup_lexicon'), '查词典');
  assert.equal(toolLabel('mcp__bibletranslation__lookup_lexicon'), '查词典（bibletranslation）');
  assert.equal(toolLabel('read_file'), '读文件');
  assert.equal(toolLabel('Read'), '读文件');
  assert.equal(toolLabel('mcp__other__some_tool'), 'some_tool（other）');
  assert.equal(toolLabel('browser_click'), 'browser_click');
});

test('toolArgsSummary 数组写项数，路径去掉工作目录', () => {
  assert.equal(toolArgsSummary({ range: '徒 14:5', translations: [{}, {}] }), 'range=徒 14:5 translations=[2 项]');
  assert.equal(toolArgsSummary({ Path: '/w/a/b.json' }, '/w'), 'Path=a/b.json');
  assert.equal(toolArgsSummary({ text: 'x'.repeat(100) }).length, 'text='.length + 81);
  assert.equal(toolArgsSummary(undefined), '');
});
