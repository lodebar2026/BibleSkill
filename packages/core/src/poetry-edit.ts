/**
 * 结构图编辑器里改诗行与联的纯函数（studio 的 PoetryOp）：分诗行、建联、标语义、加删对应、诗节。
 * 分行改了，同一节后面诗行的编号跟着挪，联、诗节、长段交错里引用的诗行 id 一起改；对应按词记，不受影响。
 * 结果再走 MCP 提交的同一套校验（checkPoetryContent）。
 */
import { colonId, parseColonId, parseMemberRange, type PoetryContent, type PoetryLink, type StropheKind } from './poetry-schema.js';

export type PoetryOp =
  /** 在这个词后分诗行；已是断点就取消（与下一行合并）。 */
  | { kind: 'toggleBreak'; wordId: string }
  /** 这几行（或子句）成一联：与它们重叠的旧联拆掉，旧联里两端都还在新联里的对应保留。 */
  | { kind: 'setStrophe'; members: string[] }
  | { kind: 'removeStrophe'; member: string }
  /** 联的语义标签；null 去掉。 */
  | { kind: 'setStropheKind'; member: string; stropheKind: StropheKind | null }
  /** 加一组对应（同一对 a、b 已有时替换）。 */
  | { kind: 'addLink'; member: string; link: PoetryLink }
  | { kind: 'removeLink'; member: string; a: string; b: string }
  /** 诗节：从 first 到 last（诗行或子句 id），title 可空；同一个 first 已有时替换。 */
  | { kind: 'setStanza'; first: string; last: string; title: string | null }
  | { kind: 'removeStanza'; first: string };

/** 词所在的诗行（不看是否在诗的范围内）：节内在它之前有几个断点。 */
function colonOfWord(content: PoetryContent, wordId: string): string {
  const bcv = Number(wordId.slice(1, 9));
  return colonId(bcv, 1 + content.breaks.filter((id) => Number(id.slice(1, 9)) === bcv && id < wordId).length);
}

const clone = (content: PoetryContent): PoetryContent => JSON.parse(JSON.stringify(content)) as PoetryContent;

function stropheOf(content: PoetryContent, member: string): number {
  const index = content.strophes.findIndex((strophe) => strophe.members.includes(member));
  if (index < 0) {
    throw new Error(`${member} 不在任何联里`);
  }
  return index;
}

/** 诗行 id 改号（分行、并行后），并对所有引用诗行的地方去重。 */
function renumber(content: PoetryContent, map: (id: string) => string): PoetryContent {
  const range = (value: string) => {
    if (/^[on]\d/.test(value)) {
      return value;
    }
    const [first, last] = parseMemberRange(value);
    return first === last ? map(first) : `${map(first)}-${map(last)}`;
  };
  return {
    ...content,
    strophes: content.strophes.map((strophe) => ({ ...strophe, members: [...new Set(strophe.members.map(map))] })),
    stanzas: content.stanzas.map((stanza) => ({ ...stanza, first: map(stanza.first), last: map(stanza.last) })),
    chiasms: content.chiasms.map((chiasm) => ({ ...chiasm, elements: chiasm.elements.map((element) => ({ ...element, range: range(element.range) })) })),
  };
}

/**
 * 分行或并行。verseWords 是这一节的词（按先后）：节末不能当断点（节末本来就断）。
 * 诗行号按「节内在这个词之前有几个断点」算，诗从节中开始时同样适用。
 */
export function toggleBreak(content: PoetryContent, wordId: string, verseWords: string[]): PoetryContent {
  if (verseWords.at(-1) === wordId) {
    throw new Error('节末本来就分行，不用标');
  }
  if (!verseWords.includes(wordId)) {
    throw new Error(`${wordId} 不在这一节里`);
  }
  const bcv = Number(wordId.slice(1, 9));
  const before = content.breaks.filter((id) => Number(id.slice(1, 9)) === bcv && id < wordId).length;
  // 词所在的行号（从 1 起）
  const line = before + 1;
  const removing = content.breaks.includes(wordId);
  const next = clone(content);
  next.breaks = removing ? next.breaks.filter((id) => id !== wordId) : [...next.breaks, wordId].sort();
  return renumber(next, (id) => {
    const colon = parseColonId(id);
    if (!colon || colon.bcv !== bcv) {
      return id;
    }
    if (removing) {
      // 这一行与下一行合并：后面的都往前挪一号
      return colon.index > line ? colonId(bcv, colon.index - 1) : id;
    }
    return colon.index > line ? colonId(bcv, colon.index + 1) : id;
  });
}

export function applyPoetryOp(content: PoetryContent, op: Exclude<PoetryOp, { kind: 'toggleBreak' }>): PoetryContent {
  const next = clone(content);
  switch (op.kind) {
    case 'setStrophe': {
      if (op.members.length === 0) {
        throw new Error('联至少要有一行');
      }
      const members = [...new Set(op.members)];
      const overlapping = next.strophes.filter((strophe) => strophe.members.some((id) => members.includes(id)));
      // 成员是诗行时，只留两端都还在新联里的对应；成员是子句的照留（由校验把关）
      const inside = (range: string) => !parseColonId(members[0]) || members.includes(colonOfWord(next, range.split('-')[0]));
      const kept = overlapping.flatMap((strophe) => strophe.links).filter((link) => inside(link.a) && inside(link.b));
      next.strophes = next.strophes.filter((strophe) => !overlapping.includes(strophe));
      const kind = overlapping.length === 1 ? overlapping[0].kind : undefined;
      // 引子在首行开头：首行没变就照留
      const intro = overlapping.find((strophe) => strophe.members[0] === members[0])?.intro;
      next.strophes.push({ members, links: kept, ...(intro ? { intro } : {}), ...(kind ? { kind } : {}) });
      next.strophes.sort((a, b) => a.members[0].localeCompare(b.members[0], undefined, { numeric: true }));
      return next;
    }
    case 'removeStrophe':
      next.strophes.splice(stropheOf(next, op.member), 1);
      return next;
    case 'setStropheKind': {
      const strophe = next.strophes[stropheOf(next, op.member)];
      if (op.stropheKind) {
        strophe.kind = op.stropheKind;
      } else {
        delete strophe.kind;
      }
      return next;
    }
    case 'addLink': {
      const strophe = next.strophes[stropheOf(next, op.member)];
      strophe.links = [...strophe.links.filter((link) => !(link.a === op.link.a && link.b === op.link.b)), op.link]
        .sort((x, y) => x.a.localeCompare(y.a) || x.b.localeCompare(y.b));
      return next;
    }
    case 'removeLink': {
      const strophe = next.strophes[stropheOf(next, op.member)];
      const before = strophe.links.length;
      strophe.links = strophe.links.filter((link) => !(link.a === op.a && link.b === op.b));
      if (strophe.links.length === before) {
        throw new Error('没有这组对应');
      }
      return next;
    }
    case 'setStanza':
      next.stanzas = [...next.stanzas.filter((stanza) => stanza.first !== op.first), { first: op.first, last: op.last, ...(op.title ? { title: op.title } : {}) }]
        .sort((a, b) => a.first.localeCompare(b.first, undefined, { numeric: true }));
      return next;
    case 'removeStanza':
      next.stanzas = next.stanzas.filter((stanza) => stanza.first !== op.first);
      return next;
  }
}
