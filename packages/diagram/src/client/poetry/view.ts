/**
 * 诗行视图：旧约诗按诗行排，每行一排成分块，行尾是这一行的中文。
 * 整首诗是一个三列网格：行号、原文、中文，中文因此排成一列。同一个联里彼此同序的几行（strophe.runs）按列对齐（a 在 a′ 上面），
 * 其余的行不强行对齐，由 links.ts 画虚线连起对应的成分；承前省略的成分画虚线占位。
 */
import type { DiagramColon, DiagramPoetry, DiagramStrophe } from '@bs/core';
import { wordEl } from '../box.js';
import { esc, zh } from '../dom.js';
import { D, ROLE_ZH, byId } from '../model.js';

type Colon = DiagramColon;
type Chip = Colon['chips'][number];

type Run = DiagramStrophe['runs'][number];
type Cell = { letter: string | null; chips: Chip[] };

const colonNo = (colon: Colon) => `${colon.bcv % 1000}.${colon.index}`;
const base = (label: string | null) => (label ? label.replace(/[′″‴]/g, '') : null);

function chipEl(chip: Chip, strophe: number | null): HTMLElement {
  const el = document.createElement('div');
  const chain = chip.chain;
  el.className = `chip${chip.role ? ` r-${chip.role}` : ''}${chip.fronted ? ' front' : ''}${chain !== null ? ' paired' : ''}`;
  // 编辑器用：右键、点选时知道是哪一句、哪一行
  el.dataset.clause = chip.clauseId;
  if (chain !== null && strophe !== null) {
    el.dataset.chain = `${strophe}:${chain}`;
    el.style.setProperty('--pc', `var(--p${chain % 8})`);
    const info = D.poetry!.strophes[strophe].chains.find((item) => item.index === chain);
    if (info?.antonym) {
      el.classList.add('anti');
    }
    el.title = `${chip.label ?? ''} 对应：${info?.kinds.join('、') ?? ''}${info?.ballast ? '（含补偿成分）' : ''}`;
  }
  const role = chip.role ? ROLE_ZH[chip.role] : '';
  el.innerHTML = `<span class="rl"><span class="rn">${role}${chip.label ? `<b class="pl">${esc(chip.label)}</b>` : ''}</span></span><span class="ws"></span>`;
  const ws = el.querySelector('.ws')!;
  const clause = byId.get(chip.clauseId);
  chip.wordIds.forEach((id, index) => ws.append(clause ? wordEl(clause, chip, id, index) : document.createTextNode('')));
  return el;
}

function ghostEl(letter: string, label: string): HTMLElement {
  const el = document.createElement('div');
  el.className = 'chip ghost';
  el.title = `承前省略：首行的 ${letter} 在这一行没有对应的成分`;
  el.innerHTML = `<span class="rl"><span class="rn"><b class="pl">${esc(label)}</b></span></span><span class="ws">∅</span>`;
  return el;
}

/** 不对齐的行：一个成分块一格，连词并进后一格；一段对应跨两个成分块（תֻכּוּ עוֹד）、同字母的紧挨着时并在一格。 */
function cells(colon: Colon): Cell[] {
  const result: Cell[] = [];
  let pending: Chip[] = [];
  for (const chip of colon.chips) {
    // 引子的几块合成一格
    if (chip.intro) {
      if (result.length > 0) {
        result[0].chips.push(chip);
      } else {
        result.push({ letter: null, chips: [chip] });
      }
      continue;
    }
    if (!chip.label && chip.role === 'conj') {
      pending.push(chip);
      continue;
    }
    const letter = base(chip.label);
    const last = result.at(-1);
    if (letter && last?.letter === letter && pending.length === 0) {
      last.chips.push(chip);
      continue;
    }
    result.push({ letter, chips: [...pending, chip] });
    pending = [];
  }
  if (pending.length > 0) {
    result.push({ letter: null, chips: pending });
  }
  return result;
}

/**
 * 按列对齐的行：第 i 个字母占第 2i+1 列（从 0 数），没有字母的成分放在它后面那个字母之前的一列（2i），行尾的放最后一列，
 * 所以字母列只有对应的成分、上下对得准，原文语序不变。同一字母隔开再出现的按没有字母的放。
 */
function columnCells(colon: Colon, columns: string[]): Map<number, Chip[]> {
  const result = new Map<number, Chip[]>();
  let pending: Chip[] = [];
  let last = -1;
  for (const chip of colon.chips) {
    const letter = base(chip.label);
    const at = letter ? columns.indexOf(letter) : -1;
    if (at >= 0 && at === last && pending.length === 0) {
      result.get(at * 2 + 1)!.push(chip);
    } else if (at > last) {
      if (pending.length > 0) {
        result.set(at * 2, pending);
        pending = [];
      }
      result.set(at * 2 + 1, [chip]);
      last = at;
    } else {
      pending.push(chip);
    }
  }
  if (pending.length > 0) {
    result.set(columns.length * 2, pending);
  }
  return result;
}

/** 与上一行之间有虚线经过的行（行间加宽）：对应的两行不在同一组对齐的行里就画线，跨行的线经过的行间都算。 */
function linkedRows(run: Colon[], runs: Run[]): Set<number> {
  const result = new Set<number>();
  const last = new Map<number, number>();
  run.forEach((colon, row) => {
    for (const chain of new Set(colon.chips.map((chip) => chip.chain))) {
      if (chain === null) {
        continue;
      }
      const from = last.get(chain);
      if (from !== undefined && !runs.some((item) => item.from <= from && row <= item.to)) {
        for (let k = from + 1; k <= row; k += 1) {
          result.add(k);
        }
      }
      last.set(chain, row);
    }
  });
  return result;
}

function headEl(colon: Colon): HTMLElement {
  const head = document.createElement('div');
  head.className = 'cn';
  head.dataset.colon = colon.id;
  head.innerHTML = `${esc(colonNo(colon))}${colon.acrostic ? `<span class="acr" title="离合字母">${esc(colon.acrostic)}</span>` : ''}${colon.gender && colon.gender !== 'mixed' ? `<span class="gd" title="这一行的名词都是${colon.gender === 'm' ? '阳性' : '阴性'}">${colon.gender === 'm' ? '♂' : '♀'}</span>` : ''}`;
  return head;
}

/** 这一行承前省略的首行成分：字母与 ∅ 占位上的标法。 */
function gapsOf(colon: Colon, strophe: DiagramStrophe | null): Array<[letter: string, label: string]> {
  const member = colon.member ?? 0;
  return (strophe?.gaps[member] ?? []).map((letter, i) => [letter, strophe!.gapLabels[member]?.[i] ?? letter]);
}

function cellEl(chips: HTMLElement[], colon: Colon): HTMLElement {
  const cell = document.createElement('div');
  cell.className = 'ccell';
  cell.dataset.colon = colon.id;
  cell.append(...chips);
  return cell;
}

/** 一格里的成分块；引子（平行之外的行首词）合成一组，淡色，下面标「引子」。 */
function chipEls(chips: Chip[], colon: Colon): HTMLElement[] {
  const intro = chips.filter((chip) => chip.intro);
  const rest = chips.filter((chip) => !chip.intro).map((chip) => chipEl(chip, colon.strophe));
  if (intro.length === 0) {
    return rest;
  }
  const group = document.createElement('div');
  group.className = 'intro';
  group.title = '引子：放在行首、在平行之外的词（anacrusis）';
  group.innerHTML = '<div class="ichips"></div><span class="il">引子</span>';
  group.querySelector('.ichips')!.append(...intro.map((chip) => chipEl(chip, colon.strophe)));
  return [group, ...rest];
}

/** 单独排的一行。 */
function lineEl(colon: Colon, strophe: DiagramStrophe | null): HTMLElement {
  const line = document.createElement('div');
  line.className = `cchips${(colon.member ?? 0) > 0 ? ' later' : ''}`;
  line.dataset.colon = colon.id;
  const ordered = cells(colon).map((cell) => ({ letter: cell.letter, el: cellEl(chipEls(cell.chips, colon), colon) }));
  // 省略的成分按首行字母的位置插进去
  for (const [letter, label] of gapsOf(colon, strophe)) {
    const index = ordered.findIndex((cell) => cell.letter !== null && cell.letter > letter);
    ordered.splice(index < 0 ? ordered.length : index, 0, { letter, el: ghostEl(letter, label) });
  }
  line.append(...ordered.map((cell) => cell.el));
  return line;
}

/** 按列对齐的几行：占原文那一列，行与外面的行号、中文同高（subgrid）。linked 是行间要加宽的行。 */
function gridEl(colons: Colon[], run: Run, strophe: DiagramStrophe, linked: Set<number>): HTMLElement {
  const grid = document.createElement('div');
  grid.className = `cgrid${run.from > 0 ? ' later' : ''}`;
  grid.style.gridTemplateColumns = `repeat(${run.columns.length * 2 + 1}, max-content)`;
  colons.forEach((colon, k) => {
    const placed = new Map([...columnCells(colon, run.columns)].map(([column, chips]) => [column, cellEl(chipEls(chips, colon), colon)]));
    for (const [letter, label] of gapsOf(colon, strophe)) {
      const column = run.columns.indexOf(letter) * 2 + 1;
      if (column > 0 && !placed.has(column)) {
        placed.set(column, cellEl([ghostEl(letter, label)], colon));
      }
    }
    for (const [column, el] of placed) {
      el.classList.toggle('lead', column % 2 === 0 && column < run.columns.length * 2);
      el.classList.toggle('linked', linked.has(run.from + k));
      el.style.gridRow = String(k + 1);
      el.style.gridColumn = String(column + 1);
      grid.append(el);
    }
  });
  return grid;
}

function tailEl(colon: Colon): HTMLElement {
  const tail = document.createElement('div');
  tail.className = 'ctail';
  tail.dataset.colon = colon.id;
  const notes = [...colon.subs.map((sub) => sub.text), ...colon.logic.map((item) => `⇢ ${item.text}`)];
  tail.innerHTML = `<span class="czh">${zh(colon.zh)}</span>${notes.length > 0 ? `<span class="cnote">${esc(notes.join(' · '))}</span>` : ''}`;
  return tail;
}

function stropheTag(strophe: DiagramStrophe): string {
  const parts = [strophe.summary, strophe.pattern, strophe.kind].filter(Boolean);
  const chains = strophe.chains.map((chain) => `${chain.letter} ${chain.kinds.join('、')}`).join(' · ');
  const title = [chains, strophe.note].filter(Boolean).join('\n');
  return parts.length > 0 || title ? `<div class="stag"${title ? ` title="${esc(title)}"` : ''}>${esc(parts.join(' · ') || '联')}${strophe.note ? ' <span class="sn">注</span>' : ''}</div>` : '';
}

/** 一段连续的诗行（两段散文之间）画成一块。 */
export function renderPoem(colons: Colon[], host: HTMLElement): void {
  const poetry = D.poetry as DiagramPoetry;
  const poem = document.createElement('div');
  poem.className = 'poem';
  const block = document.createElement('div');
  block.className = 'pgrid';
  poem.append(block);
  const stanzaAt = new Map(poetry.stanzas.map((stanza) => [stanza.first, stanza]));
  const chiasmTags = new Map<string, string[]>();
  poetry.chiasms.forEach((chiasm, index) => chiasm.elements.forEach((element) => element.memberIds.forEach((id) => {
    chiasmTags.set(id, [...(chiasmTags.get(id) ?? []), `${index}:${element.label}`]);
  })));
  let i = 0;
  while (i < colons.length) {
    const colon = colons[i];
    const stanza = stanzaAt.get(colon.id);
    if (stanza) {
      block.insertAdjacentHTML('beforeend', `<div class="stanza">${esc(stanza.title ?? '')}</div>`);
    }
    const strophe = colon.strophe !== null ? poetry.strophes[colon.strophe] : null;
    const run = [colon];
    while (strophe && colons[i + run.length]?.strophe === colon.strophe) {
      run.push(colons[i + run.length]);
    }
    const group = document.createElement('div');
    group.className = 'strophe';
    if (strophe) {
      group.dataset.strophe = String(colon.strophe);
      group.insertAdjacentHTML('beforeend', stropheTag(strophe));
    }
    // 第 1 行是侧注（没有时空着），诗行从第 2 行起
    const runs = strophe?.unit === 'colon' && strophe.members.length === run.length ? strophe.runs : [];
    const linked = linkedRows(run, runs);
    const place = (el: HTMLElement, row: number, span = 1) => {
      el.style.gridRow = `${row + 2} / span ${span}`;
      group.append(el);
    };
    run.forEach((item, row) => {
      const head = headEl(item);
      const tags = chiasmTags.get(item.id);
      if (tags) {
        head.insertAdjacentHTML('beforeend', tags.map((tag) => `<span class="chi" title="长段交错">${esc(tag.split(':')[1])}</span>`).join(''));
      }
      const tail = tailEl(item);
      const parts = [head, tail];
      place(head, row);
      const aligned = runs.find((one) => one.from <= row && row <= one.to);
      if (!aligned) {
        const line = lineEl(item, strophe);
        parts.push(line);
        place(line, row);
      } else if (aligned.from === row) {
        place(gridEl(run.slice(aligned.from, aligned.to + 1), aligned, strophe!, linked), row, aligned.to - aligned.from + 1);
      }
      place(tail, row);
      parts.forEach((el) => el.classList.toggle('linked', linked.has(row)));
    });
    block.append(group);
    i += run.length;
  }
  host.append(poem);
}
