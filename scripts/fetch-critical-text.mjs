#!/usr/bin/env node
/**
 * 用扩展配置里声明的校勘本原文工具（ext.json 的 criticalText）逐章取新约原文，存成本地 JSON，供 data:build 挑主干词行、定标点。
 *
 *   node scripts/fetch-critical-text.mjs [--ext ~/.config/bibleskill/ext.json] [--out-dir data] [--source UBS5]
 *   pnpm data:build … --critical-text data/critical-text-ubs5.json --critical-text data/critical-text-na28.json
 *
 * criticalText 可以是一个工具，也可以是按优先级排的数组：[{ "server", "tool", "args", "source": "UBS5" }, { …, "source": "NA28" }]
 * （没写 source 的当作 NA28）。每个来源写一个文件 <out-dir>/critical-text-<source>.json：{ "source", "verses": { "<bcv>": "<一节经文>" } }。
 * 工具按 { range: '<书名> <章>', ...args } 调用，返回 `bcv,经文` 的 CSV（首行表头，NA 节号）。--source 只取其中一个来源。
 * 输出文件含受版权保护的原文，只留在本机（已在 .gitignore 里），不进仓库、不分发。
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { listBooks } from '../packages/core/dist/index.js';
import { connectExt, resolvePlaceholders } from '../packages/mcp-server/dist/ext-client.js';

const { values } = parseArgs({
  options: {
    ext: { type: 'string', default: path.join(homedir(), '.config/bibleskill/ext.json') },
    'out-dir': { type: 'string', default: 'data' },
    source: { type: 'string' },
  },
});

const ext = JSON.parse(readFileSync(values.ext, 'utf8'));
const declared = Array.isArray(ext.criticalText) ? ext.criticalText : ext.criticalText ? [ext.criticalText] : [];
const tools = declared
  .map((item) => ({ ...item, source: item.source ?? 'NA28' }))
  .filter((item) => !values.source || item.source === values.source);
if (tools.length === 0) {
  console.error(`${values.ext} 里没有${values.source ? ` ${values.source} 的` : ''} criticalText（{"server", "tool", "args", "source"}）`);
  process.exit(1);
}

/** `bcv,经文` CSV：经文含逗号时整段加引号，引号写成 ""。 */
function parseRows(text) {
  const rows = {};
  for (const line of text.split('\n')) {
    const match = line.match(/^(\d{7,8}),(.*)$/);
    if (match) {
      const quoted = match[2].match(/^"(.*)"$/);
      rows[match[1]] = quoted ? quoted[1].replaceAll('""', '"') : match[2];
    }
  }
  return rows;
}

mkdirSync(values['out-dir'], { recursive: true });
for (const { server: name, tool, args = {}, source } of tools) {
  const server = ext.mcpServers?.[name];
  if (!server || !tool) {
    console.error(`criticalText ${source}：${values.ext} 里没有服务器 ${name} 或没写 tool，跳过`);
    continue;
  }
  // 扩展的工作目录（${EXT_DIR}、${WORKDIR}）给一个临时目录：这里只读原文，不留下文件
  const scratch = mkdtempSync(path.join(tmpdir(), 'bibleskill-critical-'));
  const client = await connectExt(resolvePlaceholders(server, { extDir: scratch, workdir: scratch }), { cwd: scratch, name: 'bibleskill-fetch-critical-text' });
  const verses = {};
  try {
    for (const book of listBooks().filter((item) => item.id >= 40)) {
      let count = 0;
      for (let chapter = 1; ; chapter += 1) {
        const text = await client.callText(tool, { range: `${book.name} ${chapter}`, ...args }).catch(() => '');
        const rows = parseRows(text);
        if (Object.keys(rows).length === 0) {
          break;
        }
        Object.assign(verses, rows);
        count += Object.keys(rows).length;
      }
      process.stderr.write(`${source} ${book.name} ${count} 节\n`);
    }
  } finally {
    await client.close();
    rmSync(scratch, { recursive: true, force: true });
  }
  const out = path.join(values['out-dir'], `critical-text-${source.toLowerCase()}.json`);
  writeFileSync(out, `${JSON.stringify({ source, verses })}\n`);
  process.stderr.write(`已写入 ${path.resolve(out)}（${source}，${Object.keys(verses).length} 节）\n`);
}
