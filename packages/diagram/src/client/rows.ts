/**
 * 逐节上下对照：每节一组，上面原文、下面译文；段前小标题单占一行，段首的节上方多留空。
 * 静态页不显示（.rows 默认隐藏），编辑器的对照阅读选「逐节」时显示。
 */
import { $, esc, zh } from './dom.js';
import { D } from './model.js';
import { appendWord, poemTranslation, poetryLines } from './text.js';

export function renderRows(): void {
  const rows = $('#rows');
  if (!rows) return;
  const { colons, lineStarts } = poetryLines();
  for (const verse of D.verses) {
    const breaks = verse.paragraphs ?? [];
    for (const item of breaks) {
      if (item.title) rows.insertAdjacentHTML('beforeend', `<div class="ptitle">${esc(item.title)}</div>`);
    }
    const row = document.createElement('div');
    row.className = `vrow${breaks.some((item) => item.wordId === verse.wordIds[0]) ? ' pstart' : ''}`;
    row.dataset.bcv = String(verse.bcv);
    const source = document.createElement('div');
    source.className = 'vsrc text-line o';
    source.insertAdjacentHTML('beforeend', `<span class="vn" data-bcv="${verse.bcv}">${verse.verse}</span>`);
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
