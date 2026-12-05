/**
 * 扩展给的带格式正文（语法书、词典的 HTML）：
 * - sanitize：只留排版用的标签与属性（样式、语言、方向、链接），去掉脚本、事件与外部资源，可以直接放进页面。
 * - highlightRefs：把文字里的本节「章:节」包成 <mark>。
 * - toMarked / fromMarked：翻译时保留格式。标签换成编号占位符（⟦3⟧…⟦/3⟧，空元素 ⟦4/⟧）交给模型，
 *   译文按编号还原回原来的标签（斜体、经文出处、原文字体、链接都在）；占位符对不上时还原失败，调用方退回纯文本。
 */

const TAGS = new Set(['p', 'div', 'span', 'b', 'i', 'em', 'strong', 'u', 's', 'sup', 'sub', 'br', 'a', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tr', 'td', 'th',
  'blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'small', 'hr', 'mark']);
const ATTRS = new Set(['style', 'lang', 'dir', 'class', 'title', 'href', 'colspan', 'rowspan']);
const VOID = new Set(['br', 'hr']);

function clean(node: Node, doc: Document): Node | null {
  if (node.nodeType === Node.TEXT_NODE) return doc.createTextNode(node.textContent ?? '');
  if (node.nodeType !== Node.ELEMENT_NODE) return null;
  const source = node as Element;
  const tag = source.tagName.toLowerCase();
  const children = [...source.childNodes].map((child) => clean(child, doc)).filter((child): child is Node => child !== null);
  if (!TAGS.has(tag)) {
    // 不认的标签（script、style、img……）：脚本与样式整个丢掉，其余只留里面的内容
    if (tag === 'script' || tag === 'style' || tag === 'iframe' || tag === 'object') return null;
    const fragment = doc.createDocumentFragment();
    fragment.append(...children);
    return fragment;
  }
  const element = doc.createElement(tag);
  for (const { name, value } of [...source.attributes]) {
    if (!ATTRS.has(name)) continue;
    if (name === 'style' && /url\(|expression|@import/i.test(value)) continue;
    if (name === 'href') {
      if (!/^https?:\/\//i.test(value)) continue;
      element.setAttribute('target', '_blank');
      element.setAttribute('rel', 'noopener noreferrer');
    }
    element.setAttribute(name, value);
  }
  element.append(...children);
  return element;
}

/** 清理后的内容，放在一个 div 里（还没挂到页面上）。 */
export function sanitize(html: string): HTMLDivElement {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  const root = document.createElement('div');
  root.append(...[...parsed.body.childNodes].map((child) => clean(child, document)).filter((child): child is Node => child !== null));
  return root;
}

/** 正文的段落块：剥掉只包一层的外壳 div，取剩下的子元素（GKC 的每段、每个小节字母各是一块）。 */
export function blocksOf(root: Element): Element[] {
  let current = root;
  while (current.children.length === 1 && current.firstElementChild!.tagName === 'DIV') current = current.firstElementChild!;
  return [...current.children];
}

export function highlightRefs(root: Element, pattern: RegExp): void {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node as Text);
  for (const node of nodes) {
    const text = node.textContent ?? '';
    pattern.lastIndex = 0;
    if (!pattern.test(text)) continue;
    pattern.lastIndex = 0;
    const fragment = document.createDocumentFragment();
    let last = 0;
    for (const match of text.matchAll(pattern)) {
      fragment.append(text.slice(last, match.index), Object.assign(document.createElement('mark'), { textContent: match[0] }));
      last = match.index! + match[0].length;
    }
    fragment.append(text.slice(last));
    node.replaceWith(fragment);
  }
}

const MARK = /⟦(\/?)(\d+)(\/?)⟧/g;

/** 带格式的内容转成带占位符的文字；restore 把（翻译后的）文字还原成 HTML，占位符对不上时返回 null。 */
export function toMarked(root: Element): { text: string; restore: (text: string) => string | null } {
  const shells: Element[] = [];
  const walk = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return (node.textContent ?? '').replace(/⟦|⟧/g, '');
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    const element = node as Element;
    const id = shells.push(element.cloneNode(false) as Element) - 1;
    if (VOID.has(element.tagName.toLowerCase())) return `⟦${id}/⟧`;
    return `⟦${id}⟧${[...element.childNodes].map(walk).join('')}⟦/${id}⟧`;
  };
  const text = [...root.childNodes].map(walk).join('');
  const restore = (translated: string): string | null => {
    const out = document.createElement('div');
    const stack: Array<{ id: number; element: Element }> = [];
    const parent = () => stack.at(-1)?.element ?? out;
    let last = 0;
    for (const match of translated.matchAll(MARK)) {
      parent().append(translated.slice(last, match.index));
      last = match.index! + match[0].length;
      const id = Number(match[2]);
      const shell = shells[id];
      if (!shell) return null;
      if (match[3]) {
        parent().append(shell.cloneNode(false));
      } else if (match[1]) {
        if (stack.at(-1)?.id !== id) return null;
        stack.pop();
      } else {
        const element = shell.cloneNode(false) as Element;
        parent().append(element);
        stack.push({ id, element });
      }
    }
    if (stack.length > 0) return null;
    out.append(translated.slice(last));
    return out.innerHTML;
  };
  return { text, restore };
}

/** 还原失败时的退路：去掉占位符的纯文字。 */
export const stripMarks = (text: string) => text.replace(MARK, '');
