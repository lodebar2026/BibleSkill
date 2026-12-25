/** 页面骨架：各图共用这份脚本，只有数据各自内嵌。骨架在 skeleton.html，旧约、新约各自的按钮与图例用 data-if 标出。 */
import { $, $$, esc, scope } from './dom.js';
import { D, view } from './model.js';
import skeleton from './skeleton.html';

/** data-if 里的条件都成立才留下：ot、nt、narrative、poem（有诗行）、rhetoric（有联）、public（公开网站），前加 ! 取反。 */
function holds(condition: string): boolean {
  const flags: Record<string, boolean> = { ot: D.isOT, nt: !D.isOT, narrative: Boolean(D.narrative), poem: (D.poetry?.colons.length ?? 0) > 0, rhetoric: (D.poetry?.strophes.length ?? 0) > 0, public: Boolean(view.public) };
  return condition.split(/\s+/).every((flag) => (flag.startsWith('!') ? !flags[flag.slice(1)] : flags[flag]));
}

export function renderSkeleton(subtitle: string): void {
  const values: Record<string, string> = { title: esc(D.title), subtitle: esc(subtitle || '结构以子句分析为准') };
  const host = scope as HTMLElement;
  host.classList.add('bs-diagram');
  host.insertAdjacentHTML('afterbegin', skeleton.replace(/\{\{(\w+)\}\}/g, (_, key: string) => values[key]));
  for (const el of $$('[data-if]')) {
    if (holds(el.dataset.if!)) {
      el.removeAttribute('data-if');
    } else {
      el.remove();
    }
  }
  if (D.isOT) {
    $('#canvas').dir = 'rtl';
  }
  host.classList.toggle('ot', D.isOT);
}
