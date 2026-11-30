#!/usr/bin/env node
/**
 * 按工作目录配置的模型，先做子句分析、再翻译一段经文。
 *
 *   pnpm passage 创 30:32-33 --workdir ~/圣经翻译
 *   pnpm passage 创 30:32-33 --workdir ~/圣经翻译 --step translate --translate claude:opus@high
 *
 * 模型来自 <workdir>/config.json 的 models（缺省见 core 的 DEFAULT_MODELS；调用方式见 core 的 agent.ts，studio 的「译读」用同一份），写法 `<cli>:<模型>[@思考级别]`：
 *   claude:<模型>[@思考级别]   用 Claude Code CLI（claude -p，只带 Read 与工作目录的 MCP），思考级别传给 --effort
 *   agy:<模型>                 用 agy（经 scripts/agy-pty.py），思考级别已含在模型名里，见 `agy models`
 *
 * 选项：
 *   --step analyze|translate|all   只跑一步（默认 all）
 *   --analyze <spec> / --translate <spec>   本次临时换模型
 *   --no-skip-permissions          agy 不加 --dangerously-skip-permissions（需已在 agy 设置里放行 bibleskill 工具）
 *   --disputes                     本次标出异文与解经争议（默认按 style.md，一般不处理）
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_MODELS, TASK_SKILLS, parseModelSpec, runAgent, skillPrompt, taskAsk } from '../packages/core/dist/index.js';

function usage(message) {
  if (message) {
    console.error(message);
  }
  console.error(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(2, 16).map((line) => line.replace(/^ \* ?/, '')).join('\n'));
  process.exit(1);
}

const options = { step: 'all', skipPermissions: true };
const words = [];
const argv = process.argv.slice(2);
for (let index = 0; index < argv.length; index += 1) {
  const arg = argv[index];
  if (arg === '--workdir') options.workdir = argv[++index];
  else if (arg === '--step') options.step = argv[++index];
  else if (arg === '--analyze') options.analyze = argv[++index];
  else if (arg === '--translate') options.translate = argv[++index];
  else if (arg === '--no-skip-permissions') options.skipPermissions = false;
  else if (arg === '--disputes') options.disputes = true;
  else if (arg.startsWith('--')) usage(`未知选项 ${arg}`);
  else words.push(arg);
}
const range = words.join(' ').trim();
if (!range || !options.workdir) usage('需要经文范围与 --workdir');
if (!['analyze', 'translate', 'all'].includes(options.step)) usage(`--step 只能是 analyze、translate 或 all`);

const workdir = path.resolve(options.workdir.replace(/^~(?=\/|$)/, process.env.HOME ?? '~'));
const configPath = path.join(workdir, 'config.json');
if (!existsSync(configPath)) usage(`${workdir} 下没有 config.json：先运行 scripts/install.sh`);
const config = JSON.parse(readFileSync(configPath, 'utf8'));
const models = { ...DEFAULT_MODELS, ...(config.models ?? {}) };

const tasks = options.step === 'all' ? ['analyze', 'translate'] : [options.step];
const specs = {};
for (const task of tasks) {
  try {
    specs[task] = parseModelSpec(options[task] ?? models[task]);
  } catch (error) {
    usage(error.message);
  }
}

for (const task of tasks) {
  const spec = specs[task];
  console.log(`\n=== ${task}：${spec.cli}:${spec.model}${spec.effort ? `@${spec.effort}` : ''} ===\n`);
  const ask = taskAsk(task, range, options.disputes);
  const result = await runAgent({
    workdir,
    spec,
    prompt: skillPrompt(workdir, TASK_SKILLS[task], ask),
    agyPrompt: `用 ${TASK_SKILLS[task]} skill ${ask}`,
    skipPermissions: options.skipPermissions,
    onOutput: (output) => process.stdout.write(output.kind === 'text' || output.kind === 'log' ? output.text : output.kind === 'tool' ? `[${output.name}]\n` : ''),
  });
  if (result.error) {
    console.error(`${task} 失败：${result.error}`);
    process.exit(result.code || 1);
  }
}
