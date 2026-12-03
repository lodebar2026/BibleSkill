/** 红绿对比：前后内容逐字比，只标出真正改了的字，相同部分收短；内容相同返回空串（调用处据此不显示这一条）。 */
import { diffParts, trimSame } from '@bs/core/text-diff';
import { esc } from './dom.js';

export function diffHtml(before: string | null | undefined, after: string | null | undefined, extraClass = ''): string {
  const cls = `diff inline${extraClass ? ` ${extraClass}` : ''}`;
  if (!before && !after) return '';
  if (!before) return `<div class="${cls}"><ins>${esc(after)}</ins></div>`;
  if (!after) return `<div class="${cls}"><del>${esc(before)}</del></div>`;
  const parts = diffParts(before, after);
  if (!parts) return '';
  return `<div class="${cls}">${trimSame(parts).map((part) => (part.kind === 'same' ? `<span>${esc(part.text)}</span>` : `<${part.kind}>${esc(part.text)}</${part.kind}>`)).join('')}</div>`;
}
