import assert from 'node:assert/strict';
import { test } from 'node:test';
import { promptUsage, updateOutputs, UpdateState } from './acp-updates.js';

test('文字、思考片段与会话标题', () => {
  const state = new UpdateState();
  assert.deepEqual(updateOutputs({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '改好了' } }, state), [{ kind: 'text', text: '改好了' }]);
  assert.deepEqual(updateOutputs({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: '想想' } }, state), [{ kind: 'thinking', text: '想想' }]);
  assert.deepEqual(updateOutputs({ sessionUpdate: 'session_info_update', title: ' 创 1:1 译文 ' }, state), [{ kind: 'title', title: '创 1:1 译文' }]);
  // 空标题、图片片段、不认识的更新不给输出
  assert.deepEqual(updateOutputs({ sessionUpdate: 'session_info_update', title: null }, state), []);
  assert.deepEqual(updateOutputs({ sessionUpdate: 'agent_message_chunk', content: { type: 'image' } }, state), []);
  assert.deepEqual(updateOutputs({ sessionUpdate: 'usage_update', used: 1, size: 2 }, state), []);
});

test('claude 的工具调用：参数齐了才给 tool，结束时给 tool-result，名字取 name / _meta', () => {
  const state = new UpdateState();
  // 刚开始流式输出参数：还是空的，先不给
  assert.deepEqual(updateOutputs({ sessionUpdate: 'tool_call', toolCallId: 't1', name: 'mcp__bibleskill__submit_translation', title: 'submit', status: 'pending', rawInput: {} }, state, 0), []);
  const started = updateOutputs({ sessionUpdate: 'tool_call_update', toolCallId: 't1', rawInput: { bookName: '创世记' } }, state, 1000);
  assert.deepEqual(started, [{ kind: 'tool', id: 't1', name: 'mcp__bibleskill__submit_translation', input: { bookName: '创世记' } }]);
  const done = updateOutputs({ sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'completed', rawOutput: [{ type: 'text', text: '已保存 1 行' }] }, state, 2500);
  assert.deepEqual(done, [{ kind: 'tool-result', id: 't1', output: '已保存 1 行', error: undefined, seconds: 2.5 }]);
  // 重复的结束不再给
  assert.deepEqual(updateOutputs({ sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'completed' }, state), []);
  // 名字只在 _meta 里
  const meta = updateOutputs({ sessionUpdate: 'tool_call', toolCallId: 't2', title: 'Read file', status: 'pending', rawInput: { file_path: '/a' }, _meta: { claudeCode: { toolName: 'Read' } } }, state);
  assert.deepEqual(meta, [{ kind: 'tool', id: 't2', name: 'Read', input: { file_path: '/a' } }]);
});

test('没有参数的工具在结束时一起给出；失败的结果标 error，取 content 里的文字', () => {
  const state = new UpdateState();
  updateOutputs({ sessionUpdate: 'tool_call', toolCallId: 'x', title: 'list_resources', status: 'pending' }, state, 0);
  const outputs = updateOutputs({ sessionUpdate: 'tool_call_update', toolCallId: 'x', status: 'failed', content: [{ type: 'content', content: { type: 'text', text: '没有这个服务器' } }] }, state, 500);
  assert.deepEqual(outputs, [
    { kind: 'tool', id: 'x', name: 'list_resources', input: undefined },
    { kind: 'tool-result', id: 'x', output: '没有这个服务器', error: true, seconds: 0.5 },
  ]);
});

test('agy 的 call_mcp_tool 拆成 mcp__<服务器>__<工具>', () => {
  const state = new UpdateState();
  const outputs = updateOutputs({ sessionUpdate: 'tool_call', toolCallId: '3', title: 'call_mcp_tool', status: 'in_progress', rawInput: { ServerName: 'bibleskill', ToolName: 'get_passage', Arguments: { range: '创 1:1' } } }, state);
  assert.deepEqual(outputs, [{ kind: 'tool', id: '3', name: 'mcp__bibleskill__get_passage', input: { range: '创 1:1' } }]);
});

test('用量：input 含缓存读写，没有用量时只给时长', () => {
  assert.deepEqual(promptUsage({ inputTokens: 10, outputTokens: 5, cachedReadTokens: 90, cachedWriteTokens: 0 }, 1.5), { input: 100, output: 5, cacheRead: 90, seconds: 1.5 });
  assert.deepEqual(promptUsage({ inputTokens: 10, outputTokens: 5, thoughtTokens: 7 }, 2), { input: 10, output: 5, thinking: 7, seconds: 2 });
  assert.deepEqual(promptUsage(undefined, 3), { seconds: 3 });
});
