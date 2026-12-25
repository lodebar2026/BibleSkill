/**
 * 章页里静态写好的经文：逐节上下对照，没有脚本、数据还没载入时也能读，搜索引擎也能收录。
 * 排法与结构图前端的 rows.ts 一致（类名相同，共用 diagram.css），只是不带词卡、译注这些要脚本的东西。
 */
import type { DiagramData, DiagramText, DiagramVerse } from '@bs/core';
import { esc } from './html.js';

type Line = NonNullable<DiagramVerse['lines']>[number];
const BREAK = '<br><span class="cl"></span>';

/** 依次写文字；引诗的行另包一层，开新行或收住时关掉前一层（同前端 cite.ts 的 createFlow）。 */
function flow() {
  let html = '';
  let open: 'lines' | 'short' | 'resume' | null = null;
  const close = () => {
    if (open) html += '</span>';
    open = null;
  };
  return {
    add: (text: string) => {
      html += text;
    },
    mark(line: Line) {
      const after = open === 'lines';
      close();
      if (line.kind === 'short') html += '<span class="cite-short">';
      else if (line.kind === 'line') html += `<span class="cite-line cite-q${line.level ?? 1}">`;
      else if (after) html += '<span class="cite-resume">';
      else return;
      open = line.kind === 'short' ? 'short' : line.kind === 'line' ? 'lines' : 'resume';
    },
    end: () => {
      close();
      return html;
    },
  };
}

const zh = (parts: DiagramText): string => parts.map((part) => (part.added ? `<span class="added">${esc(part.text)}</span>`
  : part.aside ? `<span class="aside">${esc(part.text)}</span>` : esc(part.text))).join('');
const plain = (parts: DiagramText): string => parts.map((part) => part.text).join('');

function sourceHtml(data: DiagramData, verse: DiagramVerse, lineStarts: Set<string>): string {
  const cites = new Map((verse.lines ?? []).map((line) => [line.wordId, line]));
  const out = flow();
  verse.wordIds.forEach((id, index) => {
    const word = data.words[id];
    const cite = cites.get(id);
    if (cite) out.mark(cite);
    if (index === 0) out.add(`<span class="vn" data-bcv="${verse.bcv}">${verse.verse}</span>`);
    else if (lineStarts.has(id)) out.add(BREAK);
    out.add(esc(word.text));
    if (word.ketiv) out.add(`<span class="kt o">${esc(word.ketiv)}<span class="qb">写</span></span>`);
    const section = /^(.*?)([פס])(\s*)$/u.exec(word.after);
    out.add(section ? `${esc(section[1])}<span class="pesamekh${section[2] === 'ס' ? ' closed' : ''}">${section[2]}</span>${section[3]}` : esc(word.after));
  });
  return `<div class="vsrc text-line o" lang="${data.isOT ? 'hbo' : 'grc'}">${out.end()}</div>`;
}

/** 诗按诗行分行，前面引出它的叙事单占一行；不是诗时返回 null（同前端 text.ts 的 poemTranslation）。 */
function poemHtml(verse: DiagramVerse, lines: Array<{ zh: DiagramText }>): string | null {
  if (lines.length <= 1 || !lines.every((line) => line.zh.length > 0)) return null;
  const whole = plain(verse.translation);
  const poem = lines.map((line) => plain(line.zh)).join('');
  let left = whole.length > poem.length && whole.endsWith(poem) ? whole.length - poem.length : 0;
  let head = '';
  for (const part of verse.translation) {
    if (left <= 0) break;
    head += zh([{ ...part, text: part.text.slice(0, left) }]);
    left -= part.text.length;
  }
  return `${head ? `${head}${BREAK}` : ''}${lines.map((line) => zh(line.zh)).join(BREAK)}`;
}

function translationHtml(verse: DiagramVerse): string {
  const lines = (verse.lines ?? []).filter((line) => line.at !== null);
  const cuts = [...new Set([0, ...lines.map((line) => line.at!), verse.translation.length])].sort((a, b) => a - b);
  const out = flow();
  cuts.slice(0, -1).forEach((cut, i) => {
    lines.filter((line) => line.at === cut).forEach((line) => out.mark(line));
    out.add(zh(verse.translation.slice(cut, cuts[i + 1])));
  });
  return out.end();
}

const throughLabel = (verse: DiagramVerse): string => (verse.through ? `<span class="vn">${verse.verse}-${verse.through % 1000}</span>` : '');

export function readingRows(data: DiagramData): string {
  const colons = Map.groupBy(data.poetry?.colons ?? [], (colon) => colon.bcv);
  const lineStarts = new Set([...colons.values()].flatMap((items) => items.map((colon) => colon.wordIds[0])));
  const rows: string[] = [];
  let group: { through: number; html: string[]; tail: string } | null = null;
  const flush = () => {
    if (group) rows.push(`${group.html.join('')}${group.tail}</div>`);
    group = null;
  };
  for (const verse of data.verses) {
    const source = sourceHtml(data, verse, lineStarts);
    if (group && verse.bcv <= (group as { through: number }).through) {
      // 合译跨节：后几节的原文也在这一组里，排在合并的译文前面
      (group as { html: string[] }).html.push(`<span id="v${verse.verse}"></span>${source}`);
      continue;
    }
    flush();
    for (const item of verse.paragraphs) if (item.title) rows.push(`<div class="ptitle">${esc(item.title)}</div>`);
    const starts = verse.sourceStarts ?? verse.paragraphs.map((item) => item.wordId);
    const target = verse.translation.length === 0 ? ''
      : `<div class="vzh trans">${throughLabel(verse)}${poemHtml(verse, colons.get(verse.bcv) ?? []) ?? translationHtml(verse)}</div>`;
    group = {
      through: verse.through ?? 0, tail: target,
      html: [`<div class="vrow${starts.includes(verse.wordIds[0]) ? ' pstart' : ''}" id="v${verse.verse}" data-bcv="${verse.bcv}">${source}`],
    };
  }
  flush();
  return rows.join('\n');
}
