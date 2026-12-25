/** 悬停高亮同一个词（原文行与结构图里）及译它的中文（词级对照），悬停或点击弹出词卡。 */
import { $, $$, esc, orig, scope, signal } from './dom.js';
import { D, type LexiconEntries, view, words } from './model.js';

const mark = (id: string, cls: string) => $$(`[data-id="${id}"]`).forEach((el) => el.classList.add(cls));
const clear = (cls: string) => $$(`.${cls}`).forEach((el) => el.classList.remove(cls));
/**
 * 加亮这些原文词与译它们的中文（data-w）；由它们的语法带出的字（data-g，复数「们」等）用浅一档的 hlg，字上标出来源（data-gk）。
 * grammar 给出时，这些词只是带出了悬停的那个语法字（不是它的词义）：原文词也用 hlg，并标出来源。
 */
const markWords = (ids: string[], grammar?: { ids: Set<string>; kind: string }) => ids.forEach((id) => {
  const only = grammar?.ids.has(id);
  const derived = $$(`[data-g~="${id}"]`);
  // 原文词上方标出语法的来源：悬停的是语法字时只标它的，悬停原文词时标这个词在译文里带出的全部
  const kind = only ? grammar!.kind : [...new Set(derived.flatMap((el) => (el.dataset.gk ?? '').split('、')).filter(Boolean))].join('、');
  $$(`[data-id="${id}"]`).forEach((el) => {
    el.classList.add(only ? 'hlg' : 'hl');
    if (kind) el.dataset.gk = kind;
  });
  $$(`[data-w~="${id}"]`).forEach((el) => el.classList.add('hl'));
  derived.forEach((el) => el.classList.add('hlg'));
});
const clearWords = () => {
  $$('[data-id][data-gk]').forEach((el) => delete el.dataset.gk);
  clear('hl');
  clear('hlg');
};
let popId: string | null = null;
let popAnchor: HTMLElement | null = null;
let popTimer = 0;

/** 拆图时：停掉计时器、忘掉词卡锚点。 */
export function resetPop(): void {
  clearTimeout(popTimer);
  popId = null;
  popAnchor = null;
}

export function hidePop(): void {
  clearTimeout(popTimer);
  $('#pop').classList.remove('show');
  clear('sel');
  popId = null;
  popAnchor = null;
}

// 移出词后稍等再收，好让指针移进词卡里展开词典
function hidePopSoon(): void {
  clearTimeout(popTimer);
  popTimer = window.setTimeout(hidePop, 250);
}

const CC = 'https://creativecommons.org/licenses';
/** 各部词典一栏；公开网站写明许可。 */
function lexiconHtml(entries: LexiconEntries, open = false): string {
  return entries.map((entry) => {
    const ubs = entry.source === 'UBS-zh';
    const license = !view.public ? '' : ubs
      ? ` <a class="hint" href="${CC}/by-sa/4.0/deed.zh-hans" target="_blank" rel="noopener license">© United Bible Societies · CC BY-SA 4.0</a>`
      : ` <a class="hint" href="${CC}/by/4.0/deed.zh-hans" target="_blank" rel="noopener license">STEPBible · CC BY 4.0</a>`;
    return `<details${open ? ' open' : ''}><summary>${ubs ? 'UBS 中文词典' : `STEPBible 简明词典（${esc(entry.source)}）`}</summary><div class="def">${orig(entry.definition)}</div>${license}</details>`;
  }).join('');
}

/** 词卡里的「词典」：展开时才取释义，取到后换成各部词典。 */
function bindLazyLexicon(pop: HTMLElement, strong: string): void {
  const details = pop.querySelector<HTMLDetailsElement>('details.lazy');
  details?.addEventListener('toggle', () => {
    const body = details.querySelector<HTMLElement>('.def');
    if (!details.open || !body || details.dataset.loading) return;
    details.dataset.loading = '1';
    body.textContent = '载入中……';
    view.loadLexicon!(strong).then((entries) => {
      if (entries.length > 0) details.outerHTML = lexiconHtml(entries, true);
      else body.textContent = '没有这个词的释义。';
      placePop();
    }, () => {
      body.textContent = '词典没有载入，收起后再点开可重试。';
      delete details.dataset.loading;
    });
  });
}

function card(id: string): string {
  const word = words[id];
  const lexicon = D.lexicon[word.strong] ?? [];
  return `<button class="x" type="button" aria-label="关闭">×</button>
      <div><span class="lemma o">${esc(word.lemma)}</span> <span class="hint">${word.translit ? `${esc(word.translit)} · ` : ''}${esc(word.strong)} · ${Math.floor(word.bcv / 1000) % 1000}:${word.bcv % 1000}</span></div>
      ${word.variant ? '<div class="hint">异文：例句照这种读法，本站所用的正文没有这个词，或作别的词</div>' : ''}
      ${word.qere ? `<div class="hint">读型（Qere）：按马所拉的读法读${word.ketiv ? `；写型 <span class="o">${esc(word.ketiv)}</span>` : ''}</div>`
        : word.ketiv ? `<div class="hint">此词后有写型 <span class="o">${esc(word.ketiv)}</span>，写而不读</div>` : ''}
      <dl>
        <dt>本处</dt><dd><span class="o">${esc(word.text)}</span></dd>
        ${word.rendering ? `<dt>译作</dt><dd>${word.rendering === '∅' ? '不译 <span class="hint">（∅：这个词有意不译出）</span>' : esc(word.rendering)}</dd>` : ''}
        ${word.renderingNote ? `<dt>译注</dt><dd>${orig(word.renderingNote)}</dd>` : ''}
        <dt>词法</dt><dd>${esc(word.morph)} <span class="hint">${esc((word.morphExp ?? '').replace(/\b[A-Za-z]+=/g, ''))}</span></dd>
        ${word.morphOriginal ? `<dt>原标注</dt><dd>${esc(word.morphOriginal)} <span class="hint">${view.public ? '本站改正' : '已在工作目录覆盖'}${word.morphNote ? `：${esc(word.morphNote)}` : ''}</span></dd>` : ''}
        <dt>词义</dt><dd>${esc(word.glossZh ?? '—')} · ${esc(word.glossEn)}${word.sense ? ` <span class="hint">义项 ${esc(word.sense)}</span>` : ''}</dd>
      </dl>
      ${lexicon.length === 0 && view.loadLexicon ? '<details class="lazy"><summary>词典</summary><div class="def"></div></details>' : lexiconHtml(lexicon)}`;
}

/** 页首译文里的译注：悬停或点击注标、带下划线的译法时弹出说明。 */
function showNote(anchor: HTMLElement): void {
  clearTimeout(popTimer);
  if (popAnchor === anchor) {
    return;
  }
  hidePop();
  popId = null;
  anchor.classList.add('sel');
  const pop = $('#pop');
  // 标题写原文词与译法（旧图的数据没有原文，只写译法）
  const source = anchor.dataset.source;
  const what = anchor.classList.contains('nm') ? '译注'
    : source ? `<span class="src o">${esc(source)}</span> 译作“${esc(anchor.textContent)}”` : `“${esc(anchor.textContent)}”的译法`;
  pop.innerHTML = `<button class="x" type="button" aria-label="关闭">×</button><div class="hint">${what}</div><div class="def">${orig(anchor.dataset.note ?? '')}</div>`;
  $('.x', pop).addEventListener('click', hidePop);
  pop.classList.add('show');
  popAnchor = anchor;
  placePop();
}

function showPop(id: string, anchor: HTMLElement): void {
  clearTimeout(popTimer);
  // 同一个词可以在页上出现几处：换了一处就重新定位
  if (popId === id && popAnchor === anchor) {
    return;
  }
  hidePop();
  popId = id;
  mark(id, 'sel');
  const pop = $('#pop');
  pop.innerHTML = card(id);
  bindLazyLexicon(pop, words[id].strong);
  $('.x', pop).addEventListener('click', hidePop);
  pop.classList.add('show');
  popAnchor = anchor;
  placePop();
}

// 词卡固定在视口里、不占版面（原先放在画布里，词在页面底部时词卡撑高页面，指针随之移出词，来回抖动）。
// 下方放得下就放下方，否则放剩余空间较大的一侧；放上方时以底边定位，展开词典往上长；仍放不下时词卡内部滚动。
function placePop(): void {
  const pop = $('#pop');
  if (!popAnchor || !pop.classList.contains('show')) {
    return;
  }
  const gap = 6;
  const margin = 8;
  const rect = popAnchor.getBoundingClientRect();
  pop.style.maxHeight = '';
  // 横向收在图的挂载区里（编辑器右侧有面板，超出就盖到面板上）；挂载区比词卡还窄时才退回整个视口
  const host = scope instanceof HTMLElement ? scope.getBoundingClientRect() : null;
  const fits = host && host.width >= pop.offsetWidth + 2 * margin;
  const minLeft = (fits ? Math.max(host.left, 0) : 0) + margin;
  const maxLeft = (fits ? Math.min(host.right, innerWidth) : innerWidth) - pop.offsetWidth - margin;
  pop.style.left = `${Math.max(minLeft, Math.min(rect.left, maxLeft))}px`;
  const below = innerHeight - rect.bottom - gap - margin;
  const above = rect.top - gap - margin;
  if (pop.offsetHeight <= below || below >= above) {
    Object.assign(pop.style, { top: `${rect.bottom + gap}px`, bottom: 'auto', maxHeight: `${below}px` });
  } else {
    Object.assign(pop.style, { top: 'auto', bottom: `${innerHeight - rect.top + gap}px`, maxHeight: `${above}px` });
  }
}

/** 正选着文字（词卡里选的不算）：对照阅读里这时不弹词卡，免得挡住要选的字和编辑器的选字工具条。 */
function selectingText(): boolean {
  const selection = getSelection();
  return Boolean(selection && !selection.isCollapsed && !$('#pop').contains(selection.anchorNode));
}

/** 词的悬停与词卡（对照阅读的原文、结构图都有）；结构图重画（切换诗行视图）后对新画的词再挂一次。 */
export function bindWords(root?: ParentNode): void {
  for (const el of $$('[data-id]', root)) {
    // 对照阅读里指针常只是路过，停得久一点才弹
    const inText = !el.closest('#canvas');
    const show = () => {
      if (!inText || !selectingText()) showPop(el.dataset.id!, el);
    };
    el.addEventListener('mouseenter', () => {
      markWords([el.dataset.id!]);
      clearTimeout(popTimer);
      popTimer = window.setTimeout(show, inText ? 300 : 120);
    });
    el.addEventListener('mouseleave', () => {
      clearWords();
      hidePopSoon();
    });
    // 触屏没有悬停，点一下照样弹出
    el.addEventListener('click', (event) => {
      event.stopPropagation();
      show();
    });
  }
}

/**
 * 悬停译文里有词级对照的中文（data-w、data-g）：加亮它译的（或带出它的）原文词与同一批词的其他中文（页首、逐节、框头、诗行）。
 * 译文会随收起分支、切换诗行重画，挂在图的根元素上委托处理。
 */
function bindAligned(): void {
  const host = scope as HTMLElement;
  let current: HTMLElement | null = null;
  host.addEventListener('mouseover', (event) => {
    const el = (event.target as Element | null)?.closest?.<HTMLElement>('[data-w], [data-g]') ?? null;
    if (el === current) return;
    if (current) clearWords();
    current = el;
    if (el) {
      const lexical = (el.dataset.w ?? '').split(' ').filter(Boolean);
      const grammar = (el.dataset.g ?? '').split(' ').filter((id) => id && !lexical.includes(id));
      markWords([...lexical, ...grammar], { ids: new Set(grammar), kind: el.dataset.gk ?? '' });
    }
  }, { signal });
  host.addEventListener('mouseout', (event) => {
    if (current && !current.contains(event.relatedTarget as Node | null)) {
      current = null;
      clearWords();
    }
  }, { signal });
}

export function setupPop(): void {
  bindWords();
  bindAligned();
  for (const el of $$('#trans [data-note], #rows [data-note]')) {
    el.addEventListener('mouseenter', () => {
      clearTimeout(popTimer);
      popTimer = window.setTimeout(() => showNote(el), 120);
    });
    el.addEventListener('mouseleave', hidePopSoon);
    el.addEventListener('click', (event) => {
      event.stopPropagation();
      showNote(el);
    });
  }
  const pop = $('#pop');
  pop.addEventListener('mouseenter', () => clearTimeout(popTimer));
  pop.addEventListener('mouseleave', hidePopSoon);
  pop.addEventListener('click', (event) => event.stopPropagation());
  // 展开、收起词典后词卡高度变了，重新挑位置
  pop.addEventListener('toggle', placePop, true);
  // 词卡不随页面滚动，滚动时收起（词卡自己的滚动除外）
  document.addEventListener('scroll', (event) => {
    if (!pop.contains(event.target as Node)) {
      hidePop();
    }
  }, { capture: true, signal });
  // 对照阅读、语法例句里开始选字：收起词卡
  document.addEventListener('selectionchange', () => {
    if (popAnchor && !popAnchor.closest('#canvas') && selectingText()) {
      hidePop();
    }
  }, { signal });
  addEventListener('resize', placePop, { signal });
  document.addEventListener('click', hidePop, { signal });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      hidePop();
    }
  }, { signal });
}
