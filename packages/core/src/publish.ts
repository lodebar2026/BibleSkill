/**
 * 公开网站的发布清单（工作目录的 publish.yaml）与章级人工审核标记。
 *
 * - chapters 列出要公开的章，没列的不发布；`reviewed: { at, hash }` 只由人用命令（packages/site 的 review）写，模型没有工具能写。
 * - hash 是标记时这一章的内容指纹：译文、小标题、子句分析、诗歌结构。之后内容一变，状态自动降为「审校后有改动」。
 *   版本号、来源记录与词级对照不算在内，免得重建对照就失效。
 */
import { createHash } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { type Document, isMap, isSeq, parseDocument } from 'yaml';
import { z } from 'zod';
import { bcvOfTokenId } from './ids.js';
import type { Outline } from './outline.js';
import { bookById, chapterFromBcv, parseClauseId, parseScriptureRange, toBcv } from './ref.js';
import type { PoetryFile } from './poetry-schema.js';
import type { ClauseEntity, ClauseText } from './schemas.js';
import type { Segment } from './segments.js';
import type { WorkFileStore } from './store.js';

export const PUBLISH_FILE = 'publish.yaml';

const ReviewedSchema = z.object({ at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期应写 2026-01-31'), hash: z.string().min(1) });
export type Reviewed = z.infer<typeof ReviewedSchema>;

const optionalText = z.string().nullish().transform((value) => value?.trim() ?? '');
const PublishSchema = z.object({
  site: z.object({
    title: optionalText.transform((value) => value || '圣经原文辅读'),
    /** 自己内容（译文、结构分析）的许可名称与链接，如 CC BY 4.0。 */
    license: optionalText,
    licenseUrl: optionalText,
    author: optionalText,
    contact: optionalText,
    /** 网站的公开网址，写进网站仓库的 README。 */
    url: optionalText,
  }).prefault({}),
  chapters: z.record(z.string(), z.object({ reviewed: ReviewedSchema.nullish() }).nullable().transform((value) => value ?? {})).nullish().transform((value) => value ?? {}),
  /** 看过、可以公开的译注（点名词典、其他译本等的）：指纹 → 原文，原文只供人看。 */
  approvedNotes: z.record(z.string(), z.string()).nullish().transform((value) => value ?? {}),
  /** 本机路径：网站输出目录、原文字体文件、公开库；命令行参数优先。不写进网页。 */
  local: z.object({ out: optionalText, font: optionalText, db: optionalText }).prefault({}),
  /** 成品里不许出现的字样（私有工具名等），检查时用；不写进网页。 */
  forbidden: z.array(z.string().min(1)).nullish().transform((value) => value ?? []),
});

export type PublishChapter = { key: string; bookId: number; bookName: string; chapter: number; isOT: boolean; reviewed: Reviewed | null };
export type PublishConfig = Omit<z.infer<typeof PublishSchema>, 'chapters'> & { chapters: PublishChapter[] };

/** 「创 1」「创世记1」→ 书卷与章；必须正好是一整章。 */
export function parseChapter(input: string): Omit<PublishChapter, 'reviewed'> {
  const range = parseScriptureRange(input);
  const chapter = chapterFromBcv(range.startBcv);
  const full = parseScriptureRange(`${range.bookName} ${chapter}`);
  if (full.startBcv !== range.startBcv || full.endBcv !== range.endBcv) {
    throw new Error(`应写一整章，如「创 1」：${input}`);
  }
  return { key: input.trim(), bookId: range.bookId, bookName: range.bookName, chapter, isOT: range.isOT };
}

/** 书卷的网址名，固定用英文全名：genesis、1-samuel、acts。 */
export const bookSlug = (bookId: number): string => bookById(bookId).names[0].toLowerCase().replace(/[^a-z0-9]+/g, '-');

const sameChapter = (a: { bookId: number; chapter: number }, b: { bookId: number; chapter: number }) => a.bookId === b.bookId && a.chapter === b.chapter;

export class PublishFile {
  readonly filePath: string;

  constructor(projectRoot: string) {
    this.filePath = path.join(projectRoot, PUBLISH_FILE);
  }

  private async document(): Promise<Document> {
    const doc = parseDocument(await readFile(this.filePath, 'utf8'));
    if (doc.errors.length > 0) throw new Error(`${this.filePath} 解析失败：${doc.errors[0].message}`);
    return doc;
  }

  async read(): Promise<PublishConfig> {
    const parsed = PublishSchema.safeParse((await this.document()).toJS() ?? {});
    if (!parsed.success) throw new Error(`${this.filePath} 格式不对：${z.prettifyError(parsed.error)}`);
    const chapters: PublishChapter[] = [];
    for (const [key, value] of Object.entries(parsed.data.chapters)) {
      const chapter = { ...parseChapter(key), reviewed: value.reviewed ?? null };
      if (chapters.some((item) => sameChapter(item, chapter))) throw new Error(`${this.filePath} 里这一章写了两次：${key}`);
      chapters.push(chapter);
    }
    chapters.sort((a, b) => a.bookId - b.bookId || a.chapter - b.chapter);
    return { ...parsed.data, chapters };
  }

  /** 改文件，注释与次序保留；先写临时文件再换名。 */
  private async edit(change: (doc: Document) => void): Promise<void> {
    const doc = await this.document();
    change(doc);
    const temporary = `${this.filePath}.tmp`;
    await writeFile(temporary, doc.toString({ lineWidth: 0, flowCollectionPadding: false }), 'utf8');
    await rename(temporary, this.filePath);
  }

  /** 标记（给 reviewed）或取消（null）人工审核；清单里没有这一章时报错。 */
  async setReviewed(chapter: { bookId: number; chapter: number }, reviewed: Reviewed | null): Promise<void> {
    const found = (await this.read()).chapters.find((item) => sameChapter(item, chapter));
    if (!found) throw new Error(`发布清单里没有这一章：${bookById(chapter.bookId).name} ${chapter.chapter}`);
    await this.edit((doc) => {
      const chapters = doc.get('chapters');
      if (!isMap(chapters)) return;
      // 清单的键照用户写的原样；yaml 会把首尾空白去掉，按解析后的键找
      const pair = chapters.items.find((item) => String(item.key).trim() === found.key);
      if (!pair) return;
      if (!isMap(pair.value)) pair.value = doc.createNode({});
      const entry = pair.value as { set(key: string, value: unknown): void; delete(key: string): boolean };
      if (reviewed) entry.set('reviewed', doc.createNode({ ...reviewed }, { flow: true }));
      else entry.delete('reviewed');
    });
  }

  async approveNotes(notes: Array<{ hash: string; text: string }>): Promise<void> {
    await this.edit((doc) => {
      const current = doc.get('approvedNotes');
      if (!isMap(current)) {
        if (isSeq(current)) throw new Error(`${this.filePath} 的 approvedNotes 应是「指纹: 原文」`);
        doc.set('approvedNotes', doc.createNode({}));
      }
      // 清单里原写成 {} 的，改成一条一行
      (doc.get('approvedNotes') as { flow?: boolean }).flow = false;
      for (const note of notes) doc.setIn(['approvedNotes', note.hash], note.text);
    });
  }
}

export type ChapterContent = { entities: ClauseEntity[]; texts: ClauseText[]; outline: Outline; poetry: PoetryFile };

export async function readChapterContent(store: WorkFileStore, bookName: string, chapter: number): Promise<ChapterContent> {
  const [entities, texts, outline, poetry] = await Promise.all([
    store.readClauseEntities(bookName, chapter), store.readClauseTexts(bookName, chapter), store.readOutline(bookName), store.readPoetry(bookName, chapter),
  ]);
  return { entities, texts, outline, poetry };
}

/** 键按字母序的 JSON：文件里字段次序变了，指纹不变。 */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.entries(value).filter(([, item]) => item !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}
export const contentHash = (value: unknown): string => createHash('sha256').update(canonical(value)).digest('hex').slice(0, 16);

/** 翻译记录（log）不公开，不算进指纹。 */
const withoutLog = (formatted: string): unknown => (JSON.parse(formatted) as Segment[]).map(({ log: _log, ...segment }) => segment);

/** 一章的内容指纹。译文里只取成文的部分；段首（paraTitle 是否为空）算在内，旧标题文字不算。 */
export function chapterFingerprint(content: ChapterContent, bookId: number, chapter: number): string {
  const inChapter = (bcv: number) => bcv >= toBcv(bookId, chapter, 0) && bcv <= toBcv(bookId, chapter, 999);
  const { version: _version, ...poetry } = content.poetry;
  return contentHash({
    texts: content.texts.map((text) => ({
      id: `${text.bcv}${text.sub}`, span: text.translationSpan, formatted: withoutLog(text.formatted), paragraph: text.paraTitle !== null,
      renderings: text.renderings.map((item) => ({ tokens: item.tokens, zh: item.zh, note: item.note, brief: item.brief })), alternatives: text.alternatives,
    })).sort((a, b) => (a.id < b.id ? -1 : 1)),
    clauses: content.entities.map(({ version: _v, sources: _s, seedDiff: _d, reviewReasons: _r, ...clause }) => clause).sort((a, b) => (a.id < b.id ? -1 : 1)),
    headings: content.outline.headings.filter((item) => inChapter(bcvOfTokenId(item.start))).map((item) => ({ start: item.start, title: item.title })),
    poetry,
  });
}

export type ReviewState = { state: 'reviewed' | 'changed' | 'unreviewed'; label: string; at?: string };

export function reviewState(reviewed: Reviewed | null | undefined, fingerprint: string): ReviewState {
  if (!reviewed) return { state: 'unreviewed', label: 'AI 译稿，未经人工审校' };
  if (reviewed.hash !== fingerprint) return { state: 'changed', label: '人工审校后有改动', at: reviewed.at };
  return { state: 'reviewed', label: `已人工审校（${reviewed.at}）`, at: reviewed.at };
}

/** 还标着待复核的子句，如「1:2b」；标记审核时列出来提醒。 */
export const pendingClauses = (entities: ClauseEntity[]): string[] => entities.filter((clause) => clause.status === 'needs-review').map((clause) => {
  const { bcv, sub } = parseClauseId(clause.id);
  return `${chapterFromBcv(bcv)}:${bcv % 1000}${sub}`;
});
