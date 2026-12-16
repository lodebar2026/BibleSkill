/**
 * 「背景」页的事件：树状，从大到小（族长时期 › 约瑟的一生 › … › 兄弟们第一次去埃及），每项写标题、年代与起止经文。
 * 包含选中节的事件加边线；点击设为焦点并展开：描述、相关人物与地点（点了改设焦点）、起止经文（点了跳到经文）。
 */
import type { BgEvent } from '@bs/core/background';
import { esc } from '../dom.js';
import { cleanHtml, entityChip, spanLabel } from './html.js';
import { bg } from './store.js';

function item(event: BgEvent, children: Map<string, BgEvent[]>): string {
  const open = bg.focus === event.id;
  const cls = ['bg-ev', bg.inSelected(event.id) ? 'sel' : '', bg.isRelated(event.id) ? '' : 'dim', open ? 'open' : '', bg.hover === event.id ? 'hover' : ''].filter(Boolean).join(' ');
  const span = event.refs[0];
  const head = `<div class="bg-ev-head" data-ent="${esc(event.id)}"><span class="bg-ev-title">${esc(event.title)}</span>`
    + `${event.date ? `<span class="tag">${esc(event.date.label || String(event.date.start))}</span>` : ''}`
    + `${span ? `<span class="muted small">${esc(spanLabel(span))}</span>` : ''}</div>`;
  const body = open ? `<div class="bg-ev-body" data-ent-owner="${esc(event.id)}">${cleanHtml(event.description)}`
    + (event.personIds.length ? `<div class="bg-row"><span class="muted small">人物</span>${event.personIds.map(entityChip).join('')}</div>` : '')
    + (event.placeIds.length ? `<div class="bg-row"><span class="muted small">地点</span>${event.placeIds.map(entityChip).join('')}</div>` : '')
    + (event.refs.length ? `<div class="bg-row"><span class="muted small">经文</span>${event.refs.map((ref) => `<button type="button" class="bg-vchip" data-jump="${ref.start}">${esc(spanLabel(ref))}</button>`).join('')}</div>` : '')
    + '</div>' : '';
  const kids = children.get(event.id) ?? [];
  return `<li class="${cls}" data-item="${esc(event.id)}">${head}${body}${kids.length ? `<ul>${kids.map((kid) => item(kid, children)).join('')}</ul>` : ''}</li>`;
}

export function eventsHtml(): string {
  const result = bg.result;
  if (!result) return '';
  if (result.source !== 'ext') return '<p class="muted small">事件需要扩展数据（公开数据没有事件）。</p>';
  if (!result.events.length) return '<p class="muted small">本段没有标注的事件。</p>';
  const ids = new Set(result.events.map((event) => event.id));
  const byStart = (a: BgEvent, b: BgEvent) => (a.refs[0]?.start ?? 0) - (b.refs[0]?.start ?? 0) || (b.refs[0]?.end ?? 0) - (a.refs[0]?.end ?? 0);
  const children = new Map<string, BgEvent[]>();
  for (const event of result.events) {
    if (!event.parentId || !ids.has(event.parentId)) continue;
    children.set(event.parentId, [...(children.get(event.parentId) ?? []), event].sort(byStart));
  }
  const roots = result.events.filter((event) => !event.parentId || !ids.has(event.parentId)).sort(byStart);
  return `<ul class="bg-tree">${roots.map((root) => item(root, children)).join('')}</ul>`;
}

