/**
 * 页首的原文与译文：按段落分成 <p>，段前有小标题时译文里加标题；段首可在节中。
 * 两边各分各的段：原文按自己的段首（sourceStarts：旧约抄本的开放段 פ，新约分段数据）；封闭段 ס 在行内空开，译文按译文行的段首。
 * 另画一份逐节上下对照（rows.ts），默认不显示，编辑器的对照阅读可切过去。
 */
import { createFlow, linesByWord } from './cite.js';
import { $, esc, qereMarks, zh } from './dom.js';
import { D, STEM_TAG, VOICE_MARK, words } from './model.js';
import { renderRows } from './rows.js';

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

export type ZhText = (typeof D.verses)[number]['translation'];
type Verse = (typeof D.verses)[number];

/** 节号：合译跨节、后几节没有自己的译文时标成一组（17-18；跨章 7:60-8:1 写作 60-8:1）。 */
export function verseLabel(verse: Verse): string {
  if (!verse.through) return String(verse.verse);
  const chapter = (bcv: number) => Math.floor(bcv / 1000) % 1000;
  const prefix = chapter(verse.through) === chapter(verse.bcv) ? '' : `${chapter(verse.through)}:`;
  return `${verse.verse}-${prefix}${verse.through % 1000}`;
}
/** 原文的段首词；新约没有分段数据时退回译文行的段首。 */
export const sourceStarts = (verse: Verse): string[] => verse.sourceStarts ?? (verse.paragraphs ?? []).map((item) => item.wordId);

type Colons = Map<number, NonNullable<typeof D.poetry>['colons']>;
const plain = (parts: ZhText) => parts.map((part) => part.text).join('');

/** 对照阅读的原文与结构图同一套语法着色（diagram.css）：格、时态（旧约动词形式）、语气写成 data 属性。 */
function grammarMarks(span: HTMLElement, word: (typeof words)[string]): void {
  if (word.gcase) span.dataset.case = word.gcase;
  if (word.tense) span.dataset.tense = word.tense;
  if (word.mood) span.dataset.mood = word.mood;
}

/**
 * 语态、词干的角标：放在词后面的空元素（.vcm）上，字由样式用 ::after 画（不进 textContent，复制、引用原文时不带角标）。
 * 不放进词里：分词的描边、动词的语气底色只包住词本身，角标不压在框线上。
 */
function voiceMark(word: (typeof words)[string]): HTMLElement | null {
  if (!word.voice && !word.stem) return null;
  const mark = document.createElement('span');
  mark.className = `vcm${word.stem?.passive ? ' pass-stem' : ''}`;
  if (word.voice) {
    mark.dataset.voice = word.voice;
    mark.dataset.vc = VOICE_MARK[word.voice];
  } else if (word.stem) {
    mark.dataset.stem = word.stem.family;
    mark.dataset.vc = STEM_TAG[word.stem.name] ?? word.stem.name.slice(0, 3);
  }
  return mark;
}

/** 一个原文词（带 data-id，读型、写型标记、语法着色）和它后面的标点、空格。 */
export function appendWord(el: HTMLElement, id: string): void {
  const word = words[id];
  const span = document.createElement('span');
  // 同一个词的几个词素之间没有空格：接着前一个词素的标 js，后面还有词素的标 je，相接处不留内边距
  const prev = el.lastChild;
  const before = prev?.previousSibling;
  const joined = prev instanceof Text && prev.data === '' && before instanceof HTMLElement && (before.classList.contains('tok') || before.classList.contains('vcm'));
  span.className = `tok${word.qere ? ' qr' : ''}${joined ? ' js' : ''}${word.after === '' ? ' je' : ''}`;
  span.dataset.id = id;
  grammarMarks(span, word);
  span.textContent = word.text;
  el.append(span);
  const mark = voiceMark(word);
  if (mark) el.append(mark);
  if (word.qere || word.ketiv) {
    el.insertAdjacentHTML('beforeend', qereMarks(word));
  }
  // 旧约的段落标记 פ / ס：小字，ס 后面空开一段（样式）
  const section = /^(.*?)([פס])(\s*)$/u.exec(word.after);
  if (section) {
    const letter = document.createElement('span');
    letter.className = `pesamekh${section[2] === 'ס' ? ' closed' : ''}`;
    letter.title = section[2] === 'ס' ? '封闭段（סתומה）：行内空开' : '开放段（פתוחה）：另起一行';
    letter.textContent = section[2];
    el.append(section[1], letter, section[3]);
    return;
  }
  el.append(document.createTextNode(word.after));
}

/** 各节的诗行（按节），及每个诗行首词的 id。 */
export function poetryLines(): { colons: Colons; lineStarts: Set<string> } {
  const colons: Colons = new Map();
  for (const colon of D.poetry?.colons ?? []) {
    colons.set(colon.bcv, [...(colons.get(colon.bcv) ?? []), colon]);
  }
  return { colons, lineStarts: new Set([...colons.values()].flatMap((items) => items.map((colon) => colon.wordIds[0]))) };
}

/** 诗的译文按诗行分行（每行都有中文时），前面是引出诗的叙事；不是诗时返回 null。 */
export function poemTranslation(translation: ZhText, lines: Array<{ zh: ZhText }>): string | null {
  if (lines.length <= 1 || !lines.every((colon) => colon.zh.length > 0)) {
    return null;
  }
  return frame(translation, lines) + lines.map((colon, i) => `${i > 0 ? '<br><span class="cl"></span>' : ''}${zh(colon.zh)}`).join('');
}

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
  return `${zh(head)}<br><span class="cl"></span>`;
}

export function renderText(): void {
  const text = $('#text');
  const trans = $('#trans');
  const source = paragraphs(text);
  const target = paragraphs(trans);
  // 新约引诗（cite.ts）：写进当前段，开了引诗行就写进那一行
  const sourceFlow = createFlow(() => source.el);
  const targetFlow = createFlow(() => target.el);
  // 诗：原文每个诗行另起一行，译文按诗行的中文分行，都顶格不缩进
  const { colons, lineStarts } = poetryLines();
  for (const verse of D.verses) {
    const breaks = verse.paragraphs ?? [];
    const starts = new Set(sourceStarts(verse));
    const citeAt = linesByWord(verse);
    verse.wordIds.forEach((id, index) => {
      if (starts.has(id)) {
        source.start(null);
      }
      const cite = citeAt.get(id);
      if (cite) {
        sourceFlow.mark(cite);
      }
      if (lineStarts.has(id) && source.el.childNodes.length > 0) {
        source.el.insertAdjacentHTML('beforeend', '<br><span class="cl"></span>');
      }
      if (index === 0) {
        sourceFlow.el.insertAdjacentHTML('beforeend', `<span class="vn" data-bcv="${verse.bcv}">${verse.verse}</span>`);
      }
      appendWord(sourceFlow.el, id);
    });
    sourceFlow.endVerse();
    if (verse.translation.length === 0) {
      continue;
    }
    const poem = poemTranslation(verse.translation, colons.get(verse.bcv) ?? []);
    if (poem !== null) {
      const title = breaks.find((item) => item.at === 0);
      if (title) {
        target.start(title.title);
      }
      // 章首、所选范围的开头不是段首时（何 7:1 接 6:11 后半起的段），这一段也是以诗行开头
      if (target.el.childNodes.length === 0) {
        target.el.classList.add('lines');
      } else {
        target.el.insertAdjacentHTML('beforeend', '<br>');
      }
      target.el.insertAdjacentHTML('beforeend', `<span class="vn" data-bcv="${verse.bcv}">${verseLabel(verse)}</span>${poem}`);
      continue;
    }
    // 译文按段首、引诗切点切开：节首的段首在节号之前，节中的段首另起一段、不再标节号
    const cites = (verse.lines ?? []).filter((line) => line.at !== null);
    const cuts = [...new Set([0, ...breaks.map((item) => item.at), ...cites.map((line) => line.at!), verse.translation.length])].sort((a, b) => a - b);
    for (let i = 0; i + 1 < cuts.length; i += 1) {
      const paragraph = breaks.find((item) => item.at === cuts[i]);
      if (paragraph) {
        target.start(paragraph.title);
      }
      cites.filter((line) => line.at === cuts[i]).forEach((line) => targetFlow.mark(line));
      const number = i === 0 ? `<span class="vn" data-bcv="${verse.bcv}">${verseLabel(verse)}</span>` : '';
      targetFlow.el.insertAdjacentHTML('beforeend', `${number}${zh(verse.translation.slice(cuts[i], cuts[i + 1]))}`);
    }
    targetFlow.endVerse();
  }
  renderRows();
  if (!trans.textContent) {
    trans.remove();
  } else if (D.literalness) {
    trans.insertAdjacentHTML('beforeend', `<p class="para hint">（${esc(D.literalness)}）</p>`);
  }
}
