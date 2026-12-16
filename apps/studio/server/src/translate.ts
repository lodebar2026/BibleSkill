/**
 * 「语法」「词典」页的「翻译」：把页面上显示的英文语法书论述、词典词条交给对话模型（config.json 的 models.chat）译成简体中文。
 * 经 ACP 每次开一个只要文字的模型会话（不带工具与 MCP，acp-agents.ts 的 text 用途），译完关掉。
 *
 * 提示词按内容分开（prompts/translate-*.md）：语法书论述、词典的释义 / 全文、词典的简义；共用的格式规则在 translate-common.md。
 * 这些固定的要求作系统提示（claude 整个换掉 Claude Code 的系统提示，agy 只能追加），同一类每次都一样，能命中提示词缓存；
 * 用户消息里只放出处、上下文（词头、正在读的经文）与原文。
 *
 * 译文存在工作目录 .studio/translations/<类别>/<hash>.json（hash 取标题与原文，与模型、提示词无关），
 * 下次同一段直接用；「重译」（refresh）重新调模型并覆盖。
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseModelSpec, type AcpHost } from '@bs/core';
import type { Workspace } from './workspace.js';

export const TRANSLATE_KINDS = ['grammar', 'lexicon', 'background'] as const;
export type TranslateKind = typeof TRANSLATE_KINDS[number];
/** 词典的档位：简义（一串英文词）、释义、全文。 */
export type LexiconLevel = 'gloss' | 'definition' | 'full';

/** title：出处（书名或词典名 · 词）；context：上下文一行（词头、正在读的经文）。 */
export type TranslateRequest = { kind: TranslateKind; title: string; text: string; model?: string; level?: LexiconLevel; context?: string };

const MAX_CHARS = 20_000;
const MAX_CONTEXT = 500;
const DIR = '.studio/translations';

export type SavedTranslation = { title: string; text: string; model: string; at: string };
export type TranslateResult = { text: string; model: string; cached: boolean } | { error: string };

const prompt = (name: string) => readFileSync(fileURLToPath(new URL(`./prompts/${name}`, import.meta.url)), 'utf8').trim();

type Variant = 'grammar' | 'lexicon' | 'gloss' | 'background';
const variantOf = (request: Pick<TranslateRequest, 'kind' | 'level'>): Variant => (request.kind === 'grammar' || request.kind === 'background' ? request.kind : request.level === 'gloss' ? 'gloss' : 'lexicon');

/** 系统提示：共用的格式规则 + 这一类内容的要求。 */
export function translateSystemPrompt(request: Pick<TranslateRequest, 'kind' | 'level'>): string {
  return `${prompt(`translate-${variantOf(request)}.md`)}\n\n${prompt('translate-common.md')}\n`;
}

/** 用户消息：出处、上下文、原文。 */
export function translateMessage(request: Pick<TranslateRequest, 'kind' | 'level' | 'title' | 'context' | 'text'>): string {
  const head = [
    request.title ? `出处：${request.title}` : '',
    request.context ? request.context.trim().slice(0, MAX_CONTEXT) : '',
  ].filter(Boolean);
  const label = variantOf(request) === 'gloss' ? '简义'
    : request.kind === 'lexicon' && request.level !== 'full' && request.text.trimEnd().endsWith('…') ? '原文（词条开头的摘录，截在末尾「…」处；照译，只输出译文）'
    : '原文';
  return `${head.length ? `${head.join('\n')}\n\n` : ''}${label}：\n\n${request.text}`;
}

export const translationKey = (title: string, text: string) => createHash('sha256').update(`${title}\n${text}`).digest('hex').slice(0, 32);

export class Translator {
  /** 正在译的（同一段同时点几次只调一次模型）。 */
  private readonly running = new Map<string, Promise<SavedTranslation>>();

  constructor(private readonly ws: Workspace, private readonly agents: AcpHost) {}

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

  async translate(request: TranslateRequest, options: { refresh?: boolean } = {}): Promise<TranslateResult> {
    const { kind, title, text } = request;
    if (!text.trim()) return { error: '没有要翻译的内容' };
    if (text.length > MAX_CHARS) return { error: `内容太长（${text.length} 字符），请缩小范围再翻译` };
    if (!options.refresh) {
      const saved = this.saved(kind, title, text);
      if (saved) return { text: saved.text, model: saved.model, cached: true };
    }
    const key = `${kind}/${translationKey(title, text)}`;
    let job = this.running.get(key);
    if (!job) {
      job = this.run({ ...request, model: request.model || this.ws.config.models.chat }).finally(() => this.running.delete(key));
      this.running.set(key, job);
    }
    try {
      const done = await job;
      return { text: done.text, model: done.model, cached: false };
    } catch (error) {
      return { error: (error as Error).message };
    }
  }

  private async run(request: TranslateRequest & { model: string }): Promise<SavedTranslation> {
    const spec = parseModelSpec(request.model);
    const { sessionId } = await this.agents.open({ spec, purpose: 'text', systemPrompt: translateSystemPrompt(request) });
    const parts: string[] = [];
    try {
      await this.agents.prompt({
        sessionId,
        text: translateMessage(request),
        onOutput: (output) => {
          if (output.kind === 'text') parts.push(output.text);
        },
      });
    } finally {
      void this.agents.close(sessionId);
    }
    const translated = parts.join('').trim();
    if (!translated) throw new Error('模型没有返回译文');
    const saved: SavedTranslation = { title: request.title, text: translated, model: request.model, at: new Date().toISOString() };
    mkdirSync(path.join(this.ws.workdir, DIR, request.kind), { recursive: true });
    writeFileSync(this.file(request.kind, translationKey(request.title, request.text)), `${JSON.stringify(saved, null, 2)}\n`);
    return saved;
  }
}
