/**
 * 结构图编辑器（studio）的人工保存：把存盘形态的子句 / 译文还原成提交形态，走 MCP 提交的同一套校验，带乐观锁版本号。
 */
import {
  basicClauseType,
  chapterFromBcv,
  parseClauseId,
  parseScriptureRange,
  type ClauseEntity,
  type ClauseText,
  type PoetryContent,
  type VersionExpectation,
} from '@bs/core';
import { chapterContext } from './poetry-briefing.js';
import { checkPoetryContent } from './poetry-check.js';
import { toSubmission } from './review.js';
import { submitClauseAnalysis, submitTranslation, type Deps } from './service.js';

/** 同一章里连续的节分成一段：submitClauseAnalysis 要求范围内每节都有子句。 */
function verseRuns(bcvs: number[]): number[][] {
  const runs: number[][] = [];
  for (const bcv of [...new Set(bcvs)].sort((a, b) => a - b)) {
    const run = runs.at(-1);
    if (run && run.at(-1)! + 1 === bcv) {
      run.push(bcv);
    } else {
      runs.push([bcv]);
    }
  }
  return runs;
}

function chapterRange(bookName: string, chapter: number, bcvs: number[]) {
  if (bcvs.some((bcv) => chapterFromBcv(bcv) !== chapter)) {
    throw new Error('只能提交同一章的内容');
  }
  return { ...parseScriptureRange(`${bookName} ${chapter}`), startBcv: Math.min(...bcvs), endBcv: Math.max(...bcvs) };
}

/**
 * 编辑器提交的子句（存盘形态，type 为展示码）→ 提交形态，再走 submitClauseAnalysis。
 * 谓词范围改过的子句清空 verbPerson / verbStem，按词法重新回填。
 * 段与段之间可能互相挂接（前段的 parentId 指向后段新改名的子句）：失败的段在其他段写入后再试一次。
 */
export async function editClauseAnalysis(deps: Deps, bookName: string, chapter: number, entities: ClauseEntity[], expected: VersionExpectation) {
  if (entities.length === 0) {
    throw new Error('没有要保存的子句');
  }
  const book = chapterRange(bookName, chapter, entities.map((clause) => parseClauseId(clause.id).bcv));
  const testament = book.isOT ? 'OT' : 'NT';
  const onDisk = new Map((await deps.store.readClauseEntities(book.bookName, chapter)).map((clause) => [clause.id, clause]));
  const submitRun = async (run: number[]) => {
    const verses = new Set(run);
    const raw = entities.filter((clause) => verses.has(parseClauseId(clause.id).bcv)).map(({ version: _version, reviewReasons: _reasons, ...clause }) => {
      const verbChanged = onDisk.get(clause.id)?.verbRange !== clause.verbRange;
      return {
        ...clause,
        type: basicClauseType(testament, clause.type) ?? clause.type,
        verbPerson: verbChanged ? null : clause.verbPerson,
        verbStem: verbChanged ? null : clause.verbStem,
      };
    });
    const runExpected = new Map([...expected].filter(([id]) => verses.has(parseClauseId(id).bcv)));
    return submitClauseAnalysis(deps, { ...book, startBcv: run[0], endBcv: run.at(-1)! }, raw, { expected: runExpected, origin: 'human' });
  };
  const settled = [];
  for (const run of verseRuns(entities.map((clause) => parseClauseId(clause.id).bcv))) {
    settled.push({ run, result: await submitRun(run) });
  }
  const failed = settled.filter((item) => item.result.errors.length > 0);
  if (failed.length > 0 && failed.length < settled.length) {
    for (const item of failed) {
      item.result = await submitRun(item.run);
    }
  }
  const results = settled.map((item) => item.result);
  return {
    writtenVerses: results.flatMap((result) => result.writtenVerses),
    errors: results.flatMap((result) => result.errors),
    needsReview: results.flatMap((result) => result.needsReview ?? []),
    translatedVerses: results.flatMap((result) => (result.translatedVerses ? [result.translatedVerses] : [])),
  };
}

/** 编辑器提交的译文行（存盘形态）→ submit_translation 的提交格式，按每行自己的档位校验，修改历史记为 human。 */
export async function editTranslation(deps: Deps, bookName: string, chapter: number, texts: ClauseText[], expected: VersionExpectation) {
  if (texts.length === 0) {
    throw new Error('没有要保存的译文');
  }
  const range = chapterRange(bookName, chapter, texts.map((text) => text.bcv));
  return submitTranslation(deps, range, texts.map(toSubmission), { expected, origin: 'human' });
}

/**
 * 编辑器改诗行与联：整章的 poetry 换成 content，走分析提交时同一套校验（checkPoetryContent），带版本号乐观锁。
 * 返回形态同 editTranslation：writtenVerses 是改动涉及的章，errors 是校验没过的原因。
 */
export async function editPoetry(deps: Deps, bookName: string, chapter: number, content: PoetryContent, expectedVersion: number) {
  const range = parseScriptureRange(`${bookName} ${chapter}`);
  const { ctx } = await chapterContext(deps, range);
  const { errors } = checkPoetryContent(content, ctx);
  if (errors.length > 0) {
    return { writtenVerses: [], errors: [{ verse: `${chapter} 章诗行`, messages: errors }] };
  }
  await deps.store.writePoetry(bookName, chapter, content, expectedVersion);
  return { writtenVerses: [`${chapter} 章诗行`], errors: [] };
}
