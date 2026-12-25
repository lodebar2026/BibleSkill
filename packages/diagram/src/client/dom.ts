/** 页面脚本共用的 DOM 小工具。 */

/** 图挂在哪个元素里（静态页是 body，编辑器里是中间区的 div）；`$` / `$$` 默认只在这里面找。 */
export let scope: ParentNode = document;
/** 挂在 window / document 上的监听都带这个 signal，拆图时一起撤掉。 */
export let signal: AbortSignal | undefined;
export function setScope(root: ParentNode, abort?: AbortSignal): void {
  scope = root;
  signal = abort;
}

export const $ = <T extends Element = HTMLElement>(selector: string, root: ParentNode = scope) => root.querySelector(selector) as T;
export const $$ = <T extends Element = HTMLElement>(selector: string, root: ParentNode = scope) => [...root.querySelectorAll(selector)] as T[];
export const esc = (value: unknown) => String(value ?? '').replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]!);
/** 文字里的希腊文、希伯来文换原文字体。 */
export const orig = (value: string) => esc(value).replace(/[Ͱ-Ͽἀ-῿֐-׿][Ͱ-Ͽἀ-῿֐-׿̀-ͯʼ’᾽ ]*/g, (run) => `<span class="o">${run}</span>`);
type ZhPart = { text: string; added?: true; note?: string; aside?: true; wordNote?: string; wordSource?: string; marker?: true; brief?: string; row?: string; at?: number; w?: string; g?: string; gk?: string };

/** 一段译文：补词加点状下划线；有词级对照的包一层 data-w / data-g；节译文的片段外包一层记出处的 span；页首段落里有说明的译法加下划线（data-note 存说明，悬停、点击弹出），句末注标是上标「注」。 */
function zhPart(part: ZhPart): string {
  if (part.marker) {
    return `<sup class="nm" data-note="${esc(part.note ?? '')}">注</sup>`;
  }
  // 短注的括号由样式画（::after），不进 textContent：复制、引用译文时不带，定位也不受影响
  if (part.brief) {
    return `<span class="brief" data-brief="${esc(part.brief)}"></span>`;
  }
  const text = part.added ? `<span class="added" title="${esc(part.note ? `补词：${part.note}` : '补词：原文没有，译者补出')}">${esc(part.text)}</span>`
    : part.aside ? `<span class="aside">${esc(part.text)}</span>` : esc(part.text);
  // 词级对照：data-w 是这段中文译的原文词 id，data-g 是由哪些词的语法带出（复数「们」等），悬停时与原文词互相加亮（pop.ts）
  const aligned = part.w || part.g
    ? `<span class="zw"${part.w ? ` data-w="${esc(part.w)}"` : ''}${part.g ? ` data-g="${esc(part.g)}" data-gk="${esc(part.gk ?? '')}" title="${esc(`语法：${part.gk ?? ''}`)}"` : ''}>${text}</span>` : text;
  const noted = part.wordNote ? `<span class="wn" data-note="${esc(part.wordNote)}" data-source="${esc(part.wordSource ?? '')}">${aligned}</span>` : aligned;
  // 节译文的片段记着出自哪一行、行内从哪起（编辑器对照阅读里选中译文改译时用）
  return part.row ? `<span data-row="${esc(part.row)}" data-at="${part.at ?? 0}">${noted}</span>` : noted;
}

/** 译文：补词段加点状下划线，悬停看补词说明；旧图的数据里译文还是纯字符串。 */
export const zh = (value: string | ZhPart[]) => typeof value === 'string' ? esc(value) : value.map(zhPart).join('');
export const punct = (after: string) => after.trim();
export const SVG = 'http://www.w3.org/2000/svg';

/** 读型：小字「读」；写型：词后灰字「写 …」（不加元音，是抄本的写法）。页首原文、结构图、诗行视图共用。 */
export function qereMarks(word: { qere?: true | 'end'; ketiv?: string }): string {
  return `${word.qere === 'end' ? '<span class="qb" title="读型（Qere）：按马所拉的读法读">读</span>' : ''}`
    + `${word.ketiv ? `<span class="kt o" title="写型（Ketiv）：抄本的写法${word.qere ? '' : '，写而不读'}">${esc(word.ketiv)}<span class="qb">写</span></span>` : ''}`;
}
