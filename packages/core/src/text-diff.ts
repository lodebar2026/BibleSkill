/**
 * 两段文字的行内差异：按词元做最长公共子序列，只把真正不同的地方标成删 / 增，相同的部分原样保留、过长时收成省略号。
 * 词元：连续的字母数字（子句 id、词 id、版本号）算一个，其余（汉字、标点、空格）一个字一个。
 * 纯函数，浏览器端也用（@bs/core/text-diff：改动记录、本轮改动的红绿对比）。
 */

export type DiffPart = { kind: 'same' | 'del' | 'ins'; text: string };

const tokenize = (text: string) => text.match(/\p{Script=Han}|(?:(?!\p{Script=Han})[\p{L}\p{N}_])+|[\s\S]/gu) ?? [];

/** 超过这个规模（词元数乘积）不做逐字比较，整段删、整段增。 */
const MAX_CELLS = 400_000;

/** before 与 after 内容相同时返回 null；否则返回相邻同类已合并的片段，删在增前。 */
export function diffParts(before: string, after: string): DiffPart[] | null {
  if (before === after) {
    return null;
  }
  const a = tokenize(before);
  const b = tokenize(after);
  if (a.length * b.length > MAX_CELLS) {
    return [{ kind: 'del', text: before }, { kind: 'ins', text: after }].filter((part) => part.text !== '') as DiffPart[];
  }
  // lcs[i][j]：a[i..]、b[j..] 的最长公共子序列长度
  const width = b.length + 1;
  const lcs = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      lcs[i * width + j] = a[i] === b[j] ? lcs[(i + 1) * width + j + 1] + 1 : Math.max(lcs[(i + 1) * width + j], lcs[i * width + j + 1]);
    }
  }
  const raw: DiffPart[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      raw.push({ kind: 'same', text: a[i] });
      i += 1;
      j += 1;
    } else if (j >= b.length || (i < a.length && lcs[(i + 1) * width + j] >= lcs[i * width + j + 1])) {
      raw.push({ kind: 'del', text: a[i] });
      i += 1;
    } else {
      raw.push({ kind: 'ins', text: b[j] });
      j += 1;
    }
  }
  // 一段改动里删、增交错时，先列删再列增，读起来是「原文 → 新文」
  const parts: DiffPart[] = [];
  let del = '';
  let ins = '';
  const flush = () => {
    if (del) parts.push({ kind: 'del', text: del });
    if (ins) parts.push({ kind: 'ins', text: ins });
    del = '';
    ins = '';
  };
  for (const part of raw) {
    if (part.kind === 'del') {
      del += part.text;
    } else if (part.kind === 'ins') {
      ins += part.text;
    } else {
      flush();
      const previous = parts.at(-1);
      if (previous?.kind === 'same') {
        previous.text += part.text;
      } else {
        parts.push({ ...part });
      }
    }
  }
  flush();
  return parts;
}

/** 相同的部分只留改动前后各 context 个字，中间收成「…」。 */
export function trimSame(parts: DiffPart[], context = 12): DiffPart[] {
  return parts.map((part, index) => {
    if (part.kind !== 'same') {
      return part;
    }
    const chars = [...part.text];
    const head = index > 0;
    const tail = index < parts.length - 1;
    const keep = (head ? context : 0) + (tail ? context : 0);
    if (chars.length <= keep + 1) {
      return part;
    }
    const text = `${head ? chars.slice(0, context).join('') : ''}…${tail ? chars.slice(-context).join('') : ''}`;
    return { kind: 'same', text };
  });
}
