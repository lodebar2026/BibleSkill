/** 示例图的静态写法：每句（诗歌是每个诗行）一行原文与译文。没有脚本时就看这个；有脚本时换成结构图，这里的锚点用来找图上的位置。 */
import type { DiagramData, DiagramText } from '@bs/core';
import { esc } from './html.js';

/** id 是页面上的锚点；kind 与 target 是图上对应的子句或诗行。 */
export type ExampleAnchor = { id: string; kind: 'clause' | 'colon'; target: string };

const clauseNo = (id: string) => `${Number(/^\d+/.exec(id)![0]) % 1000}${id.replace(/^\d+/, '')}`;
const colonNo = (id: string) => id.replace(/^(\d+)\.(\d+)$/, (_, bcv: string, index: string) => `${Number(bcv) % 1000}.${index}`);
const chinese = (parts: DiagramText) => parts.map((part) => (part.aside ? '' : `${part.text}${part.brief ? `（${part.brief}）` : ''}`)).join('');

/** 编号（14d、3.2）→ 锚点（c14d、l3-2）。 */
export function exampleAnchors(data: DiagramData): Map<string, ExampleAnchor> {
  return new Map([
    ...data.clauses.map(({ id }): [string, ExampleAnchor] => [clauseNo(id), { id: `c${clauseNo(id)}`, kind: 'clause', target: id }]),
    ...(data.poetry?.colons ?? []).map(({ id }): [string, ExampleAnchor] => [colonNo(id), { id: `l${colonNo(id).replace('.', '-')}`, kind: 'colon', target: id }]),
  ]);
}

export function staticExample(label: string, href: string, data: DiagramData, anchors: Map<string, ExampleAnchor>): string {
  const source = (ids: string[]) => ids.map((id) => `${data.words[id].text}${data.words[id].after}`).join('').trim();
  const mark = (no: string) => {
    const { id, kind, target } = anchors.get(no)!;
    return `<span id="${id}" data-${kind}="${esc(target)}">${esc(no)}</span>`;
  };
  const row = (marks: string, words: string[], zh: string) => `<li><span class="gd-no">${marks}</span><span class="o" lang="${data.isOT ? 'hbo' : 'grc'}" dir="${data.isOT ? 'rtl' : 'ltr'}">${esc(source(words))}</span><span>${esc(zh)}</span></li>`;
  const colons = data.poetry?.colons ?? [];
  const inPoem = new Set(colons.flatMap((colon) => colon.wordIds));
  const wordsOf = (clause: DiagramData['clauses'][number]) => clause.chips.flatMap((chip) => chip.wordIds).sort();
  const lines = [
    ...data.clauses.filter((clause) => !inPoem.has(clause.fromWordId)).map((clause) => ({ start: clause.fromWordId, html: row(mark(clauseNo(clause.id)), wordsOf(clause), chinese(clause.gist)) })),
    ...colons.map((colon) => {
      const heads = data.clauses.filter((clause) => colon.wordIds.includes(clause.fromWordId)).map((clause) => mark(clauseNo(clause.id)));
      return { start: colon.wordIds[0], html: row([mark(colonNo(colon.id)), ...heads].join(' '), colon.wordIds, chinese(colon.zh)) };
    }),
  ].sort((a, b) => a.start.localeCompare(b.start));
  return `<div class="gd-item" data-label="${esc(label)}">
<p class="gd-cap">示例：${esc(label)}　<a href="${esc(href)}">在整章里看</a></p>
<ol class="gd-static">
${lines.map((line) => line.html).join('\n')}
</ol>
</div>`;
}
