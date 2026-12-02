/**
 * 诗行视图的右键菜单：在词后分行、与另一行的成分对应、删去对应、与下一行成联、拆联、联的语义标签、诗节。
 * 对应以成分块为单位（整块对整块）；要细到词或标补偿成分，在「对话」里让模型改。
 */
import type { PoetryLink, Strophe } from '@bs/core';
import { STROPHE_KIND_LABELS, WORD_PAIR_LABELS, type StropheKind, type WordPairKind } from '@bs/core/poetry-schema';
import { toast } from './dom.js';
import { edit } from './edit.js';
import { pick } from './diagram.js';
import { showMenu, type Item } from './menu.js';
import { state } from './state.js';

export type PoemTarget = { colonId: string; wordId?: string; chipWords?: string[] };

const poetryOf = (colonId: string) => state.chapterOf(colonId)?.poetry;
const rangeOf = (words: string[]) => (words.length > 1 ? `${words[0]}-${words.at(-1)}` : words[0]);
const inRange = (range: string, wordId: string) => {
  const [first, last = first] = range.split('-');
  return wordId >= first && wordId <= last;
};
const stropheOf = (colonId: string): Strophe | undefined => poetryOf(colonId)?.strophes.find((strophe) => strophe.members.includes(colonId));
const colonNo = (id: string) => {
  const [bcv, n] = id.split('.');
  return `${Number(bcv) % 1000}.${n}`;
};

/** 下一行：同一节的下一行，没有就下一节的第 1 行（不存在时校验会拒绝）。 */
function nextColon(id: string): string {
  const all = [...document.querySelectorAll<HTMLElement>('#diagram .poem .cn[data-colon]')].map((el) => el.dataset.colon!);
  return all[all.indexOf(id) + 1] ?? id;
}

/** 先让两行在同一联里（不在时合成一联），再加对应。 */
async function link(from: PoemTarget, at: { x: number; y: number }): Promise<void> {
  const target = await pick('word', '点另一行里与它对应的成分（Esc 取消）');
  if (!target?.wordId || !target.colonId || !target.chipWords) return;
  if (target.colonId === from.colonId) {
    toast('对应要在两行之间', 'error');
    return;
  }
  const other: PoemTarget = { colonId: target.colonId, chipWords: target.chipWords };
  const [a, b] = [from, other].sort((x, y) => x.chipWords![0].localeCompare(y.chipWords![0]));
  const choose = (kind: WordPairKind) => async () => {
    const strophe = stropheOf(a.colonId);
    if (!strophe || !strophe.members.includes(b.colonId)) {
      const members = [...new Set([...(strophe?.members ?? [a.colonId]), ...(stropheOf(b.colonId)?.members ?? [b.colonId])])];
      if (!await edit('poetry', a.colonId, { kind: 'setStrophe', members })) return;
    }
    const value: PoetryLink = { a: rangeOf(a.chipWords!), b: rangeOf(b.chipWords!), kind };
    await edit('poetry', a.colonId, { kind: 'addLink', member: a.colonId, link: value });
  };
  showMenu(at, Object.entries(WORD_PAIR_LABELS).map(([kind, label]) => ({ label: `${label}`, run: choose(kind as WordPairKind) })));
}

function kindMenu(colonId: string, at: { x: number; y: number }): void {
  const set = (stropheKind: StropheKind | null) => () => edit('poetry', colonId, { kind: 'setStropheKind', member: colonId, stropheKind });
  showMenu(at, [
    ...Object.entries(STROPHE_KIND_LABELS).map(([kind, label]) => ({ label, run: set(kind as StropheKind) })),
    'sep',
    { label: '去掉标签', run: set(null) },
  ]);
}

async function stanza(colonId: string): Promise<void> {
  const end = await pick('word', '点这一诗节最后一行里的任一个词（Esc 取消）');
  if (!end?.colonId) return;
  await edit('poetry', colonId, { kind: 'setStanza', first: colonId, last: end.colonId, title: null });
}

export function openPoemMenu(at: { x: number; y: number }, target: PoemTarget): void {
  const poetry = poetryOf(target.colonId);
  if (!poetry) return;
  const { colonId, wordId, chipWords } = target;
  const strophe = stropheOf(colonId);
  const list: Item[] = [];
  if (wordId) {
    list.push({
      label: poetry.breaks.includes(wordId) ? '取消这个词后的分行' : '在这个词后分诗行',
      run: () => edit('poetry', colonId, { kind: 'toggleBreak', wordId }),
      hint: '同一节后面诗行的编号跟着改，联与诗节一起更新；这一节的译文要按新的诗行分行',
    });
  }
  if (chipWords) {
    list.push({ label: '与另一行的成分对应…', run: () => link(target, at), hint: '整块对整块；点另一行的成分后选词对类型' });
    const links = (strophe?.links ?? []).filter((item) => chipWords.some((id) => inRange(item.a, id) || inRange(item.b, id)));
    for (const item of links) {
      list.push({ label: `删去对应（${WORD_PAIR_LABELS[item.kind]}）`, run: () => edit('poetry', colonId, { kind: 'removeLink', member: colonId, a: item.a, b: item.b }) });
    }
  }
  list.push('sep');
  const next = nextColon(colonId);
  if (next !== colonId && !strophe?.members.includes(next)) {
    list.push({
      label: `与下一行（${colonNo(next)}）成联`,
      run: () => edit('poetry', colonId, { kind: 'setStrophe', members: [...new Set([...(strophe?.members ?? [colonId]), ...(stropheOf(next)?.members ?? [next])])] }),
    });
  }
  if (strophe) {
    list.push(
      { label: '联的语义标签…', run: () => kindMenu(colonId, at) },
      { label: '拆开这个联', run: () => edit('poetry', colonId, { kind: 'removeStrophe', member: colonId }), hint: '联里的对应一起删去' },
    );
  }
  const stanzaHere = poetry.stanzas.find((item) => item.first === colonId);
  list.push(stanzaHere
    ? { label: '取消从这一行起的诗节', run: () => edit('poetry', colonId, { kind: 'removeStanza', first: colonId }) }
    : { label: '从这一行起设诗节…', run: () => stanza(colonId), hint: '再点诗节最后一行；小标题在「对话」里让模型写' });
  showMenu(at, list);
}
