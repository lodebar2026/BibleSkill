/**
 * 分支展开/收起：一支 = 一个子句连同它的下属。收起的支在母句框头留一个「▸ 编号」按钮，框里按原文位置显示这一支的原文与译文，点哪个都能展开。
 * 鼠标移到连线上：加亮这一支（线与子句框），在鼠标旁给出「收起」「收起子分支」「展开分支」（整张图）；点连线同「收起子分支」（toggleTrunk）。
 * 顶层句没有连线，点叙事主线（脊线）就收起 / 展开所有顶层句的子分支。
 */
import { tailHtml } from '@bs/core/section-mark';
import { $, $$, esc, punct, zh } from './dom.js';
import { D, byId, clauseNo, descendants, firstWord, kids, words } from './model.js';
import { layoutChips } from './chips.js';
import { hidePop } from './pop.js';
import { redraw } from './wires/draw.js';
import { trunkMembers } from './wires/routes.js';
import { TOP_BRANCH } from './wires/spine.js';

const folded = new Set<string>();
/** 重新挂图时清掉上一张图收起的分支。 */
export function resetFolds(): void {
  folded.clear();
  clearTimeout(branchTimer);
  hoverBranch = null;
}
let branchTimer = 0;
/** 鼠标正停在哪一支的连线上；重画连线后要重新加亮它。 */
export let hoverBranch: string | null = null;

const branchLabel = (id: string) => {
  const ids = [id, ...descendants(id)].sort();
  return ids.length > 1 ? `${clauseNo(ids[0])}–${clauseNo(ids.at(-1)!)}` : clauseNo(id);
};

/** 框头「收起分支」：这一句的分支全收起时全部展开，否则全部收起。 */
export function toggleKids(id: string): void {
  const all = kids.get(id)!;
  const shut = all.every((kid) => folded.has(kid));
  all.forEach((kid) => (shut ? folded.delete(kid) : folded.add(kid)));
  applyFolds();
}

/**
 * 收起子分支：点一条连线，与它共用同一个箭头（汇成同一条主干）的几句（同一段引语、并列的几句、角色相同的相邻几句，见 wires/routes.ts）
 * 都留着，它们的子孙一律收起——只看这一层的几句（创 24:34a 仆人的复述、42b 他的祷告各句说了什么）。已经是这样时再点，这几句的子孙全部展开。
 */
function trunkOf(id: string): { keep: string[]; fold: string[] } {
  // 叙事主线（TOP_BRANCH）：所有顶层句算一组
  const keep = id === TOP_BRANCH ? D.clauses.filter((clause) => !clause.parentId || !byId.has(clause.parentId)).map((clause) => clause.id) : trunkMembers(id);
  return { keep, fold: keep.flatMap((member) => kids.get(member) ?? []) };
}

/** 现在正是收起子分支的样子：共用箭头的几句都露着，它们下面的都收了。 */
function trunkShown(id: string): boolean {
  const { keep, fold } = trunkOf(id);
  return fold.length > 0 && fold.every((kid) => folded.has(kid)) && keep.every((kid) => !folded.has(kid));
}

/** 共用箭头的几句下面有可收的分支时才给「收起子分支」。 */
function hasTrunk(id: string): boolean {
  return trunkOf(id).fold.length > 0;
}

export function toggleTrunk(id: string): void {
  const shown = trunkShown(id);
  const { keep, fold } = trunkOf(id);
  keep.forEach((member) => {
    folded.delete(member);
    descendants(member).forEach((kid) => folded.delete(kid));
  });
  if (!shown) {
    fold.forEach((kid) => folded.add(kid));
  }
  applyFolds();
}

/** 收起的一支在母句框里的内联块：这几句的原文按原文顺序连成一段，下面是各句译文；点它展开。 */
function inlineEl(kid: string): HTMLElement {
  const ids = [kid, ...descendants(kid)];
  const clauses = ids.map((id) => byId.get(id)!).sort((a, b) => firstWord(a).localeCompare(firstWord(b)));
  const wordIds = [...new Set(clauses.flatMap((clause) => clause.chips.flatMap((chip) => chip.wordIds)))].sort();
  const source = wordIds.map((id, i) => {
    const word = words[id];
    const joined = word.after === '' || word.after === '־' || i === wordIds.length - 1;
    return `${esc(word.text)}${tailHtml(punct(word.after))}${joined ? '' : ' '}`;
  }).join('');
  const gist = clauses.map((clause) => zh(typeof clause.gist === 'string' ? clause.gist : clause.gist.filter((part) => !part.marker))).join('');
  const el = document.createElement('span');
  el.className = 'w inl';
  el.dataset.fold = kid;
  el.title = `收起的分支 ${branchLabel(kid)}（${ids.length} 句），点击展开`;
  el.innerHTML = `<span class="g o">${source}</span>${gist ? `<span class="z">${gist}</span>` : ''}`;
  el.addEventListener('click', (event) => {
    event.stopPropagation();
    folded.delete(kid);
    applyFolds();
  });
  return el;
}

/** 把这个框里收起的下属按原文位置内联进来：有占位符的放在占位符处（全收起时占位符隐去），没有的按词序插进去。 */
function inlineFolded(box: HTMLElement): void {
  $$('.w.inl', box).forEach((el) => el.remove());
  $$('.w.slot', box).forEach((el) => (el.hidden = false));
  const shut = (kids.get(box.dataset.box!) ?? []).filter((id) => folded.has(id))
    .sort((a, b) => firstWord(byId.get(a)!).localeCompare(firstWord(byId.get(b)!)));
  const own = $$('.w[data-id]', box).filter((w) => w.closest('.box') === box);
  // 接在全句最后的几支按原文顺序依次往后接（不能都插在末词后面，那样次序就倒了）
  let tail: Element | undefined = own.at(-1);
  const later = (el: Element) => tail && (tail.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
  for (const kid of shut) {
    const el = inlineEl(kid);
    const slot = $$('.w.slot', box).find((w) => w.closest('.box') === box && w.dataset.clauses!.split(' ').includes(kid));
    const first = firstWord(byId.get(kid)!);
    const next = own.find((w) => w.dataset.id! > first);
    if (slot) {
      slot.before(el);
      if (later(slot)) {
        tail = slot;
      }
    } else if (next) {
      next.before(el);
    } else {
      tail?.after(el);
      tail = el;
    }
    // 切行用的停顿：取代占位符的用占位符的，否则同前一个词（子句边界）
    const pause = slot?.dataset.pause ?? (el.previousElementSibling as HTMLElement | null)?.dataset.pause;
    if (pause !== undefined) {
      el.dataset.pause = String(Math.max(0, Number(pause)));
    }
  }
  for (const slot of $$('.w.slot', box)) {
    slot.hidden = slot.dataset.clauses!.split(' ').every((id) => folded.has(id) || $(`[data-box="${id}"]`)?.hidden);
  }
}

function applyFolds(): void {
  const hidden = new Set([...folded].flatMap((id) => [id, ...descendants(id)]));
  for (const box of $$('.box')) {
    box.hidden = hidden.has(box.dataset.box!);
  }
  for (const box of $$('.box')) {
    inlineFolded(box);
    const row = box.parentElement!;
    if (row.classList.contains('row')) {
      row.hidden = [...row.children].every((item) => hidden.has((item as HTMLElement).dataset.box!));
    }
    $$('.unfold', box).forEach((button) => button.remove());
    // 这一句的分支全部收起时，「收起分支」改为「展开分支」，不再逐支列出
    const all = kids.get(box.dataset.box!) ?? [];
    const shut = all.length > 0 && all.every((id) => folded.has(id));
    box.classList.toggle('folded', shut);
    const fold = box.querySelector<HTMLElement>('.fold');
    if (fold) {
      fold.textContent = shut ? '展开分支' : '收起分支';
    }
    if (shut) {
      continue;
    }
    const cid = $('.bh .cid', box);
    for (const kid of [...(kids.get(box.dataset.box!) ?? [])].reverse().filter((id) => folded.has(id))) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'unfold';
      button.textContent = `▸ ${branchLabel(kid)}`;
      button.title = `展开收起的分支 ${branchLabel(kid)}（${1 + descendants(kid).length} 句）`;
      button.addEventListener('click', (event) => {
        event.stopPropagation();
        folded.delete(kid);
        applyFolds();
      });
      cid.before(button);
    }
  }
  // 内联进来的段落、隐去的占位符改变了成分块的宽度，重新切行
  layoutChips();
  hidePop();
  hideBranchButton();
  redraw();
}

export function highlightBranch(id: string | null): void {
  // 直接改这一支连线各段（框外、框内、箭头尖）和方框的样式，不另画线
  $$<Element>('#canvas .lit').forEach((item) => item.classList.remove('lit'));
  if (!id) {
    return;
  }
  // 挪到所在图层的最后画，共用主干时不被同组别的线盖住
  $$<Element>(`#canvas path[data-branch="${id}"]:not(.hit)`).forEach((path) => {
    path.classList.add('lit');
    path.parentNode!.appendChild(path);
  });
  [id, ...descendants(id)].forEach((kid) => $(`[data-box="${kid}"]`)?.classList.add('lit'));
}

function hideBranchButton(): void {
  clearTimeout(branchTimer);
  $('#bfold').classList.remove('on');
  hoverBranch = null;
  highlightBranch(null);
}

function showBranchButton(id: string, event: MouseEvent): void {
  clearTimeout(branchTimer);
  if (hoverBranch !== id) {
    const branchButton = $('#bfold');
    const base = $('#canvas').getBoundingClientRect();
    // 主线不是某一支，没有「收起」，只有收起 / 展开顶层句的子分支
    const fold = $('[data-act="fold"]', branchButton);
    fold.hidden = id === TOP_BRANCH;
    fold.textContent = id === TOP_BRANCH ? '' : `收起 ${branchLabel(id)}`;
    const trunk = $('[data-act="trunk"]', branchButton);
    trunk.hidden = !hasTrunk(id);
    trunk.textContent = trunkShown(id) ? '展开子分支' : '收起子分支';
    $('[data-act="unfold"]', branchButton).hidden = folded.size === 0;
    branchButton.style.left = `${event.clientX - base.left + 8}px`;
    branchButton.style.top = `${event.clientY - base.top + 8}px`;
    branchButton.classList.add('on');
    hoverBranch = id;
    highlightBranch(id);
  }
}

/** 直接挂在主句上的子句（连线是顶层的线）。 */
const onRoot = (id: string) => {
  const parentId = byId.get(id)?.parentId;
  return Boolean(parentId && byId.has(parentId) && !byId.get(parentId)!.parentId);
};

/** 只看顶层叙事（页面地址带 #roots 时）：整张图的主句和直接挂在主句上的子句都留着，再往下的子孙分支都收起。 */
export function foldToRoots(): void {
  folded.clear();
  D.clauses.filter((clause) => onRoot(clause.id)).forEach((clause) => (kids.get(clause.id) ?? []).forEach((kid) => folded.add(kid)));
  applyFolds();
}

/** 展开分支：整张图收起的分支全部展开。 */
function unfoldAll(): void {
  folded.clear();
  applyFolds();
}

export function setupFolds(): void {
  // 移开连线后稍等再收，好让鼠标移到按钮上
  const branchButton = $('#bfold');
  const leaveBranch = () => {
    clearTimeout(branchTimer);
    branchTimer = window.setTimeout(hideBranchButton, 400);
  };
  $('#hits').addEventListener('mouseover', (event) => {
    const id = (event.target as Element).getAttribute?.('data-branch');
    if (id) {
      showBranchButton(id, event as MouseEvent);
    }
  });
  $('#hits').addEventListener('mouseout', leaveBranch);
  // 点连线：收起 / 展开共用这个箭头的几句的子孙
  $('#hits').addEventListener('click', (event) => {
    const id = (event.target as Element).getAttribute?.('data-branch');
    if (id && hasTrunk(id)) {
      toggleTrunk(id);
    }
  });
  branchButton.addEventListener('mouseenter', () => clearTimeout(branchTimer));
  branchButton.addEventListener('mouseleave', leaveBranch);
  branchButton.addEventListener('click', (event) => {
    const act = (event.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act;
    if (!hoverBranch || !act) {
      return;
    }
    if (act === 'trunk') {
      toggleTrunk(hoverBranch);
    } else if (act === 'unfold') {
      unfoldAll();
    } else if (hoverBranch !== TOP_BRANCH) {
      folded.add(hoverBranch);
      applyFolds();
    }
  });
}
