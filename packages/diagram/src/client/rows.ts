/**
 * 逐节上下对照：每节一组，上面原文、下面译文；段前小标题单占一行，段首的节上方多留空。
 * 合译跨节、后几节没有自己的译文时（徒 15:17-18），这几节并成一组，原文接着排，节号标「17-18」。
 * 静态页不显示（.rows 默认隐藏），编辑器的对照阅读选「逐节」时显示。
 */
import { $, esc, zh } from './dom.js';
import { D } from './model.js';
import { appendWord, poemTranslation, poetryLines, verseLabel } from './text.js';

export function renderRows(): void {
  const rows = $('#rows');
  if (!rows) return;
  const { colons, lineStarts } = poetryLines();
  let group: { through: number; source: HTMLElement } | null = null;
  for (const verse of D.verses) {
    if (group && verse.bcv <= group.through) {
      for (const id of verse.wordIds) {
        if (lineStarts.has(id)) group.source.insertAdjacentHTML('beforeend', '<br><span class="cl later"></span>');
        appendWord(group.source, id);
      }
      continue;
    }
    const breaks = verse.paragraphs ?? [];
    for (const item of breaks) {
      if (item.title) rows.insertAdjacentHTML('beforeend', `<div class="ptitle">${esc(item.title)}</div>`);
    }
    const row = document.createElement('div');
    row.className = `vrow${breaks.some((item) => item.wordId === verse.wordIds[0]) ? ' pstart' : ''}`;
    row.dataset.bcv = String(verse.bcv);
    const source = document.createElement('div');
    source.className = 'vsrc text-line o';
    source.insertAdjacentHTML('beforeend', `<span class="vn" data-bcv="${verse.bcv}">${verseLabel(verse)}</span>`);
    group = verse.through ? { through: verse.through, source } : null;
    verse.wordIds.forEach((id, index) => {
      if (index > 0 && lineStarts.has(id)) source.insertAdjacentHTML('beforeend', '<br><span class="cl later"></span>');
      appendWord(source, id);
    });
    row.append(source);
    if (verse.translation.length > 0) {
      const target = document.createElement('div');
      target.className = 'vzh trans';
      target.innerHTML = poemTranslation(verse.translation, colons.get(verse.bcv) ?? []) ?? zh(verse.translation);
      row.append(target);
    }
    rows.append(row);
  }
}
