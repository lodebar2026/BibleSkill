/**
 * 每轮的完整记录：发给模型的提示词、模型的文字与思考、每次工具调用的参数与结果、用量。
 * 存在 .studio/sessions/<会话 id>/<轮 id>.json（会话文件里只留输出末尾，免得会话文件太大）；
 * 跑着的时候在内存里，每隔几秒写一次盘，结束时再写一次。连续的文字片段合成一条。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AgentOutput } from '@bs/core';
import type { StepTask } from './sessions.js';

export type LogEntry = { at: string; step?: StepTask } & (
  | AgentOutput
  /** 发给模型的提示词。 */
  | { kind: 'prompt'; text: string; model: string }
  /** 译读的一步开始。 */
  | { kind: 'step'; task: StepTask; model?: string; range?: string }
);

const SAVE_DELAY = 3000;

export class Transcript {
  readonly entries: LogEntry[] = [];
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly file: string) {}

  /** 加一条；文字、思考接在同一步的上一条后面。返回实际加上的这一条（给界面实时显示）。 */
  push(entry: LogEntry): LogEntry {
    const last = this.entries.at(-1);
    if (last && (entry.kind === 'text' || entry.kind === 'thinking' || entry.kind === 'log') && last.kind === entry.kind && last.step === entry.step) {
      (last as { text: string }).text += (entry as { text: string }).text;
    } else {
      this.entries.push(entry);
    }
    this.timer ??= setTimeout(() => this.save(), SAVE_DELAY);
    return entry;
  }

  save(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    mkdirSync(path.dirname(this.file), { recursive: true });
    writeFileSync(this.file, JSON.stringify(this.entries));
  }
}

export function transcriptFile(sessionsDir: string, sessionId: string, turnId: string): string {
  return path.join(sessionsDir, path.basename(sessionId), `${path.basename(turnId)}.json`);
}

export function readTranscript(file: string): LogEntry[] {
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as LogEntry[] : [];
}
