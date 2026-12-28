/** 一个子句的方框：框头（编号、时态或句型、标记）、成分块、详情。 */
import { tailHtml } from '@bs/core/section-mark';
import { $, $$, esc, orig, punct, qereMarks, zh } from './dom.js';
import { toggleKids } from './folds.js';
import {
  type Clause, D, FORM_ZH, chapterOf, MOOD_ZH, ROLE_ZH, STEM_TAG, TENSE_ZH, VOICE_MARK, byId, clauseNo, depthOf, formOf, hasParent, kids, offline, offlineTitle, targets, view, words,
} from './model.js';
import { setOpen } from './toolbar.js';

function header(clause: Clause, form: string | null): string {
  const front = clause.chips.filter((chip) => chip.fronted).map((chip) => (chip.role ? ROLE_ZH[chip.role] : '成分'));
  const marks = [front.length > 0 ? `<span class="mk front" title="动词前有${esc(front.join('、'))}前置（X-动词语序），常用来凸显焦点、对比或转入背景">前置</span>` : '',
    offline(clause) ? `<span class="mk" title="${offlineTitle()}">离线</span>` : '',
    clause.cognate.length > 0 ? '<span class="mk front" title="同根的不定式独立形强调动词本身（必定、痛……），如 מוֹת תָּמוּת、וַתִּבְכֶּה בָכֹה">同根强调</span>' : ''].join('');
  const ntBadge = () => {
    const [tense, mood] = clause.ntForm!.split('-');
    return mood === 'inf' || mood === 'ptcp' ? `${TENSE_ZH[tense]}${MOOD_ZH[mood]}` : `${TENSE_ZH[tense]}·${MOOD_ZH[mood]}`;
  };
  const typeBadge = !form ? '' : D.isOT ? `<span class="ty" title="${esc(FORM_ZH[form])}">${esc(clause.type)}</span>${marks}`
    : clause.gapFrom ? `<span class="ty gap" title="${esc(`动词承 ${clauseNo(clause.gapFrom)} 省略，时态与语气随那个动词`)}">${esc(ntBadge())}（承前）</span>${marks}`
      : `<span class="ty" title="谓语动词的时态与语气">${esc(ntBadge())}</span>${marks}`;
  const status = (clause.status === 'ambiguous' ? '<span class="st ambiguous">有歧义</span>' : clause.status === 'needs-review' ? `<span class="st needs-review" title="${esc(reviewTitle(clause))}">待复核</span>` : '')
    + (clause.compare?.length ? `<span class="st compare" title="${esc(['对照纠错里还没处理的差异（编辑器「对照」页逐条处理）：', ...clause.compare].join('\n'))}">对照有异</span>` : '');
  // 有译注（整句的说明、补词与译法的 note）时框头标「注」，点一下展开或收起详情（同「详情」按钮）
  const notes = clause.records.filter((record) => NOTE_TAGS.has(record.tag)).length;
  const noteBadge = notes > 0 ? `<button type="button" class="nb" title="${notes} 条译注（整句说明、补词、用词），点一下展开或收起详情">注 ${notes}</button>` : '';
  // 公开网站没有分析记录：连句法、逻辑也没有可写的，就不放「详情」
  const detail = view.public && !hasParent(clause) && !clause.logic ? ''
    : `<button type="button" class="det" title="${view.public ? '句法与逻辑关系' : '词义、要点与分析记录'}">详情 ▾</button>`;
  const fold = kids.has(clause.id) ? '<button type="button" class="fold" title="收起/展开这一句下面的所有分支">收起分支</button>' : '';
  return `<div class="bh">${fold}<span class="cid">${esc(clauseNo(clause.id))}</span>${typeBadge}<span class="lab">${esc(clause.label)}</span>${status}${noteBadge}${detail}<span class="gist">${zh(clause.gist)}</span></div>`;
}

const NOTE_TAGS = new Set(['译注', '补词', '用词']);

/** 「待复核」的悬停说明：模型为什么不照 Macula，推翻了哪些检查，复核通过后怎么标记。旧页面数据没有 review。 */
function reviewTitle(clause: Clause): string {
  if (view.public) return '这一句的句法分析还需要人工复核。';
  const review = clause.review;
  return [
    '模型不同意 Macula 的句法分析，写了理由放行，需要人工判断理由是否成立。',
    review?.seedDiff ? `模型的理由：${review.seedDiff}` : '',
    ...(review?.reasons ?? []).map((reason) => `推翻的检查：${reason}`),
    `复核通过后：pnpm clause-review ${D.title.split(' ')[0]} ${chapterOf(clause.id)}:${Number(clause.id.match(/^\d+/)![0]) % 1000}${clause.id.replace(/^\d+/, '')}`,
  ].filter(Boolean).join('\n');
}

// 旧约词干：右上角小字，与新约语态同一位置；qal 主动不标，被动词干（pual、hophal…）加空心框
function stemMark(stem: (typeof words)[string]['stem']): string {
  return stem ? `<sup class="vc stem${stem.passive ? ' pass-stem' : ''}" data-stem="${stem.family}" title="${esc(stem.name)}">${esc(STEM_TAG[stem.name] ?? stem.name.slice(0, 3))}</sup>` : '';
}

export function wordEl(clause: Clause, chip: Pick<Clause['chips'][number], 'wordIds' | 'indents' | 'pauses'>, id: string, index: number): HTMLElement {
  const word = words[id];
  const w = document.createElement('span');
  // 与下一个语素相连（同一词、maqqef）且下一个在同一块里时才去掉间距；跨块的（וַ 是连词、动词在下一块）照常留边
  const joined = (word.after === '' || word.after === '־') && index < chip.wordIds.length - 1;
  // 强调：同根不定式（旧约）、显性的第一二人称主格代词（新约 ἐγώ、σύ、ἡμεῖς、ὑμεῖς，动词已含主语，写出来就是强调）
  const emph = clause.cognate.includes(id) || (!D.isOT && /^P-[12]N[SP]/.test(word.morph));
  // wayyiqtol、weqatal 的 וַ / וְ（bound）写进后面动词的同一个着色块里，自己只留一个隐藏的占位（占位符按 .w 的下标插入）
  const bound = word.bound === true && joined;
  const prev = index > 0 ? words[chip.wordIds[index - 1]] : undefined;
  const lead = prev?.bound && (prev.after === '' || prev.after === '־') ? prev.text : '';
  // 几个词合译成一个译法（הֵיכַל קָדְשֶׁךָ「圣殿」）：只在首词下写一次，上方一条细线横跨这几个词
  const samePhrase = (other: typeof word | undefined) => !!word.phrase && other?.phrase === word.phrase && other.rendering === word.rendering;
  const more = samePhrase(prev);
  const phrase = more || samePhrase(words[chip.wordIds[index + 1]]) ? ` zp${more ? '' : ' first'}${samePhrase(words[chip.wordIds[index + 1]]) ? '' : ' last'}` : '';
  // 与隔开的实词合译的介词（phraseRest）：译法与译注标在那个词下，这里只写「…」
  const noted = !!word.renderingNote && !more && !word.phraseRest;
  w.className = `w${targets.has(id) ? ' target' : ''}${joined && !bound ? ' join' : ''}${emph ? ' emph' : ''}${bound ? ' bound' : ''}${noted ? ' noted' : ''}${phrase}`;
  w.dataset.id = id;
  for (const key of ['gcase', 'tense', 'mood'] as const) {
    if (word[key]) {
      w.dataset[key === 'gcase' ? 'case' : key] = word[key]!;
    }
  }
  if (chip.indents) {
    w.dataset.indent = String(chip.indents[chip.wordIds.indexOf(id)]);
  }
  // 中文（.z）只写本译的译法，没有记译法的词留空（占住一行，各块同高），不拿 Macula 的词义补
  // 标点与词用同一种原文字体；旧约段落标记 פ / ס 与经文同样大小、颜色，与对照阅读一致
  const tail = punct(word.after);
  // 原文一行（.gl）：词本身（.g，着色、分词外框、加亮都只画在它上面）后接语态 / 词干角标、标点、读写型标记，角标不进框
  w.innerHTML = `<span class="gl"><span class="g o${word.qere ? ' qr' : ''}">${esc(lead + word.text)}</span>${word.voice ? `<sup class="vc ${word.voice}">${VOICE_MARK[word.voice]}</sup>` : ''}${stemMark(word.stem)}${tail ? `<span class="o">${tailHtml(tail)}</span>` : ''}${qereMarks(word)}</span>`
    + `<span class="m">${esc(word.morph)}</span><span class="z"${noted || word.rendering === '∅' ? ` title="${esc([word.rendering === '∅' ? '∅ = 这个词有意不译出' : '', word.renderingNote ? `译注：${word.renderingNote}` : ''].filter(Boolean).join('\n'))}"` : ''}>${more ? '' : word.phraseRest ? '…' : esc(word.rendering ?? '')}</span><span class="e">${esc(word.glossEn)}</span>`;
  if (chip.pauses) {
    w.dataset.pause = String(chip.pauses[chip.wordIds.indexOf(id)]);
  }
  return w;
}

/** 嵌入子句的占位符插在 wordIds[at] 之前，点击跳到那个子句。 */
function addSlots(chip: Clause['chips'][number], ws: HTMLElement): void {
  for (const slot of [...chip.slots ?? []].sort((a, b) => b.at - a.at)) {
    const w = document.createElement('span');
    w.className = 'w slot';
    w.dataset.slot = slot.id;
    w.dataset.clauses = slot.clauseIds.join(' ');
    // 只列顶层的子句（母句不在这个占位符里的），下面的从句不列：徒 9:38b 末尾是 ⟨38e⟩ 不是 ⟨38e 38f⟩；
    // 还超过两个时写成范围；悬停看全部
    const nos = slot.clauseIds.map(clauseNo);
    const heads = slot.clauseIds.filter((id) => !slot.clauseIds.includes(byId.get(id)?.parentId ?? '')).map(clauseNo);
    w.title = `子句 ${nos.join('、')} 在原文这个位置，点击跳到那里`;
    w.innerHTML = `<span class="g">⟨${esc(heads.length > 2 ? `${heads[0]}–${heads.at(-1)}` : heads.join(' '))}⟩</span>`;
    if (chip.pauses) {
      w.dataset.pause = String(slot.pause ?? 0);
    }
    const before = $$('.w', ws)[slot.at];
    ws.insertBefore(w, before ?? null);
    w.addEventListener('click', () => {
      const target = $(`[data-box="${slot.clauseIds[0]}"]`);
      if (!target || target.hidden) {
        return;
      }
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      target.classList.add('flash');
      setTimeout(() => target.classList.remove('flash'), 1200);
    });
  }
}

function chipsEl(clause: Clause, box: HTMLElement): HTMLElement {
  const chips = document.createElement('div');
  chips.className = 'chips';
  // 下属子句的连线从下方伸进框里、指到同位语、所配成分或两者之间的词时（徒 9:17e 17h、17i→ἀπέσταλκέν；
  // 10:22b 22c、22d→同位语里的 ἀνήρ），双线改走成分块上方，不与箭头交叉。
  // 排在母句上方的从句，箭头停在成分块顶边，会碰到上方的双线：这几块有从上方来的箭头时仍走下方
  const kidClauses = (kids.get(clause.id) ?? []).map((id) => byId.get(id)!);
  const targetsOf = (list: Clause[]) => new Set(list.flatMap((kid) => kid.targetWordIds ?? (kid.targetWordId ? [kid.targetWordId] : [])));
  const fromBelow = targetsOf(kidClauses.filter((kid) => !kid.above));
  const fromAbove = targetsOf(kidClauses.filter((kid) => kid.above));
  const span = (index: number, head: number) => clause.chips.slice(Math.min(index, head), Math.max(index, head) + 1);
  const upward = (index: number, head: number) => span(index, head).some((chip) => chip.wordIds.some((id) => fromBelow.has(id)))
    && !span(index, head).some((chip) => chip.wordIds.some((id) => fromAbove.has(id)));
  for (const [chipIndex, chip] of clause.chips.entries()) {
    const el = document.createElement('div');
    el.className = `chip${chip.role ? ` r-${chip.role}` : ''}${chip.fronted ? ' front' : ''}`;
    el.dataset.ci = String(chipIndex);
    if (chip.apposOf !== undefined) {
      el.dataset.appos = String(chip.apposOf);
      if (upward(chipIndex, chip.apposOf)) {
        el.dataset.apposUp = '';
        box.classList.add('appos-up');
      } else {
        box.classList.add('has-appos');
      }
    }
    // 同位语用所配成分的颜色（虚线框）
    const pair = chip.role === 'appos' && chip.apposOf !== undefined ? clause.chips[chip.apposOf]?.role : null;
    if (pair && pair !== 's') {
      el.style.setProperty('--c', pair === 'v' ? 'var(--r-v)' : 'var(--muted)');
    }
    const frontLabel = chip.fronted ? `<span class="fr">${chip.role ? ' · ' : ''}前置</span>` : '';
    const roleName = chip.role ? ROLE_ZH[chip.role] : '';
    el.innerHTML = `<span class="rl"><span class="rn">${roleName}${frontLabel}</span></span><span class="ws"></span>`;
    const ws = $('.ws', el);
    chip.wordIds.forEach((id, index) => ws.append(wordEl(clause, chip, id, index)));
    addSlots(chip, ws);
    chips.append(el);
  }
  return chips;
}

/** 详情：句法、逻辑关系与分析、翻译记录。 */
function details(clause: Clause): string {
  const records = clause.records.map((record) => `<li><span class="tag">${esc(record.tag)}</span>：${orig(record.text)}</li>`).join('');
  const ups: string[] = [];
  if (hasParent(clause)) {
    const targetIds = clause.targetWordIds ?? (clause.targetWordId ? [clause.targetWordId] : []);
    const target = targetIds.length ? ` <span class="o">${esc(targetIds.map((id) => words[id]?.text).join(' '))}</span>` : '';
    ups.push(`↳ 句法：属 ${esc(clauseNo(clause.parentId!))}${clause.link ? ` · ${esc(clause.link)}` : ''}${target}`);
  }
  if (clause.logic) {
    ups.push(`<span class="lg">⇢ 逻辑：${esc(clause.logic.label)} → ${esc(clause.logic.targetText)}${clause.logic.note ? ` · ${esc(clause.logic.note)}` : ''}</span>`);
  }
  const up = ups.length > 0 ? `<div class="up">${ups.join('<br>')}</div>` : '';
  return `<div class="more">${up}`
    + (records ? `<details open><summary>分析与翻译记录（${clause.records.length}）</summary><ul>${records}</ul></details>` : '')
    + (!records && !up ? '<span class="hint">没有备注。</span>' : '') + `</div>${up}`;
}

export function renderBox(clause: Clause, forest: HTMLElement, verseStart: boolean): HTMLElement {
  const depth = depthOf(clause);
  const box = document.createElement('div');
  box.className = `box${depth === 0 ? ' root' : ''}${clause.status === 'ambiguous' ? ' ambiguous' : ''}${verseStart ? ' vstart' : ''}${clause.wireLabel ? ' wl' : ''}`;
  box.dataset.box = clause.id;
  box.style.setProperty('--depth', String(depth));
  const form = formOf(clause);
  if (form) {
    box.dataset[D.isOT ? 'form' : 'ntForm'] = form;
  }
  box.innerHTML = header(clause, form);
  box.append(chipsEl(clause, box));
  box.insertAdjacentHTML('beforeend', details(clause));
  box.querySelector('.det')?.addEventListener('click', () => setOpen(box, !box.classList.contains('open')));
  box.querySelector('.nb')?.addEventListener('click', () => setOpen(box, !box.classList.contains('open')));
  box.querySelector('.fold')?.addEventListener('click', (event) => {
    event.stopPropagation();
    toggleKids(clause.id);
  });
  forest.append(box);
  return box;
}
