/**
 * 监视工作目录里各章的子句分析与译文文件：模型（译读、对话）、命令行或别的窗口改了，界面跟着刷新。
 * 同一章的连串写入合并成一次通知（300ms 内）。
 */
import { watch, type FSWatcher } from 'node:fs';
import path from 'node:path';

export type ChapterChange = { bookName: string; chapter: number };

const WATCHED = /^(.+)[\\/]ch(\d+)[\\/](clause_entities\.json|clauses\.json)$/;

export class WorkdirWatcher {
  private watcher: FSWatcher | null = null;
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly listeners = new Set<(change: ChapterChange) => void>();

  constructor(private readonly workdir: string) {
    try {
      this.watcher = watch(workdir, { recursive: true }, (_event, file) => file && this.onFile(String(file)));
    } catch {
      // 不支持递归监视的平台：只是不自动刷新
    }
  }

  private onFile(file: string): void {
    const match = WATCHED.exec(file);
    if (!match || match[1].includes(path.sep + '.') || match[1].startsWith('.')) {
      return;
    }
    const change = { bookName: match[1], chapter: Number(match[2]) };
    const key = `${change.bookName}|${change.chapter}`;
    clearTimeout(this.timers.get(key));
    this.timers.set(key, setTimeout(() => {
      this.timers.delete(key);
      this.listeners.forEach((listener) => listener(change));
    }, 300));
  }

  subscribe(listener: (change: ChapterChange) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  close(): void {
    this.watcher?.close();
    this.timers.forEach((timer) => clearTimeout(timer));
  }
}
