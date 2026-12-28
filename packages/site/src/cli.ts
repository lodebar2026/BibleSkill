#!/usr/bin/env node
/**
 * 公开译读网站：从工作目录生成静态网页。
 *
 *   pnpm site build                        生成到输出目录
 *   pnpm site check [--release]            检查成品，有问题退出码为 1；--release 另查许可、署名、联系方式
 *   pnpm site preview [--port 4173]        在本机预览（只开在 127.0.0.1）
 *   pnpm site review --list                各章的审校状态
 *   pnpm site review 创 1 [--undo]         标为已人工审校 / 取消
 *   pnpm site review --notes 创 1 [--approve <指纹> …]   看、批准点名词典或其他译本的译注
 *
 * 工作目录：--workdir，或环境变量 BS_WORKDIR，或当前目录；要有 publish.yaml。
 * --grammar 语法稿的目录，默认用仓库的 docs/原文语法，没有这个目录就不生成语法文章。
 * --guide 结构图说明的目录，默认用仓库的 docs/结构图说明；--guide none 不生成（示例用到的章没有公开时用）。
 * --out 输出目录、--font 原始的 SBL_BLit.ttf、--db 公开库，不给时取 publish.yaml 的 local，公开库默认 data/public.sqlite。
 */
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { PublishFile } from '@bs/core';
import { buildSite, type SiteOptions } from './build.js';
import { checkSite } from './check.js';
import { preview } from './preview.js';
import { listReviews, markReviewed, reviewNotes, undoReviewed } from './review.js';

const USAGE = '用法: pnpm site build | check [--release] | preview [--port 4173] | review --list | review <章> [--undo] | review --notes <章> [--approve 指纹|all …]\n      [--workdir 目录] [--out 输出目录] [--font SBL_BLit.ttf] [--db public.sqlite] [--grammar 语法稿目录] [--guide 说明稿目录|none]';
const say = (text: string) => process.stdout.write(`${text}\n`);

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      workdir: { type: 'string' }, out: { type: 'string' }, font: { type: 'string' }, db: { type: 'string' }, grammar: { type: 'string' }, guide: { type: 'string' }, port: { type: 'string', default: '4173' },
      release: { type: 'boolean', default: false }, list: { type: 'boolean', default: false }, undo: { type: 'boolean', default: false },
      notes: { type: 'boolean', default: false }, approve: { type: 'string', multiple: true, default: [] },
    },
  });
  const [command, ...rest] = positionals;
  if (!['build', 'check', 'preview', 'review'].includes(command)) throw new Error(USAGE);
  const workdir = path.resolve(values.workdir ?? process.env.BS_WORKDIR ?? '.');
  const { local } = await new PublishFile(workdir).read();
  const now = new Date();
  const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, '0')).join('-');
  const located = (value: string) => path.resolve(workdir, value.replace(/^~(?=\/)/, homedir()));
  const need = (name: 'out' | 'font') => {
    const value = values[name] ?? local[name];
    if (!value) throw new Error(`没有给 --${name}，publish.yaml 的 local.${name} 也没有写`);
    return located(value);
  };
  const db = values.db || local.db ? located(values.db ?? local.db) : fileURLToPath(new URL('../../../data/public.sqlite', import.meta.url));

  if (command === 'review') {
    const chapter = rest.join(' ');
    if (values.list) say(await listReviews(workdir));
    else if (!chapter) throw new Error(USAGE);
    else if (values.notes) say(await reviewNotes(workdir, db, chapter, values.approve));
    else say(await (values.undo ? undoReviewed(workdir, chapter) : markReviewed(workdir, chapter, today)));
    return;
  }
  const out = need('out');
  if (command === 'preview') {
    await preview(out, Number(values.port));
    say(`预览：http://127.0.0.1:${values.port}/  （Ctrl+C 停止）`);
    return;
  }
  const drafts = (name: 'grammar' | 'guide', folder: string) => {
    const own = fileURLToPath(new URL(`../../../docs/${folder}`, import.meta.url));
    return values[name] ? located(values[name]) : existsSync(own) ? own : undefined;
  };
  const grammar = drafts('grammar', '原文语法');
  const guide = values.guide === 'none' ? undefined : drafts('guide', '结构图说明');
  const options: SiteOptions = { workdir, db, out, font: need('font'), grammar, guide };
  if (command === 'build') {
    const { books, written, removed } = await buildSite(options, today);
    for (const chapter of books.flatMap((book) => book.chapters)) {
      say(`${chapter.bookName} ${chapter.chapter}\t${chapter.review.label}${chapter.withheld.length > 0 ? `\t${chapter.withheld.length} 条译注不公开` : ''}${chapter.untranslated.length > 0 ? `\t没译完，缺第 ${chapter.untranslated.join('、')} 节` : ''}`);
    }
    say(`写入 ${written.length} 个文件，删去 ${removed.length} 个：${out}`);
    return;
  }
  const { errors, notices } = await checkSite(options, values.release);
  for (const notice of notices) say(`留意  ${notice}`);
  for (const error of errors) say(`不过  ${error}`);
  say(errors.length > 0 ? `检查没有通过：${errors.length} 处。` : '检查通过。');
  if (errors.length > 0) process.exitCode = 1;
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
