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
 *   --step outline|analyze|translate|compare|all   只跑一步（默认 all = 分析、翻译；outline 按原文列大纲与小标题，范围给整卷，太长的书卷自动分几部分，在翻译之前做；compare 对照纠错只列差异、不改译文）
 *   --analyze <spec> / --translate <spec> / --compare <spec> / --outline <spec>   本次临时换模型（outline 默认用 analyze 的）
 *   --versions CUVS,ESV   对照纠错时要比的译本（不给用 config.json 的 reference）
 *   --no-skip-permissions          agy 不加 --dangerously-skip-permissions（需已在 agy 设置里放行 bibleskill 工具）
 *   --disputes                     本次标出解经争议（默认按 style.md，一般不处理）
 *   --skip-done                    跳过已分析 / 已翻译的块、已列大纲的部分（中断后接着做）
 *
 * 范围可以只写书名（整卷）。长的范围按段首切块（core/chunks.ts，约 15 节一块），每块单独调一次模型，先分析再翻译。
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BRIEFING_TOOLS, BibleDb, DEFAULT_MODELS, TASK_SKILLS, WorkFileStore, askWithBriefing, bookById, chapterFromBcv, chunkProgress, outlineCovers, outlineParts, outlineUnifyAsk, parseModelSpec, parseScriptureRange,
  planChunks, resolveRangeText, runAgent, skillMessages, taskAsk,
} from '../packages/core/dist/index.js';
import { fetchBriefing } from '../packages/mcp-server/dist/ext-client.js';

function usage(message) {
  if (message) {
    console.error(message);
  }
  console.error(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(2, 20).map((line) => line.replace(/^ \* ?/, '')).join('\n'));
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
  else if (arg === '--outline') options.outline = argv[++index];
  else if (arg === '--compare') options.compare = argv[++index];
  else if (arg === '--versions') options.versions = argv[++index];
  else if (arg === '--no-skip-permissions') options.skipPermissions = false;
  else if (arg === '--disputes') options.disputes = true;
  else if (arg === '--skip-done') options.skipDone = true;
  else if (arg.startsWith('--')) usage(`未知选项 ${arg}`);
  else words.push(arg);
}
const rangeInput = words.join(' ').trim();
if (!rangeInput || !options.workdir) usage('需要经文范围与 --workdir');
if (!['outline', 'analyze', 'translate', 'compare', 'all'].includes(options.step)) usage(`--step 只能是 outline、analyze、translate、compare 或 all`);

const workdir = path.resolve(options.workdir.replace(/^~(?=\/|$)/, process.env.HOME ?? '~'));
const configPath = path.join(workdir, 'config.json');
if (!existsSync(configPath)) usage(`${workdir} 下没有 config.json：先运行 scripts/install.sh`);
const config = JSON.parse(readFileSync(configPath, 'utf8'));
const models = { ...DEFAULT_MODELS, ...(config.models ?? {}) };

const tasks = options.step === 'all' ? ['analyze', 'translate'] : [options.step];
const specs = {};
for (const task of tasks) {
  try {
    specs[task] = parseModelSpec(options[task] ?? models[task] ?? models.analyze);
  } catch (error) {
    usage(error.message);
  }
}

const db = new BibleDb(path.resolve(workdir, process.env.BS_DATA_DB ?? config.dataDb));
const store = new WorkFileStore(workdir);
const range = resolveRangeText(db, rangeInput);
const bookName = bookById(parseScriptureRange(range).bookId).name;
// 大纲要通看全卷：短的一次做完；太长的按固定分界分几部分，各开一个会话（免得后面几部分反复带着前面的原文），最后只看标题统一一次
if (options.step === 'outline') {
  const parts = outlineParts(db, parseScriptureRange(range));
  if (parts.length > 1) console.log(`${bookName}太长，分 ${parts.length} 部分：${parts.join('、')}`);
  for (const [index, part] of parts.entries()) {
    const tag = parts.length > 1 ? `第 ${index + 1}/${parts.length} 部分 ${part} · ` : '';
    const listed = async () => outlineCovers(await store.readOutline(bookName), parseScriptureRange(part).startBcv);
    if (options.skipDone && await listed()) {
      console.log(`\n跳过 ${tag}outline：已列过`);
      continue;
    }
    await runTask('outline', part, tag);
    if (!await listed()) {
      console.error(`${tag}outline 没有提交，停在这里（加 --skip-done 重跑可以接着做）`);
      process.exit(1);
    }
  }
  if (parts.length > 1) await runTask('outline', range, '统一全卷 · ', outlineUnifyAsk(bookName));
  process.exit(0);
}
const chunks = planChunks(db, range);
if (tasks.includes('translate') && !outlineCovers(await store.readOutline(bookName), chunks[0].startBcv)) {
  console.log(`${bookName}还没有大纲，小标题由翻译时逐段自拟。要先按原文统一定标题：pnpm passage ${bookName} --step outline --workdir ${workdir}`);
}
if (chunks.length > 1) console.log(`${range} 分 ${chunks.length} 块：${chunks.map((chunk) => chunk.range).join('、')}`);

async function progress(chunk) {
  const clauses = [];
  const texts = [];
  for (let chapter = chapterFromBcv(chunk.startBcv); chapter <= chapterFromBcv(chunk.endBcv); chapter += 1) {
    clauses.push(...await store.readClauseEntities(bookName, chapter));
    texts.push(...await store.readClauseTexts(bookName, chapter));
  }
  return chunkProgress(chunk, clauses, texts);
}

for (const [index, chunk] of chunks.entries()) {
  const tag = chunks.length > 1 ? `第 ${index + 1}/${chunks.length} 块 ${chunk.range} · ` : '';
  for (const task of tasks) {
    if (options.skipDone) {
      const done = await progress(chunk);
      if (task !== 'compare' && (task === 'analyze' ? done.analyzed : done.translated)) {
        console.log(`\n跳过 ${tag}${task}：已做过`);
        continue;
      }
    }
    await runTask(task, chunk.range, tag);
  }
}

async function runTask(task, range, tag, ownAsk) {
  const spec = specs[task];
  console.log(`\n=== ${tag}${task}：${spec.cli}:${spec.model}${spec.effort ? `@${spec.effort}` : ''} ===\n`);
  const versions = task === 'compare' && options.versions ? options.versions.split(/[,，\s]+/).filter(Boolean) : [];
  const ask = ownAsk ?? taskAsk(task, range, options.disputes) + (versions.length > 0 ? `取 briefing 时传 versions: ${JSON.stringify(versions)}。` : '');
  // 资料先取好、随请求一起发，模型不必自己调工具取（core/agent.ts 的 askWithBriefing）
  let briefing;
  if (BRIEFING_TOOLS[task]) {
    try {
      briefing = await fetchBriefing(workdir, BRIEFING_TOOLS[task], { range, ...(options.disputes ? { disputes: true } : {}) });
    } catch (error) {
      console.error(`${tag}${task} 取资料失败：${error.message}`);
      process.exit(1);
    }
  }
  // claude：SKILL.md 与必读的 references 放进系统提示，几块之间走缓存
  const { system, prompt } = skillMessages(workdir, task, ask, parseScriptureRange(range).isOT, undefined, briefing);
  const result = await runAgent({
    workdir,
    spec,
    prompt,
    systemPrompt: system,
    agyPrompt: askWithBriefing(task, `用 ${TASK_SKILLS[task]} skill ${ask}`, briefing),
    skipPermissions: options.skipPermissions,
    onOutput: (output) => process.stdout.write(output.kind === 'text' || output.kind === 'log' ? output.text : output.kind === 'tool' ? `[${output.name}]\n` : ''),
  });
  if (result.error) {
    console.error(`${tag}${task} 失败：${result.error}${options.skipDone ? '' : '（加 --skip-done 重跑可以从这一块接着做）'}`);
    process.exit(result.code || 1);
  }
}
