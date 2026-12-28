/**
 * 从一章的结构图数据里截取几节，作说明页的示例图。数据已经过公开白名单，这里只减不加：
 * 范围外的子句、诗行、词都去掉，指向它们的占位符、逻辑目标、修辞标记也去掉，联的下标重算。
 * 截断后会画错的（上层子句、省略的动词、联的一部分在范围外）直接报错，提示换范围。
 */
import { bcvOfTokenId, type DiagramData } from '@bs/core';

type Poetry = NonNullable<DiagramData['poetry']>;

export function excerptDiagram(data: DiagramData, from: number, to: number): DiagramData {
  const has = (bcv: number) => bcv % 1000 >= from && bcv % 1000 <= to;
  const hasId = (id: string) => has(Number(/^\d+/.exec(id)![0]));
  const fail = (what: string): never => {
    throw new Error(`${data.title} ${from}–${to} 节截断了结构：${what}，换个范围`);
  };
  const verses = data.verses.filter((verse) => has(verse.bcv));
  if (verses.length !== to - from + 1) fail('有的节不存在');
  const last = verses.at(-1)!;
  if (last.through && !has(last.through)) fail('末节与后面的节合译');

  const clauses = data.clauses.filter((clause) => hasId(clause.id)).map((clause) => {
    if (clause.parentId && !hasId(clause.parentId)) fail(`${clause.id} 的上层 ${clause.parentId} 在范围外`);
    if (clause.gapFrom && !hasId(clause.gapFrom)) fail(`${clause.id} 承接的动词在 ${clause.gapFrom}，在范围外`);
    const { logic } = clause;
    const targetIds = logic?.targetIds.filter(hasId) ?? [];
    return {
      ...clause,
      chips: clause.chips.map((chip) => {
        if (!chip.slots) return chip;
        const slots = chip.slots.map((slot) => ({ ...slot, clauseIds: slot.clauseIds.filter(hasId) })).filter((slot) => slot.clauseIds.length > 0);
        return { ...chip, slots };
      }),
      // 关联的句子全在范围外时，只留框头的说明，不画线
      logic: logic && { ...logic, targetIds, line: logic.line && targetIds.length > 0 },
    };
  });

  const poetry = data.poetry && excerptPoetry(data.poetry, has, hasId, fail);
  const used = new Set([
    ...verses.flatMap((verse) => verse.wordIds),
    ...clauses.flatMap((clause) => [clause.fromWordId, ...clause.chips.flatMap((chip) => chip.wordIds), ...clause.targetWordIds]),
  ]);
  const { poetry: _, ...rest } = data;
  return {
    ...rest, verses, clauses, words: Object.fromEntries(Object.entries(data.words).filter(([id]) => used.has(id))),
    ...(poetry && (poetry.colons.length > 0 || poetry.strophes.length > 0 || poetry.quotes.length > 0) ? { poetry } : {}),
  };
}

function excerptPoetry(poetry: Poetry, has: (bcv: number) => boolean, hasId: (id: string) => boolean, fail: (what: string) => never): Poetry {
  const kept = poetry.strophes.flatMap((strophe, index) => {
    const inside = strophe.members.filter(hasId).length;
    if (inside > 0 && inside < strophe.members.length) fail(`联 ${strophe.members.join('、')} 只有一部分在范围内`);
    return inside > 0 ? [index] : [];
  });
  const colons = poetry.colons.filter((colon) => has(colon.bcv)).map((colon) => {
    const outside = colon.chips.find((chip) => !hasId(chip.clauseId));
    if (outside) fail(`诗行 ${colon.id} 里有 ${outside.clauseId} 的词，在范围外`);
    return { ...colon, strophe: colon.strophe === null ? null : kept.indexOf(colon.strophe) };
  });
  const wordInside = (id: string) => has(bcvOfTokenId(id));
  return {
    colons,
    strophes: kept.map((index) => poetry.strophes[index]),
    stanzas: poetry.stanzas.filter((stanza) => hasId(stanza.first)).map((stanza) => (hasId(stanza.last) ? stanza : { ...stanza, last: colons.at(-1)!.id })),
    // 前后呼应的手法只剩一处时没有意义
    devices: poetry.devices.flatMap((device) => {
      const wordIds = device.wordIds.filter((ids) => ids.every(wordInside));
      return wordIds.length > (device.wordIds.length > 1 ? 1 : 0) ? [{ ...device, wordIds }] : [];
    }),
    chiasms: poetry.chiasms.filter((chiasm) => chiasm.elements.every((element) => element.memberIds.every(hasId) && element.wordIds.every(wordInside))),
    quotes: poetry.quotes.map((quote) => ({ ...quote, clauseIds: quote.clauseIds.filter(hasId) })).filter((quote) => quote.clauseIds.length > 0),
    acrostic: Object.fromEntries(Object.entries(poetry.acrostic).filter(([bcv]) => has(Number(bcv)))),
  };
}
