/** 页首的原文与译文：按段落分成 <p>，段前有小标题时译文里加标题；段首可在节中。 */
import { $, esc, qereMarks, zh } from './dom.js';
import { D, words } from './model.js';

/** 往容器里依次加段落：没有段首数据（旧图、没有分段）时整个是一段。 */
function paragraphs(container: HTMLElement) {
  let current: HTMLElement | null = null;
  return {
    /** 开新段；title 非空时先加标题行。 */
    start(title: string | null) {
      if (title) {
        container.insertAdjacentHTML('beforeend', `<div class="ptitle">${esc(title)}</div>`);
      }
      current = document.createElement('p');
      current.className = 'para';
      container.append(current);
    },
    get el(): HTMLElement {
      if (!current) {
        this.start(null);
      }
      return current!;
    },
  };
}

type ZhText = (typeof D.verses)[number]['translation'];
const plain = (parts: ZhText) => parts.map((part) => part.text).join('');

/** 诗前引出它的叙事（「拉麦对他两个妻子说：」）：节译文去掉诗行部分剩下的开头，单占一行；对不上时不显示。 */
function frame(translation: ZhText, lines: Array<{ zh: ZhText }>): string {
  const whole = plain(translation);
  const poem = lines.map((line) => plain(line.zh)).join('');
  if (whole.length <= poem.length || !whole.endsWith(poem)) {
    return '';
  }
  let left = whole.length - poem.length;
  const head: ZhText = [];
  for (const part of translation) {
    if (left <= 0) break;
    head.push({ ...part, text: part.text.slice(0, left) });
    left -= part.text.length;
  }
  return `${zh(head)}<br><span class="cl later"></span>`;
}

export function renderText(): void {
  const text = $('#text');
  const trans = $('#trans');
  const source = paragraphs(text);
  const target = paragraphs(trans);
  // 诗：原文每个诗行另起一行（节内后几行缩进），译文按诗行的中文分行
  const colons = new Map<number, NonNullable<typeof D.poetry>['colons']>();
  for (const colon of D.poetry?.colons ?? []) {
    colons.set(colon.bcv, [...(colons.get(colon.bcv) ?? []), colon]);
  }
  const lineStarts = new Set([...colons.values()].flatMap((items) => items.map((colon) => colon.wordIds[0])));
  for (const verse of D.verses) {
    const breaks = verse.paragraphs ?? [];
    const breakAt = new Map(breaks.map((item) => [item.wordId, item]));
    verse.wordIds.forEach((id, index) => {
      if (breakAt.has(id)) {
        source.start(null);
      }
      if (lineStarts.has(id) && source.el.childNodes.length > 0) {
        source.el.insertAdjacentHTML('beforeend', `<br><span class="cl${index > 0 ? ' later' : ''}"></span>`);
      }
      if (index === 0) {
        source.el.insertAdjacentHTML('beforeend', `<span class="vn">${verse.verse}</span>`);
      }
      const word = words[id];
      const span = document.createElement('span');
      span.className = `tok${word.variant ? ' var' : ''}${word.qere ? ' qr' : ''}`;
      span.dataset.id = id;
      span.textContent = word.text;
      source.el.append(span);
      if (word.qere || word.ketiv) {
        source.el.insertAdjacentHTML('beforeend', qereMarks(word));
      }
      source.el.append(document.createTextNode(word.after));
    });
    if (verse.translation.length === 0) {
      continue;
    }
    const lines = colons.get(verse.bcv) ?? [];
    if (lines.length > 1 && lines.every((colon) => colon.zh.length > 0)) {
      const title = breaks.find((item) => item.at === 0);
      if (title) {
        target.start(title.title);
      } else if (target.el.childNodes.length > 0) {
        target.el.insertAdjacentHTML('beforeend', '<br>');
      }
      const body = lines.map((colon, i) => `${i > 0 ? '<br><span class="cl later"></span>' : ''}${zh(colon.zh)}`).join('');
      target.el.insertAdjacentHTML('beforeend', `<span class="vn">${verse.verse}</span>${frame(verse.translation, lines)}${body}`);
      continue;
    }
    // 译文按段首切开：节首的段首在节号之前，节中的段首另起一段、不再标节号
    const cuts = [...new Set([0, ...breaks.map((item) => item.at), verse.translation.length])].sort((a, b) => a - b);
    for (let i = 0; i + 1 < cuts.length; i += 1) {
      const paragraph = breaks.find((item) => item.at === cuts[i]);
      if (paragraph) {
        target.start(paragraph.title);
      }
      const number = i === 0 ? `<span class="vn">${verse.verse}</span>` : '';
      target.el.insertAdjacentHTML('beforeend', `${number}${zh(verse.translation.slice(cuts[i], cuts[i + 1]))}`);
    }
  }
  if (!trans.textContent) {
    trans.remove();
  } else if (D.literalness) {
    trans.insertAdjacentHTML('beforeend', `<p class="para hint">（${esc(D.literalness)}）</p>`);
  }
}
