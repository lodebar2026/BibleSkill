/**
 * 诗行视图：旧约诗按诗行排，每行一排成分块，行尾是这一行的中文。
 * 同一个联里，格局是同序的按列对齐（a 在 a′ 上面），交错的不强行对齐，由 links.ts 画交叉细线；承前省略的成分画虚线占位。
 */
import type { DiagramColon, DiagramPoetry, DiagramStrophe } from '@bs/core';
import { wordEl } from '../box.js';
import { esc, zh } from '../dom.js';
import { D, ROLE_ZH, byId } from '../model.js';

type Colon = DiagramColon;
type Chip = Colon['chips'][number];

const LETTERS = 'abcdefghijklmnopqrstuvwxyz';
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

/**
 * 一行的成分块按格局字母分格。按列对齐时，没有字母的成分（连词、没有对应的状语等）并进后面那个有字母的格子，
 * 行尾的并进前一格，原文语序不变；不对齐时只有连词并进后一格。
 */
function cells(colon: Colon, grid = false): Array<{ letter: string | null; chips: Chip[] }> {
  const result: Array<{ letter: string | null; chips: Chip[] }> = [];
  let pending: Chip[] = [];
  for (const chip of colon.chips) {
    if (!chip.label && (grid || chip.role === 'conj')) {
      pending.push(chip);
      continue;
    }
    const letter = base(chip.label);
    const last = result.at(-1);
    // 一段对应跨两个成分块（תֻכּוּ עוֹד）：同字母的紧挨着时并在一格
    if (letter && last?.letter === letter && pending.length === 0) {
      last.chips.push(chip);
      continue;
    }
    result.push({ letter, chips: [...pending, chip] });
    pending = [];
  }
  if (pending.length > 0) {
    const last = result.at(-1);
    if (grid && last) {
      last.chips.push(...pending);
    } else {
      result.push({ letter: null, chips: pending });
    }
  }
  return result;
}

/**
 * 按列对齐：成员是诗行、至少有一行与首行比得出同序、没有交错。列按首行的格子定，所以比不出顺序的（拿 2:6 a // a′ // b′）、
 * 只在后几行之间同序的（拿 2:3 a // a′ b // a″ b′）不对齐：没字母的成分并进有字母的格子后，首行整行挤进一列，后几行被推开、中间大段空白。
 */
function aligned(strophe: DiagramStrophe): boolean {
  const orders = strophe.orders.slice(1);
  return strophe.unit === 'colon' && strophe.members.length > 1 && strophe.chains.length > 0
    && orders.some((order, i) => order === '同序' && strophe.orderBases[i + 1] === 0)
    && orders.every((order) => order !== '交错' && order !== '部分交错');
}

function colonRow(colon: Colon, strophe: DiagramStrophe | null, grid: { columns: string[] } | null): HTMLElement[] {
  const row: HTMLElement[] = [];
  const member = colon.member ?? 0;
  const head = document.createElement('div');
  head.className = 'cn';
  head.dataset.colon = colon.id;
  head.innerHTML = `${esc(colonNo(colon))}${colon.acrostic ? `<span class="acr" title="离合字母">${esc(colon.acrostic)}</span>` : ''}${colon.gender && colon.gender !== 'mixed' ? `<span class="gd" title="这一行的名词都是${colon.gender === 'm' ? '阳性' : '阴性'}">${colon.gender === 'm' ? '♂' : '♀'}</span>` : ''}`;
  const gaps = strophe?.gaps[member] ?? [];
  const gapLabel = (letter: string) => strophe?.gapLabels[member]?.[gaps.indexOf(letter)] ?? letter;
  if (grid) {
    head.style.gridRow = String(member + 2);
    head.style.gridColumn = '1';
    row.push(head);
    const used = new Set<number>();
    let extra = grid.columns.length;
    for (const cell of cells(colon, true)) {
      const at = cell.letter ? grid.columns.indexOf(cell.letter) : -1;
      const column = at >= 0 && !used.has(at) ? at : extra++;
      used.add(column);
      row.push(cellEl(cell.chips, colon, member, column + 2));
    }
    for (const letter of gaps) {
      const at = grid.columns.indexOf(letter);
      if (at >= 0 && !used.has(at)) {
        const el = ghostEl(letter, gapLabel(letter));
        el.style.gridRow = String(member + 2);
        el.style.gridColumn = String(at + 2);
        row.push(el);
      }
    }
    const tail = tailEl(colon);
    tail.style.gridRow = String(member + 2);
    tail.style.gridColumn = String(Math.max(extra, grid.columns.length) + 2);
    row.push(tail);
    return row;
  }
  const line = document.createElement('div');
  line.className = `colon${member > 0 ? ' later' : ''}`;
  line.dataset.colon = colon.id;
  line.append(head);
  const chips = document.createElement('div');
  chips.className = 'cchips';
  const ordered = cells(colon);
  // 省略的成分按首行字母的位置插进去
  for (const letter of gaps) {
    const index = ordered.findIndex((cell) => cell.letter !== null && cell.letter > letter);
    ordered.splice(index < 0 ? ordered.length : index, 0, { letter: `∅${letter}`, chips: [] });
  }
  for (const cell of ordered) {
    chips.append(cell.letter?.startsWith('∅') ? ghostEl(cell.letter.slice(1), gapLabel(cell.letter.slice(1))) : cellEl(cell.chips, colon, member, null));
  }
  line.append(chips, tailEl(colon));
  row.push(line);
  return row;
}

function cellEl(chips: Chip[], colon: Colon, member: number, column: number | null): HTMLElement {
  const cell = document.createElement('div');
  cell.className = 'ccell';
  cell.dataset.colon = colon.id;
  if (column !== null) {
    cell.style.gridRow = String(member + 2);
    cell.style.gridColumn = String(column);
  }
  chips.forEach((chip) => cell.append(chipEl(chip, colon.strophe)));
  return cell;
}

function tailEl(colon: Colon): HTMLElement {
  const tail = document.createElement('div');
  tail.className = 'ctail';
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
  const block = document.createElement('div');
  block.className = 'poem';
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
    const grid = strophe && aligned(strophe)
      ? { columns: [...new Set(run.flatMap((item) => cells(item).map((cell) => cell.letter)).filter((letter): letter is string => !!letter))].sort((a, b) => LETTERS.indexOf(a) - LETTERS.indexOf(b)) }
      : null;
    if (grid) {
      group.classList.add('aligned');
    }
    for (const item of run) {
      const rows = colonRow(item, strophe, grid);
      const tags = chiasmTags.get(item.id);
      if (tags) {
        rows[0].insertAdjacentHTML('beforeend', tags.map((tag) => `<span class="chi" title="长段交错">${esc(tag.split(':')[1])}</span>`).join(''));
      }
      group.append(...rows);
    }
    block.append(group);
    i += run.length;
  }
  host.append(block);
}
