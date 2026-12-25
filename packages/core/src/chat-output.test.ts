import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseTurnOutput, stripThinking, thinkingChunk, toolsSummary } from './chat-output.js';

const sample = `↻ 接着模型会话「διανοίγων改得更直译一点」

⚙ 读 skill bible-translate：SKILL.md

⚙ 查工具说明：取翻译资料

⚙ 取翻译资料：使徒行传 17:3

⚙ 读 skill bible-translate：translate-task.md

⚙ 读工具输出：第 7 步

⚙ 查工具说明：写术语表（bibleskill_b4acc8ea）

⚙ 查词典：G1272

⚙ 查词典（myserver） detail=definition wordId=n44017003001

⚙ 提交译文 range=使徒行传 17:3 translations=[4 项]
⚠ 提交译文 出错：merge 缺说明

⚙ 提交译文 range=使徒行传 17:3 translations=[4 项]
⚠ 提交译文 出错：merge 缺说明

⚙ 提交译文 range=使徒行传 17:3 translations=[4 项]
已修改并写入 **使徒行传 17:3**：

- **44017003a**：\`讲解并证明\` → \`打开并证明\``;

test('parseTurnOutput：丢掉 ↻ 行，连续工具行合成一段，后面的文字单独一段', () => {
  const segments = parseTurnOutput(sample);
  assert.deepEqual(segments.map((segment) => segment.kind), ['tools', 'text']);
  const tools = segments[0];
  assert.ok(tools.kind === 'tools');
  // 相邻、完全相同的提交合成一项，出错挂在它上面
  const submit = tools.items.at(-1)!;
  assert.equal(submit.action, '提交译文');
  assert.equal(submit.count, 3);
  assert.equal(submit.errors.length, 2);
  assert.ok(tools.items.find((item) => item.line.startsWith('查工具说明'))!.prep);
  assert.ok(!tools.items.find((item) => item.line.startsWith('取翻译资料'))!.prep);
  const text = segments[1];
  assert.ok(text.kind === 'text' && text.markdown.startsWith('已修改并写入'));
});

test('toolsSummary：准备步骤不列，同一动作合并计数并标出错', () => {
  const segments = parseTurnOutput(sample);
  assert.ok(segments[0].kind === 'tools');
  assert.equal(toolsSummary(segments[0].items), '取翻译资料 · 查词典 ×2 · 提交译文 ×3（2 次出错）');
  // 旧输出里工具名后面的服务器名，展开逐项列出时也去掉
  assert.ok(segments[0].items.some((item) => item.line === '查工具说明：写术语表'));
  assert.ok(segments[0].items.every((item) => !/（(bible|myserver)/.test(item.line)));
  const prepOnly = parseTurnOutput('⚙ 读 skill bible-analyze：SKILL.md\n\n⚙ 查工具说明：取分析资料\n');
  assert.ok(prepOnly[0].kind === 'tools');
  assert.equal(toolsSummary(prepOnly[0].items), '准备 2 步');
});

test('parseTurnOutput：文字隔开的工具行分成两段；相邻同类的 skill 文件合成一行；译读的小标题单独成段', () => {
  const segments = parseTurnOutput('先看看。\n⚙ 读 skill bible-analyze：SKILL.md\n\n⚙ 读 skill bible-analyze：principles.md\n好的。\n⚙ 查词典：G1\n\n=== 1–5 节 · 翻译 · Helium ===\n跳过 分析：已做过\n');
  assert.deepEqual(segments.map((segment) => segment.kind), ['text', 'tools', 'text', 'tools', 'section', 'text']);
  assert.ok(segments[1].kind === 'tools');
  assert.equal(segments[1].items.length, 1);
  assert.equal(segments[1].items[0].line, '读 skill bible-analyze：SKILL.md、principles.md');
  assert.deepEqual(segments[4], { kind: 'section', title: '1–5 节 · 翻译 · Helium' });
});

test('parseTurnOutput：不跟在工具后、不是「出错：」的 ⚠ 单独成段', () => {
  const segments = parseTurnOutput('⚠ Individual quota reached.\n⚙ 查词典：G1\n⚠ 查词典 出错：没有这个词\n');
  assert.deepEqual(segments[0], { kind: 'notice', text: 'Individual quota reached.' });
  assert.ok(segments[1].kind === 'tools');
  assert.deepEqual(segments[1].items[0].errors, ['查词典 出错：没有这个词']);
});

test('思考单独成段，相邻几段合成一段；去掉思考只剩其余输出', () => {
  const text = `${thinkingChunk('先看')}${thinkingChunk('原文。')}\n\n⚙ 取翻译资料：使徒行传 17:3\n${thinkingChunk('再查词典')}\n好的，改完了。`;
  assert.deepEqual(parseTurnOutput(text).map((segment) => segment.kind), ['thinking', 'tools', 'thinking', 'text']);
  assert.deepEqual(parseTurnOutput(text)[0], { kind: 'thinking', markdown: '先看原文。' });
  assert.equal(stripThinking(text), '\n\n⚙ 取翻译资料：使徒行传 17:3\n\n好的，改完了。');
  // 截断落在思考中间：开头那截算思考；没收尾的思考到末尾为止
  assert.deepEqual(parseTurnOutput('看原文\u0002答：好\u0001还在想').map((segment) => segment.kind), ['thinking', 'text', 'thinking']);
});
