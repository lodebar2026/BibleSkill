/**
 * 词级对照存盘：每章一个 alignment.json，与 clauses.json 放在一起，供统计、对比与显示用。
 *
 * 每行译文（`${bcv}${sub}`）记它的切分：segments 依次拼起来就是这一行的纯文本（补词不带括号），
 * 每段的 w 是所译的原文词、g 是由哪些词的语法带出、k 是语法的来源（同 diagram-align.ts 的 WordCell）；
 * inferred 是没有 rendering、靠推断对上的词。hash 是译文、renderings 与这一行所译的词的指纹。
 *
 * 读取时（结构图、报告、补生成命令）按指纹核对：对不上的行重算（译文从哪条路径改的都一样），对得上的照旧，
 * 所以规则改进后已存的结果不变，统计可以前后比较；要按新规则重算用 rebuild。
 * manual 的行是人工改正过的，指纹对不上时不重算，标 stale 等人看。
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { Token } from './db.js';
import { alignRow, rowWords, type WordCell } from './diagram-align.js';
import { segmentsText, type ClauseText } from './schemas.js';
import type { WorkFileStore } from './store.js';

export const ALIGNMENT_FILE = 'alignment.json';

const SegmentSchema = z.object({ t: z.string(), w: z.string().optional(), g: z.string().optional(), k: z.string().optional() });
const RowSchema = z.object({
  hash: z.string(),
  segments: z.array(SegmentSchema),
  inferred: z.array(z.string()).default([]),
  manual: z.boolean().optional(),
  stale: z.boolean().optional(),
});
export const AlignmentFileSchema = z.object({ rows: z.record(z.string(), RowSchema) });

export type AlignmentSegment = z.infer<typeof SegmentSchema>;
export type AlignmentRow = z.infer<typeof RowSchema>;
export type AlignmentFile = z.infer<typeof AlignmentFileSchema>;

/** 一行的指纹：译文分段、renderings（词、译法、位置）与这一行所译的词（子句切分改了也要重算）。 */
export function rowHash(text: Pick<ClauseText, 'formatted' | 'renderings'>, words: string[]): string {
  const payload = JSON.stringify([text.formatted, text.renderings.map((item) => [item.tokens, item.zh, item.at ?? null]), words]);
  return createHash('sha1').update(payload).digest('hex').slice(0, 16);
}

/** 每字的对照 → 段（相邻对照相同的字合为一段）。 */
export function toSegments(plain: string, cells: WordCell[]): AlignmentSegment[] {
  const segments: AlignmentSegment[] = [];
  for (let offset = 0; offset < plain.length; offset += 1) {
    const cell = cells[offset] ?? { w: '', g: '', k: '' };
    const last = segments.at(-1);
    if (last && (last.w ?? '') === cell.w && (last.g ?? '') === cell.g && (last.k ?? '') === cell.k) {
      last.t += plain[offset];
    } else {
      segments.push({ t: plain[offset], ...(cell.w ? { w: cell.w } : {}), ...(cell.g ? { g: cell.g } : {}), ...(cell.k ? { k: cell.k } : {}) });
    }
  }
  return segments;
}

/** 段 → 每字（UTF-16 下标）的对照。 */
export function toCells(segments: AlignmentSegment[]): WordCell[] {
  return segments.flatMap((segment) => Array.from({ length: segment.t.length }, () => ({ w: segment.w ?? '', g: segment.g ?? '', k: segment.k ?? '' })));
}

function alignmentPath(store: WorkFileStore, bookName: string, chapter: number): string {
  return path.join(store.chapterDir(bookName, chapter), ALIGNMENT_FILE);
}

export async function readAlignment(store: WorkFileStore, bookName: string, chapter: number): Promise<AlignmentFile> {
  const filePath = alignmentPath(store, bookName, chapter);
  let raw: string;
  try {
    raw = await readFile(filePath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { rows: {} };
    throw error;
  }
  const parsed = AlignmentFileSchema.safeParse(JSON.parse(raw));
  if (!parsed.success) {
    throw new Error(`${filePath} 格式不对: ${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}

export type EnsureResult = {
  file: AlignmentFile;
  /** 这次重算的行。 */
  computed: string[];
  /** 人工改正过、但译文已改、对照可能过期的行。 */
  stale: string[];
  /** 写回了文件。 */
  written: boolean;
};

/**
 * 核对并补齐一章的对照：没有的行、指纹对不上的行重算（manual 的除外，标 stale），没有译文了的行删掉。
 * tokens 须含本章全部的词。write 为 false 时只在内存里重算（只读的报告用）；rebuild 时不是 manual 的行一律按现在的规则重算。
 */
export async function ensureAlignment(
  store: WorkFileStore,
  bookName: string,
  chapter: number,
  tokens: Token[],
  options: { write?: boolean; rebuild?: boolean } = {},
): Promise<EnsureResult> {
  const [texts, clauses, previous] = await Promise.all([
    store.readClauseTexts(bookName, chapter),
    store.readClauseEntities(bookName, chapter),
    readAlignment(store, bookName, chapter),
  ]);
  const rows = rowWords(texts, clauses, tokens);
  const next: AlignmentFile = { rows: {} };
  const computed: string[] = [];
  const stale: string[] = [];
  for (const text of texts) {
    if (text.translationSpan === 0) continue;
    const key = `${text.bcv}${text.sub}`;
    const words = rows.get(key) ?? [];
    const hash = rowHash(text, words.map((word) => word.id));
    const existing = previous.rows[key];
    if (existing?.manual) {
      const isStale = existing.hash !== hash;
      next.rows[key] = { ...existing, ...(isStale ? { stale: true } : {}) };
      if (!isStale) delete next.rows[key].stale;
      if (isStale) stale.push(key);
      continue;
    }
    if (existing && existing.hash === hash && !options.rebuild) {
      next.rows[key] = existing;
      continue;
    }
    const plain = segmentsText(text.formatted);
    const { cells, inferred } = alignRow(text, plain, tokens, words);
    next.rows[key] = { hash, segments: toSegments(plain, cells), inferred };
    computed.push(key);
  }
  // 每行译文写成一行，改动时 diff 只涉及改了的行；与现有文件逐字比较，内容、格式都没变就不写
  const body = Object.entries(next.rows).map(([key, row]) => `    ${JSON.stringify(key)}: ${JSON.stringify(row)}`).join(',\n');
  const serialized = `{\n  "rows": {\n${body}\n  }\n}\n`;
  const filePath = alignmentPath(store, bookName, chapter);
  const current = await readFile(filePath, 'utf8').catch(() => '');
  const changed = serialized !== current;
  if (options.write && changed) {
    await mkdir(path.dirname(filePath), { recursive: true });
    const temp = `${filePath}.${process.pid}.tmp`;
    await writeFile(temp, serialized, 'utf8');
    await rename(temp, filePath);
  }
  return { file: next, computed, stale, written: !!options.write && changed };
}

/** 各行的每字对照（行键 → WordCell[]），给结构图用。 */
export function alignmentCells(file: AlignmentFile): Map<string, WordCell[]> {
  return new Map(Object.entries(file.rows).map(([key, row]) => [key, toCells(row.segments)]));
}
