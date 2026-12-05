/**
 * 「语法」「词典」页的「翻译」：把页面上显示的英文语法书论述、词典词条交给对话模型（config.json 的 models.chat）译成简体中文。
 * 不带任务、不提交，只取模型的文字。译文存在工作目录 .studio/translations/<类别>/<hash>.json
 * （hash 取标题与原文，与模型无关），下次同一段直接用；「重译」（refresh）重新调模型并覆盖。
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseModelSpec, runAgent } from '@bs/core';
import type { Workspace } from './workspace.js';

export const TRANSLATE_KINDS = ['grammar', 'lexicon'] as const;
export type TranslateKind = typeof TRANSLATE_KINDS[number];

const MAX_CHARS = 20_000;
const DIR = '.studio/translations';

export type SavedTranslation = { title: string; text: string; model: string; at: string };
export type TranslateResult = { text: string; model: string; cached: boolean } | { error: string };

const COMMON = [
  '- 只输出译文，不要前言、总结或解释；不要调用任何工具。',
  '- 希伯来文、希腊文、亚兰文原文照抄不译；经文出处（如 Gn 31:15、Jb 13:17）照抄。',
  '- 语法术语用通行的中文译名，第一次出现时括注英文（如「独立不定式（infinitive absolute）」）。',
  '- 文中的 ⟦数字⟧…⟦/数字⟧、⟦数字/⟧ 是格式标记（斜体、加粗、经文出处、链接、原文字体等），必须全部原样保留：'
    + '每个标记都要出现、只出现一次，开、闭标记成对，包住对应的译文；可以随中文语序挪动位置，不要增删、改号。',
];

const INTRO: Record<TranslateKind, string[]> = {
  grammar: [
    '把下面这段圣经原文语法书的论述译成简体中文。要求：',
    ...COMMON,
    '- 原文的英文释义（引号或斜体里的经文英译）译成中文；保留原来的分段与小节字母（单独一行的 a、b、r 等）。',
  ],
  lexicon: [
    '把下面这段圣经原文词典的词条译成简体中文。要求：',
    ...COMMON,
    '- 保留词条的结构：义项编号（1、2、a、b、I、II 等）、分段与列表照原样；各义项的英文释义词译成中文，可并列几个中文词。',
    '- 词典的缩写（如 ptc.、impf.、cj.、abs.、sg.）按意思译出；书目、作者、文献缩写（如 HAL、KBL、Zorell、LSJ）照抄。',
  ],
};

export function translatePrompt(kind: TranslateKind, title: string, text: string): string {
  return [...INTRO[kind], '', title ? `标题：${title}` : '', '', text].join('\n');
}

export const translationKey = (title: string, text: string) => createHash('sha256').update(`${title}\n${text}`).digest('hex').slice(0, 32);

export class Translator {
  /** 正在译的（同一段同时点几次只调一次模型）。 */
  private readonly running = new Map<string, Promise<SavedTranslation>>();

  constructor(private readonly ws: Workspace, private readonly env: NodeJS.ProcessEnv) {}

  private file(kind: TranslateKind, key: string): string {
    return path.join(this.ws.workdir, DIR, kind, `${key}.json`);
  }

  /** 存过的译文；没有时为 null。 */
  saved(kind: TranslateKind, title: string, text: string): (SavedTranslation & { cached: true }) | null {
    try {
      const saved = JSON.parse(readFileSync(this.file(kind, translationKey(title, text)), 'utf8')) as SavedTranslation;
      return saved.text ? { ...saved, cached: true } : null;
    } catch {
      return null;
    }
  }

  async translate(kind: TranslateKind, title: string, text: string, options: { model?: string; refresh?: boolean } = {}): Promise<TranslateResult> {
    if (!text.trim()) return { error: '没有要翻译的内容' };
    if (text.length > MAX_CHARS) return { error: `内容太长（${text.length} 字符），请缩小范围再翻译` };
    if (!options.refresh) {
      const saved = this.saved(kind, title, text);
      if (saved) return { text: saved.text, model: saved.model, cached: true };
    }
    const key = `${kind}/${translationKey(title, text)}`;
    let job = this.running.get(key);
    if (!job) {
      job = this.run(kind, title, text, options.model || this.ws.config.models.chat).finally(() => this.running.delete(key));
      this.running.set(key, job);
    }
    try {
      const done = await job;
      return { text: done.text, model: done.model, cached: false };
    } catch (error) {
      return { error: (error as Error).message };
    }
  }

  private async run(kind: TranslateKind, title: string, text: string, model: string): Promise<SavedTranslation> {
    const parts: string[] = [];
    const result = await runAgent({
      workdir: this.ws.workdir,
      spec: parseModelSpec(model),
      prompt: translatePrompt(kind, title, text),
      format: 'stream-json',
      onOutput: (output) => {
        if (output.kind === 'text') parts.push(output.text);
      },
      env: this.env,
    });
    if (result.error) throw new Error(result.error);
    const translated = parts.join('').trim();
    if (!translated) throw new Error('模型没有返回译文');
    const saved: SavedTranslation = { title, text: translated, model, at: new Date().toISOString() };
    mkdirSync(path.join(this.ws.workdir, DIR, kind), { recursive: true });
    writeFileSync(this.file(kind, translationKey(title, text)), `${JSON.stringify(saved, null, 2)}\n`);
    return saved;
  }
}
