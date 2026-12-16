/**
 * STEPBible TIPNR（Translators Individualised Proper Names with all References，CC BY）：圣经专名表，供「背景」面板的公开数据。
 *
 * 每条记录以 `$==========PERSON(s)` / `PLACE` / `OTHER` 开头，下一行是主行（tab 分隔），其后是：
 * - `– Named` / `– Greek` / `– Spelled` 等子行：这个人或地方的一种名字写法，含 dStrong（`H3130G«H3130=יוֹסֵף`）与全部出处（英文节号）；
 * - `– Total` 汇总行（不用）；
 * - `@Short=` 一句话简介、`@Article=` 短文（`<ref="Gen.30.22-24">` 链接，`<BR>` 分段）。
 * 人物主行：UniqueName=uStrong、描述、父母（`父 + 母`）、兄弟姐妹、配偶、子女（逗号分隔的 UniqueName）……
 * 地点主行：UniqueName=uStrong、OpenBible 名、建立者、居民、GoogleMap URL（`@纬度,经度,14z`，`@0,0` 为未知）……
 * 只取人物与地点；OTHER（神祇、月份、头衔）不取。
 */
import { bookByStepCode, toBcv } from '@bs/core';
import type { Report } from './stepbible.js';

export type TipnrRelation = 'father' | 'mother' | 'sibling' | 'spouse' | 'child';

export type TipnrEntity = {
  /** UniqueName，如 Joseph@Gen.30.24-Rev（同名的人用首次出处区分）。 */
  id: string;
  kind: 'person' | 'place';
  name: string;
  summary: string;
  /** 短文 HTML：只有 <p> 与经文链接 <a data-bcv="起-止">。 */
  article: string;
  lat: number | null;
  lon: number | null;
  family: Array<{ id: string; relation: TipnrRelation }>;
  strongs: Set<string>;
  refs: Set<number>;
};

const STEP_REF_RE = /^(?:LXX\.)?([1-3]?[A-Z][a-z]+)\.(\d+)\.(\d+)[a-z]?$/;

/** `Gen.30.24`（可带 a/b 后缀）→ bcv；LXX 独有的出处与不认识的书返回 null。 */
export function stepRefToBcv(raw: string): number | null {
  const text = raw.trim();
  if (text.startsWith('LXX.')) return null;
  const match = text.match(STEP_REF_RE);
  if (!match) return null;
  try {
    return toBcv(bookByStepCode(match[1]).id, Number(match[2]), Number(match[3]));
  } catch {
    return null;
  }
}

/** 短文里的 `Gen.30.22-24`、`Gen.30.22-31.2`、`1Ch.2.42,43` → [起, 止]（bcv）。 */
export function stepRangeToBcv(raw: string): [number, number] | null {
  const match = raw.trim().match(/^([1-3]?[A-Z][a-z]+)\.(\d+)\.(\d+)(?:-(?:(\d+)\.)?(\d+))?/);
  if (!match) return null;
  let book: number;
  try {
    book = bookByStepCode(match[1]).id;
  } catch {
    return null;
  }
  const chapter = Number(match[2]);
  const start = toBcv(book, chapter, Number(match[3]));
  const end = match[5] ? toBcv(book, match[4] ? Number(match[4]) : chapter, Number(match[5])) : start;
  return [start, Math.max(start, end)];
}

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** @Article 正文 → 段落 + 经文链接，其余标签丢掉。 */
export function articleHtml(raw: string): string {
  const parts = raw.split(/<br\s*\/?>/i).map((part) => part.trim()).filter(Boolean);
  return parts.map((part) => {
    let out = '';
    let rest = part;
    const refRe = /<ref="([^"]*)">([\s\S]*?)<\/ref>/i;
    for (let match = rest.match(refRe); match; match = rest.match(refRe)) {
      out += escapeHtml(rest.slice(0, match.index).replace(/<[^>]+>/g, ''));
      const span = stepRangeToBcv(match[1]);
      const label = escapeHtml(match[2].replace(/<[^>]+>/g, ''));
      out += span ? `<a data-bcv="${span[0]}-${span[1]}">${label}</a>` : label;
      rest = rest.slice((match.index ?? 0) + match[0].length);
    }
    out += escapeHtml(rest.replace(/<[^>]+>/g, ''));
    return `<p>${out}</p>`;
  }).join('');
}

/** `Israel@Gen.25.26-Rev + Rachel@Gen.29.6-Mat`、`A@x, B@y`、`Mareshah@1Ch.2.42=H4762I` → UniqueName 列表。 */
function uniqueNames(field: string | undefined): string[] {
  return (field ?? '')
    .split(/\s*(?:,|\+)\s*/)
    .map((name) => name.split('=')[0].trim())
    .filter((name) => name.includes('@'));
}

function coordinates(url: string | undefined): { lat: number | null; lon: number | null } {
  const match = (url ?? '').match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
  if (!match) return { lat: null, lon: null };
  const lat = Number(match[1]);
  const lon = Number(match[2]);
  return lat === 0 && lon === 0 ? { lat: null, lon: null } : { lat, lon };
}

export function parseTipnr(text: string, report: Report): TipnrEntity[] {
  const entities: TipnrEntity[] = [];
  let kind: 'person' | 'place' | null = null;
  let current: TipnrEntity | null = null;
  let expectMain = false;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/\t+$/, '');
    if (line.startsWith('$=')) {
      current = null;
      kind = /PERSON/.test(line) ? 'person' : /PLACE/.test(line) ? 'place' : null;
      expectMain = kind !== null;
      continue;
    }
    if (expectMain) {
      expectMain = false;
      const fields = line.split('\t');
      const id = (fields[0] ?? '').split('=')[0].trim();
      if (!kind || !id.includes('@') || /^Uni(?:fied|que)Name/.test(id)) continue;
      const family: TipnrEntity['family'] = [];
      if (kind === 'person') {
        const [father, mother] = (fields[2] ?? '').split('+').map((name) => name.split('=')[0].trim());
        if (father?.includes('@')) family.push({ id: father, relation: 'father' });
        if (mother?.includes('@')) family.push({ id: mother, relation: 'mother' });
        for (const name of uniqueNames(fields[3])) family.push({ id: name, relation: 'sibling' });
        for (const name of uniqueNames(fields[4])) family.push({ id: name, relation: 'spouse' });
        for (const name of uniqueNames(fields[5])) family.push({ id: name, relation: 'child' });
      }
      current = {
        id,
        kind,
        name: id.split('@')[0],
        summary: '',
        article: '',
        ...(kind === 'place' ? coordinates(fields[4]) : { lat: null, lon: null }),
        family,
        strongs: new Set(),
        refs: new Set(),
      };
      entities.push(current);
      continue;
    }
    if (!current) continue;
    if (line.startsWith('– ') && !line.startsWith('– Total')) {
      const fields = line.split('\t');
      const strongAt = fields.findIndex((field) => field.includes('«'));
      if (strongAt < 0) continue;
      const strong = fields[strongAt].split('«')[0].trim();
      if (strong) current.strongs.add(strong);
      // 偶有同章几节写成一项：Num.13.8,16
      const refs = (fields[strongAt + 3] ?? '').split(';').flatMap((ref) => {
        const [head, ...more] = ref.split(',');
        const chapter = head.trim().replace(/\.\d+[a-z]?$/, '');
        return [head, ...more.map((verse) => `${chapter}.${verse.trim()}`)];
      });
      for (const ref of refs) {
        if (!ref.trim() || ref.trim() === 'etc') continue;
        const bcv = stepRefToBcv(ref.replace(/[[\]]/g, ''));
        if (bcv !== null) current.refs.add(bcv);
        else if (!ref.trim().startsWith('LXX.')) report('tipnr-ref', current.id, ref.trim());
      }
    } else if (line.startsWith('@Short=')) {
      current.summary = line.slice('@Short='.length).split('\t')[0].trim();
    } else if (line.startsWith('@Brief=') && !current.summary) {
      current.summary = line.slice('@Brief='.length).split('\t')[0].trim();
    } else if (line.startsWith('@Article=')) {
      current.article = articleHtml(line.slice('@Article='.length).split('\t')[0]);
    }
  }
  return entities;
}
