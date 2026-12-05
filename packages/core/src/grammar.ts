/**
 * 语法书反查（config.json 的 grammar，扩展提供）：给模型的调用说明，与从一篇语法书正文里摘出讨论本节的小节。
 * 不依赖 Node，编辑器前端也用（@bs/core/grammar）。
 */
import type { GrammarTool } from './config.js';

/** 分析 briefing（analyze）与对话提示词（chat）里说明怎么调用反查工具。 */
export function grammarToolHint(grammar: GrammarTool, purpose: 'analyze' | 'chat'): string {
  const list = `调用 ${grammar.server} 服务器的 ${grammar.tool}，参数 ${JSON.stringify({ ...grammar.args, range: '<书名 章:节>' })}，`
    + '返回语法书里讨论这一节的位置（type 是讨论主题，resourceTitle 书名，articleTitle 章节，count 讨论密度，owned 表示本机有这部书、能取正文）';
  const article = grammar.article
    ? `；要看原文论述时调用 ${grammar.article.tool}，参数 ${JSON.stringify({ ...grammar.article.args, resource: '<resourceId>', ref: '<articleName>' })}（只对 owned 的条目）。`
      + '一篇常很长（如一整个 §），只看、只引其中提到本节「章:节」的那一小节（语法书的小节字母，如 § 113 r），引用时注明书名、§ 与小节'
    : '';
  if (purpose === 'chat') {
    return `用户问某节的语法点、某个语法现象在语法书里怎么讲时：${list}${article}。先按主题列出有哪些语法书、哪些章节讨论这节，再说明与本节有关的要点。`;
  }
  return `遇到句法拿不准、结构少见的节，可以查语法书怎么讲：${list}${article}。按需调用，不必逐节查。`;
}

export type GrammarSection = { label: string | null; text: string; hit: boolean };
export type GrammarExcerpt = { sections: GrammarSection[]; matched: boolean };
/** 按块切的小节：blocks 是这一节的正文块在原数组里的下标（小节字母那一块不算）。 */
export type BlockSection = { label: string | null; blocks: number[]; hit: boolean };

/** 语法书正文里单独成段的小节字母（GKC 的 a…gg、BHRG 的 a–d）。 */
const SECTION_MARK = /^[a-z]{1,2}$/;

/** 正文里指向本节的引用：「章:节」或「章.节」，前后不连着别的数字（Gn 31:15、Gen. 31:15、31:15f）。 */
export function verseRefPattern(bcv: number): RegExp {
  const chapter = Math.floor(bcv / 1000) % 1000;
  const verse = bcv % 1000;
  return new RegExp(`(?<![\\d:.])${chapter}\\s?[:.]\\s?${verse}(?!\\d)`, 'g');
}

/**
 * 把一篇语法书正文的各块（纯文本的段落，或 HTML 的段落元素的文字）切成小节。有小节字母时按字母切（字母那一块本身不算正文），
 * 没有时每块算一节；hit 标出提到本节「章:节」的小节。同一「章:节」也可能是别卷的经文，界面上会多显示几节，不影响找到本节。
 */
export function grammarSections(blocks: string[], bcv: number): BlockSection[] {
  const texts = blocks.map((item) => item.trim());
  const marked = texts.some((item) => SECTION_MARK.test(item));
  const sections: BlockSection[] = [];
  texts.forEach((text, index) => {
    if (!text) return;
    if (marked && SECTION_MARK.test(text)) {
      sections.push({ label: text, blocks: [], hit: false });
    } else if (marked && sections.length > 0) {
      sections.at(-1)!.blocks.push(index);
    } else {
      sections.push({ label: null, blocks: [index], hit: false });
    }
  });
  const pattern = verseRefPattern(bcv);
  return sections.filter((section) => section.blocks.length > 0).map((section) => {
    pattern.lastIndex = 0;
    return { ...section, hit: pattern.test(section.blocks.map((index) => texts[index]).join('\n')) };
  });
}

/** 纯文本正文（空行分段）切成小节；一处都没提到本节（如引用写成区间 31:14–16）时 matched 为 false，界面显示整篇。 */
export function grammarExcerpt(text: string, bcv: number): GrammarExcerpt {
  const paragraphs = text.split(/\n\s*\n/).map((item) => item.trim()).filter(Boolean);
  const sections = grammarSections(paragraphs, bcv).map((section) => ({
    label: section.label,
    text: section.blocks.map((index) => paragraphs[index]).join('\n\n'),
    hit: section.hit,
  }));
  return { sections, matched: sections.some((section) => section.hit) };
}
