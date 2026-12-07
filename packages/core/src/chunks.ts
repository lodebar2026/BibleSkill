/**
 * 长篇译读的分块：把一个范围（可以是整卷）切成若干块，每块单独交给模型分析、翻译，免得一个会话里堆满几十批 briefing。
 *
 * 块的边界放在段首：有分段数据（db 的 paragraph 表，如新约 UBS5、旧约 ESV）时按它；没有时旧约用 MT 的 פ / ס，
 * 新约用章首与句末标点。每块约 15 节，最多 25 节；一段太长、25 节内找不到段首时，宁可把块拉长到 40 节以内也不从段中切开，
 * 再找不到才在最弱的地方切（句末、节界）。
 */
import type { BibleDb } from './db.js';
import { bcvOfTokenId } from './ids.js';
import { bookById, chapterFromBcv, findBookByName, parseClauseId, parseScriptureRange, type ScriptureRange } from './ref.js';
import type { ClauseEntity, ClauseText } from './schemas.js';
import { isPsalmTitle, poetryGenre } from './poetry.js';

/** 一节作为块起点的合适程度：5 体裁交界（诗与散文之间，块不跨体裁），4 带小标题的段首，3 段首（分段数据、MT פ），2 次一级（MT ס、没有分段数据时的章首），1 句末、节中分段或（有分段数据时的）章首，0 只是节界。 */
export type VerseBoundary = { bcv: number; strength: number };

/** genre：块内是诗（poetry）、散文（prose），还是先知书等要模型判断的（check）；混在一起时为 mixed。 */
export type Chunk = { range: string; startBcv: number; endBcv: number; verses: number[]; genre: 'poetry' | 'prose' | 'check' | 'mixed' };

/** 体裁交界的强度：高于一切分段，块尽量不跨诗与散文。 */
const GENRE_EDGE = 5;

function genreOf(bcv: number): 'poetry' | 'prose' | 'check' {
  // 诗篇标题与诗同块
  return isPsalmTitle(bcv) ? 'poetry' : poetryGenre(bcv) ?? 'prose';
}

export type ChunkOptions = { target?: number; min?: number; max?: number; stretch?: number };

const DEFAULTS = { target: 15, min: 6, max: 25, stretch: 40 };
/** 算作“段首”的强度：25 节内没有这么强的边界时，往后找到 stretch 节。 */
const PARAGRAPH = 2;

/** 只写书名（「创世记」「徒」）时展开为整卷；其余原样。 */
export function resolveRangeText(db: Pick<BibleDb, 'lastVerseOfBook'>, input: string): string {
  const book = findBookByName(input.trim());
  if (!book) {
    return input.trim();
  }
  const last = db.lastVerseOfBook(book.id);
  if (last === undefined) {
    throw new Error(`数据库里没有${book.name}`);
  }
  return `${book.name} 1-${chapterFromBcv(last)}`;
}

/** 范围内每节作为块起点的强度。 */
export function verseBoundaries(db: Pick<BibleDb, 'verseEdges' | 'hasParagraphs' | 'paragraphsInRange'>, range: ScriptureRange): VerseBoundary[] {
  const edges = db.verseEdges(range.startBcv, range.endBcv);
  const hasParagraphs = db.hasParagraphs(range.bookId);
  const breaks = hasParagraphs ? db.paragraphsInRange(range.startBcv, range.endBcv) : [];
  const verseInitial = new Map(breaks.map((item) => [item.tokenId, item.heading]));
  const midVerse = new Set(breaks.map((item) => item.bcv));
  return edges.map((edge, index) => {
    const previous = edges[index - 1];
    const chapterStart = !previous || chapterFromBcv(previous.bcv) !== chapterFromBcv(edge.bcv);
    let strength = 0;
    if (hasParagraphs) {
      strength = verseInitial.has(edge.firstId) ? (verseInitial.get(edge.firstId) ? 4 : 3) : midVerse.has(edge.bcv) || chapterStart ? 1 : 0;
    } else if (range.isOT) {
      const mark = previous?.lastAfter ?? '';
      strength = mark.includes('פ') ? 3 : mark.includes('ס') || chapterStart ? 2 : 0;
    } else {
      strength = chapterStart ? 2 : /[.;]\s*$/.test(previous?.lastAfter ?? '') ? 1 : 0;
    }
    const genreEdge = !!previous && (genreOf(previous.bcv) === 'poetry') !== (genreOf(edge.bcv) === 'poetry');
    return { bcv: edge.bcv, strength: genreEdge ? Math.max(strength, GENRE_EDGE) : strength };
  });
}

/** 切块：返回每块的起止（verses 的下标，左闭右开）。纯函数。 */
export function planChunkBounds(verses: VerseBoundary[], options: ChunkOptions = {}): Array<[number, number]> {
  const { target, min, max, stretch } = { ...DEFAULTS, ...options };
  const n = verses.length;
  const bounds: Array<[number, number]> = [];
  let start = 0;
  while (start < n) {
    if (n - start <= max) {
      bounds.push([start, n]);
      break;
    }
    // 切在 cut 之前：本块 start..cut-1；剩下的不少于 min 节
    const score = (cut: number) => verses[cut].strength * 1000 - Math.abs(cut - start - target);
    let best = -1;
    for (let cut = start + min; cut <= Math.min(start + max, n - min); cut += 1) {
      if (best < 0 || score(cut) > score(best)) best = cut;
    }
    if (verses[best].strength < PARAGRAPH) {
      // 一段太长：往后找最近的段首，不从段中切开
      for (let cut = start + max + 1; cut <= Math.min(start + stretch, n - min); cut += 1) {
        if (verses[cut].strength >= PARAGRAPH) {
          best = cut;
          break;
        }
      }
    }
    bounds.push([start, best]);
    start = best;
  }
  return bounds;
}

export function chunkLabel(bookName: string, startBcv: number, endBcv: number): string {
  const [c1, v1, c2, v2] = [chapterFromBcv(startBcv), startBcv % 1000, chapterFromBcv(endBcv), endBcv % 1000];
  return c1 === c2 ? `${bookName} ${c1}:${v1}-${v2}` : `${bookName} ${c1}:${v1}-${c2}:${v2}`;
}

/** 把范围切成块；范围不长时只有一块（range 原样）。 */
export function planChunks(db: Pick<BibleDb, 'verseEdges' | 'hasParagraphs' | 'paragraphsInRange'>, rangeText: string, options: ChunkOptions = {}): Chunk[] {
  const range = parseScriptureRange(rangeText);
  const verses = verseBoundaries(db, range);
  if (verses.length === 0) {
    throw new Error(`${rangeText} 没有经文`);
  }
  const bookName = bookById(range.bookId).name;
  const bounds = planChunkBounds(verses, options);
  return bounds.map(([start, end]) => {
    const bcvs = verses.slice(start, end).map((verse) => verse.bcv);
    const startBcv = bcvs[0];
    const endBcv = bcvs.at(-1)!;
    const genres = new Set(bcvs.map(genreOf));
    const genre = genres.size === 1 ? [...genres][0] : 'mixed';
    return { range: bounds.length === 1 ? rangeText.trim() : chunkLabel(bookName, startBcv, endBcv), startBcv, endBcv, verses: bcvs, genre };
  });
}

/** 块里做到哪一步：每节都有子句覆盖算分析过；分析过、且块内每个子句都有译文行算翻译过。 */
export function chunkProgress(
  chunk: Pick<Chunk, 'verses' | 'startBcv' | 'endBcv'>,
  clauses: Array<Pick<ClauseEntity, 'id' | 'firstWordId' | 'lastWordId'>>,
  texts: Array<Pick<ClauseText, 'bcv' | 'sub' | 'formatted' | 'translationSpan'>>,
): { analyzed: boolean; translated: boolean } {
  const spans = clauses.map((clause) => [bcvOfTokenId(clause.firstWordId), bcvOfTokenId(clause.lastWordId)] as const);
  const analyzed = chunk.verses.every((bcv) => spans.some(([first, last]) => first <= bcv && bcv <= last));
  if (!analyzed) {
    return { analyzed, translated: false };
  }
  const done = new Set(
    texts.filter((text) => text.translationSpan === 0 || text.formatted.trim() !== '' && text.formatted !== '[]').map((text) => `${text.bcv}${text.sub}`),
  );
  const own = clauses.filter((clause) => {
    const { bcv } = parseClauseId(clause.id);
    return bcv >= chunk.startBcv && bcv <= chunk.endBcv;
  });
  return { analyzed, translated: own.every((clause) => done.has(clause.id)) };
}

/** 块里还没做的节：没有子句覆盖的节（分析），有子句还没译文行的节（翻译，含没分析的节）。按节排序。 */
export function chunkMissing(
  chunk: Pick<Chunk, 'verses' | 'startBcv' | 'endBcv'>,
  clauses: Array<Pick<ClauseEntity, 'id' | 'firstWordId' | 'lastWordId'>>,
  texts: Array<Pick<ClauseText, 'bcv' | 'sub' | 'formatted' | 'translationSpan'>>,
): { unanalyzed: number[]; untranslated: number[] } {
  const spans = clauses.map((clause) => [bcvOfTokenId(clause.firstWordId), bcvOfTokenId(clause.lastWordId)] as const);
  const unanalyzed = chunk.verses.filter((bcv) => !spans.some(([first, last]) => first <= bcv && bcv <= last));
  const done = new Set(
    texts.filter((text) => text.translationSpan === 0 || text.formatted.trim() !== '' && text.formatted !== '[]').map((text) => `${text.bcv}${text.sub}`),
  );
  const pending = clauses
    .map((clause) => ({ id: clause.id, bcv: parseClauseId(clause.id).bcv }))
    .filter(({ id, bcv }) => bcv >= chunk.startBcv && bcv <= chunk.endBcv && !done.has(id))
    .map(({ bcv }) => bcv);
  const untranslated = [...new Set([...unanalyzed, ...pending])].sort((a, b) => a - b);
  return { unanalyzed, untranslated };
}
