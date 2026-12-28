#!/usr/bin/env node
/**
 * 列出动词带的介词里还没关联到译文的，按学术词典的依据分档，写成清单供人挑选；不改译文。
 *
 *   pnpm verb-preps 使徒行传                写 <工作目录>/使徒行传/动词介词待核-使徒行传.md
 *   pnpm verb-preps 全部                    已译各卷，每卷一份；只要旧约或新约写「旧约」「新约」
 *   pnpm verb-preps 徒 19-20                只看这几章，清单直接打印，不写文件（译完一章自查用）
 *   pnpm verb-preps 使徒行传 --no-lexicon   不查词典，不分档
 *
 * 词典是工作目录 config.json 的 lexicon（扩展服务器）；没有配置时等于 --no-lexicon。工作目录的解析同 pnpm view。
 */
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { BibleDb, WorkFileStore, findBookByName, listBooks, resolveConfig } from '@bs/core';
import { connectExt, workdirServer } from '@bs/mcp-server/ext-client';
import { chapterVerbPreps, lexiconEvidence, verbPrepsMarkdown, type VerbPrepCandidate } from '@bs/mcp-server/verb-preps';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { workdir: { type: 'string' }, 'no-lexicon': { type: 'boolean', default: false } },
});

const fail = (message: string): never => {
  process.stderr.write(`${message}\n`);
  process.exit(1);
};
if (positionals.length === 0) {
  fail('用法: pnpm verb-preps <书卷|书卷 章[-章]|旧约|新约|全部> [--no-lexicon] [--workdir 目录]');
}

const config = resolveConfig({ ...process.env, ...(values.workdir ? { BS_WORKDIR: values.workdir } : {}) });
const db = new BibleDb(config.dataDb);
const store = new WorkFileStore(config.workdir);
db.setMorphOverrides(() => store.morphOverrides.current());

const input = positionals.join(' ');
// 「徒 19」「徒 19-20」只看这几章；书名自带数字的（约翰一书）不受影响
const part = findBookByName(input) ? null : /^(.*?)\s*(\d+)(?:\s*[-–]\s*(\d+))?$/.exec(input);
const name = part ? part[1] : input;
const [first, last] = part ? [Number(part[2]), Number(part[3] ?? part[2])] : [1, 150];
const groups: Record<string, (id: number) => boolean> = { 全部: () => true, 旧约: (id) => id < 40, 新约: (id) => id >= 40 };
const books = groups[name] ? listBooks().filter((book) => groups[name](book.id)) : [findBookByName(name) ?? fail(`找不到书卷：${name}`)];

const lexicon = values['no-lexicon'] ? undefined : config.lexicon;
const server = lexicon ? workdirServer(config.workdir, lexicon.server) : undefined;
const client = server ? await connectExt(server, { cwd: config.workdir, name: 'bibleskill-verb-preps' }) : undefined;
const evidence = lexicon && client ? lexiconEvidence(db, lexicon, async () => client) : undefined;
try {
  for (const book of books) {
    const found: VerbPrepCandidate[] = [];
    let translated = false;
    for (let chapter = first; chapter <= last; chapter += 1) {
      translated ||= (await store.readClauseTexts(book.name, chapter)).length > 0;
      found.push(...await chapterVerbPreps({ db, store, evidence }, book, chapter));
    }
    if (!translated) {
      if (part) fail(`${input} 还没有译文`);
      continue;
    }
    if (part) {
      process.stdout.write(verbPrepsMarkdown(found, input, new Date().toISOString().slice(0, 10)));
      continue;
    }
    const file = path.join(config.workdir, book.name, `动词介词待核-${book.name}.md`);
    await writeFile(file, verbPrepsMarkdown(found, book.name, new Date().toISOString().slice(0, 10)), 'utf8');
    const count = (level: string) => found.filter((item) => item.evidence.level === level).length;
    process.stdout.write(`${book.name}：${found.length} 处（本节有依据 ${count('verse')}、列有搭配 ${count('pattern')}、词典没提 ${count('none')}、没查到 ${count('unknown')}）→ ${file}\n`);
  }
} finally {
  await client?.close();
}
