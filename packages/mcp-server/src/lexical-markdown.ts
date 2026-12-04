/**
 * 词义统计报告（Markdown，给人看）：实词、虚词的一词多译与多词一译，语法字的来源分布。
 * 数据同 consistency_report 的 lexical（lexical-stats.ts）。
 */
import type { LexicalGroupReport, LexicalReport } from './lexical-stats.js';

const percent = (part: number, whole: number) => (whole === 0 ? '—' : `${Math.round((part / whole) * 1000) / 10}%`);
const cell = (value: string) => value.replace(/\|/g, '\\|');

/** 子句键（`1001001a`、`44007034b`）写成「章:节+字母」。 */
function where(rowKey: string): string {
  const match = rowKey.match(/^(\d+)(\d{3})(\d{3})([a-z]+)$/);
  return match ? `${Number(match[2])}:${Number(match[3])}${match[4]}` : rowKey;
}

function oneToManyTable(group: LexicalGroupReport, limit: number, showInferred: boolean): string[] {
  if (group.oneToMany.length === 0) return ['（没有）', ''];
  const lines = [
    '| 原文 | 释义 | 次数 | 译法（次数；例） |',
    '|---|---|---|---|',
  ];
  for (const item of group.oneToMany.slice(0, limit)) {
    // 推断的次数只在与总数不同时标（虚词大多全靠推断）
    const renderings = item.renderings.map((r) => `${cell(r.zh)} ${r.count}${showInferred && r.inferred && r.inferred < r.count ? `（其中推断 ${r.inferred}）` : ''}（${r.examples.slice(0, 3).map(where).join('、')}）`).join('；');
    lines.push(`| ${cell(item.lemma)} ${item.strong} | ${cell(item.glossEn)} | ${item.total} | ${renderings} |`);
  }
  if (group.oneToMany.length > limit) lines.push('', `（另有 ${group.oneToMany.length - limit} 条未列出）`);
  return [...lines, ''];
}

function manyToOneTable(group: LexicalGroupReport, limit: number): string[] {
  if (group.manyToOne.length === 0) return ['（没有）', ''];
  const lines = ['| 中文 | 原文词（次数） |', '|---|---|'];
  for (const item of group.manyToOne.slice(0, limit)) {
    lines.push(`| ${cell(item.zh)} | ${item.words.map((w) => `${cell(w.lemma)}（${cell(w.glossEn)}）${w.count}`).join('；')} |`);
  }
  if (group.manyToOne.length > limit) lines.push('', `（另有 ${group.manyToOne.length - limit} 条未列出）`);
  return [...lines, ''];
}

export function lexicalMarkdown(report: LexicalReport, scope: string, date: string): string {
  const { counts } = report;
  return [
    `# 词义统计：${scope}`,
    '',
    `${date} 生成。按词级对照（各章 alignment.json）统计：每个原文词的译法只取它的词义字，复数的「们」、完成体的「了」、属格的「的」等语法带出的字不算（「他们」与「他」算同一译法），另在最后一节按来源统计。`,
    '几个词合译成同一段中文的（`首-末` 短语、合译）不进一词多译、多词一译。',
    '',
    `已译的词 ${counts.words} 个：对上词义 ${counts.aligned}（${percent(counts.aligned, counts.words)}，其中靠推断 ${counts.inferred}），合译 ${counts.phrase}，没对上 ${counts.unaligned}（多是不译的冠词、宾格标记、连词）。`,
    '',
    '## 实词：一词多译',
    '',
    '同一义项（senseKey）有几种词义译法。',
    '',
    ...oneToManyTable(report.content, 300, false),
    '## 实词：多词一译',
    '',
    '不同的原文词（Strong 号）译成同一个词；同一个词的不同义项译成同一个字不算。',
    '',
    ...manyToOneTable(report.content, 300),
    '## 虚词、代词：一词多译',
    '',
    '按 Strong 号。虚词大多没有 rendering、靠推断对上（可能个别对错），只有一部分推断时标「其中推断」。高频虚词不强求统一。',
    '',
    ...oneToManyTable(report.function, 150, true),
    '## 虚词、代词：多词一译',
    '',
    ...manyToOneTable(report.function, 150),
    '## 语法带出的字',
    '',
    '| 来源 | 次数 | 译成（次数） |',
    '|---|---|---|',
    ...report.grammar.map((item) => `| ${item.kind} | ${item.total} | ${item.zh.slice(0, 12).map((z) => `${cell(z.zh)} ${z.count}`).join('；')} |`),
    '',
  ].join('\n');
}
