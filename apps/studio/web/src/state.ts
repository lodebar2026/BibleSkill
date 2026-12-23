/**
 * 界面状态：当前范围、这几章的子句与译文（带版本号）、选中的子句；变了通知各面板。
 */
import type { ClauseEntity, ClauseText, PoetryFile } from '@bs/core';
import { api } from './api.js';

export type Word = { id: string; bcv: number; text: string; after: string; gloss: string };
export type ChapterData = { chapter: number; entities: ClauseEntity[]; texts: ClauseText[]; poetry: PoetryFile };
export type RangeData = { bookName: string; isOT: boolean; startBcv: number; endBcv: number; chapters: ChapterData[]; words: Word[] };
export type ServerState = {
  workdir: string | null;
  range: string | null;
  models: { analyze: string; translate: string; compare: string; chat: string } | null;
  comparison: {
    configured: boolean; calls: number; order: string[];
    /** 能整章取译本：对照阅读里可以换译本。 */
    chapter: boolean;
    /** 对照纠错的参照：参照项目名、要比较的译本代码（config.json 的 reference）。 */
    reference: { projects: Array<{ name: string; label?: string }>; versions: string[] };
  } | null;
  lexicon: { configured: boolean } | null;
  grammar: { configured: boolean; article: boolean } | null;
  /** 背景：configured 是配了扩展，commentary 是配了背景注释，tipnr 是数据库里有公开专名数据。 */
  background: { configured: boolean; commentary: boolean; tipnr: boolean } | null;
  busy: boolean;
};

type Listener = () => void;

class AppState {
  server: ServerState | null = null;
  range: string | null = null;
  data: RangeData | null = null;
  selected: string | null = null;
  /** 「词典」页要查的词（点原文词、浮出栏「查词」时设）。 */
  dictWord: string | null = null;
  private readonly listeners = new Map<string, Set<Listener>>();

  on(event: 'data' | 'select' | 'reveal' | 'server' | 'dict', listener: Listener): void {
    const set = this.listeners.get(event) ?? new Set();
    set.add(listener);
    this.listeners.set(event, set);
  }

  emit(event: 'data' | 'select' | 'reveal' | 'server' | 'dict'): void {
    this.listeners.get(event)?.forEach((listener) => listener());
  }

  setDictWord(id: string): void {
    if (this.dictWord === id) return;
    this.dictWord = id;
    this.emit('dict');
  }

  inRange(bcv: number): boolean {
    return Boolean(this.data && bcv >= this.data.startBcv && bcv <= this.data.endBcv);
  }

  /** 范围内的子句（按 id 排）。 */
  clauses(): ClauseEntity[] {
    return (this.data?.chapters ?? []).flatMap((chapter) => chapter.entities).filter((clause) => this.inRange(Number(clause.id.match(/^\d+/)![0])));
  }

  clause(id: string | null): ClauseEntity | undefined {
    return id ? this.data?.chapters.flatMap((chapter) => chapter.entities).find((clause) => clause.id === id) : undefined;
  }

  chapterOf(id: string): ChapterData | undefined {
    const chapter = Math.floor(Number(id.match(/^\d+/)![0]) / 1000) % 1000;
    return this.data?.chapters.find((item) => item.chapter === chapter);
  }

  /** 子句的原文（首词到末词，含嵌在中间的从句的词）。 */
  words(clause: ClauseEntity): Word[] {
    return (this.data?.words ?? []).filter((word) => word.id >= clause.firstWordId && word.id <= clause.lastWordId);
  }

  async loadServer(): Promise<ServerState> {
    this.server = await api<ServerState>('/api/state');
    this.emit('server');
    return this.server;
  }

  async load(range: string): Promise<void> {
    const data = await api<RangeData>(`/api/chapter?range=${encodeURIComponent(range)}`);
    const changedRange = this.range !== range;
    this.range = range;
    this.data = data;
    if (changedRange || (this.selected && !this.clause(this.selected))) {
      this.selected = null;
    }
    this.emit('data');
    if (changedRange) {
      this.emit('select');
      void api('/api/state', { range });
    }
  }

  async reload(): Promise<void> {
    if (this.range) {
      await this.load(this.range);
    }
  }

  select(id: string | null): void {
    if (this.selected !== id) {
      this.selected = id;
      this.emit('select');
    }
  }

  /** 从别处的链接跳到子句：选中并滚到它；已经选中的（如本章只有一个复核项，点过一次）也照样跳。 */
  reveal(id: string): void {
    this.select(id);
    this.emit('reveal');
  }

  /** 这一章各子句、译文行的版本号（编辑时作乐观锁）；诗行与联整章一个版本号。 */
  versions(chapter: ChapterData, target: 'clauses' | 'texts' | 'poetry'): Record<string, number> {
    if (target === 'poetry') {
      return { poetry: chapter.poetry.version };
    }
    return target === 'clauses'
      ? Object.fromEntries(chapter.entities.map((clause) => [clause.id, clause.version]))
      : Object.fromEntries(chapter.texts.map((text) => [`${text.bcv}${text.sub}`, text.version]));
  }
}

export const state = new AppState();
