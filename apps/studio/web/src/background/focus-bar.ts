/** 焦点标签「焦点：约瑟 ×」：地图栏与「背景」页顶部各一个，点 × 或按 Esc 取消焦点。 */
import { esc } from '../dom.js';
import { bg, onBg } from './store.js';

const KIND_NAMES = { place: '地点', person: '人物', event: '事件' } as const;

export function mountFocusBar(host: HTMLElement): void {
  const render = () => {
    const found = bg.focus ? bg.find(bg.focus) : undefined;
    host.hidden = !found;
    if (!found) return host.replaceChildren();
    host.innerHTML = `<span class="muted small">焦点</span><span class="bg-focus-chip bg-k-${found.kind}" title="${KIND_NAMES[found.kind]}">${esc(bg.name(bg.focus!))}`
      + '<button type="button" class="link" aria-label="取消焦点（Esc）" title="取消焦点（Esc）">×</button></span>';
    host.querySelector('button')!.addEventListener('click', () => bg.setFocus(null));
  };
  onBg((what) => { if (what === 'focus' || what === 'data') render(); });
  render();
}
