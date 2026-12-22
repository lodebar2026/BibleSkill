/**
 * 逐节上下对照：每节一组，上面原文、下面译文；段前小标题单占一行，原文段首的节上方多留空。
 * 合译跨节、后几节没有自己的译文时（徒 15:17-18），这几节并成一组：原文照旧逐节一行、各标各的节号，下面合并的译文标「17-18」。
 * 静态页不显示（.rows 默认隐藏），编辑器的对照阅读选「逐节」时显示。
 */
import { createFlow, linesByWord, writeTranslation } from './cite.js';
import { $, esc, zh } from './dom.js';
import { D } from './model.js';
import { appendWord, poemTranslation, poetryLines, sourceStarts, verseLabel } from './text.js';

export function renderRows(): void {
  const rows = $('#rows');
  if (!rows) return;
  const { colons, lineStarts } = poetryLines();
  const sourceLine = (verse: (typeof D.verses)[number]) => {
    const source = document.createElement('div');
    source.className = 'vsrc text-line o';
    // 新约引诗：节内的引诗行各成一行（cite.ts）
    const flow = createFlow(() => source);
    const citeAt = linesByWord(verse);
    verse.wordIds.forEach((id, index) => {
      const cite = citeAt.get(id);
      if (cite) flow.mark(cite);
      if (index === 0) flow.el.insertAdjacentHTML('beforeend', `<span class="vn" data-bcv="${verse.bcv}">${verse.verse}</span>`);
      if (index > 0 && lineStarts.has(id)) source.insertAdjacentHTML('beforeend', '<br><span class="cl"></span>');
      appendWord(flow.el, id);
    });
    return source;
  };
  // 合译跨节：后几节的原文各占一行、插在这组的译文前面
  let group: { through: number; target: HTMLElement } | null = null;
  for (const verse of D.verses) {
    if (group && verse.bcv <= group.through) {
      group.target.before(sourceLine(verse));
      continue;
    }
    const breaks = verse.paragraphs ?? [];
    for (const item of breaks) {
      if (item.title) rows.insertAdjacentHTML('beforeend', `<div class="ptitle">${esc(item.title)}</div>`);
    }
    const row = document.createElement('div');
    row.className = `vrow${sourceStarts(verse).includes(verse.wordIds[0]) ? ' pstart' : ''}`;
    row.dataset.bcv = String(verse.bcv);
    row.append(sourceLine(verse));
    group = null;
    if (verse.translation.length > 0) {
      const target = document.createElement('div');
      target.className = 'vzh trans';
      // 合并的译文前标「17-18」（不带 data-bcv：点它不当作选整节）
      const label = verse.through ? `<span class="vn">${verseLabel(verse)}</span>` : '';
      const poem = poemTranslation(verse.translation, colons.get(verse.bcv) ?? []);
      if (poem !== null || !verse.lines) {
        target.innerHTML = label + (poem ?? zh(verse.translation));
      } else {
        writeTranslation(createFlow(() => target), verse, label);
      }
      row.append(target);
      if (verse.through) group = { through: verse.through, target };
    }
    rows.append(row);
  }
}
