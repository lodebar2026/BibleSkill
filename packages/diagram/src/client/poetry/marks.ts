/**
 * 子句树上的修辞标记（新约、散文里成员是子句的联）、修辞手法与新约引用旧约的标签，以及悬停时加亮对应的成分。
 * 诗行视图里的成分块已在 view.ts 着色，这里只处理词与方框。
 */
import { $, $$, esc } from '../dom.js';
import { D } from '../model.js';

function wordsOf(ids: string[]): HTMLElement[] {
  return ids.flatMap((id) => $$(`#forest .w[data-id="${id}"]`));
}

/** 方框里的词：成员是子句的联，对应的几段同色并标字母；联的格局写在首句的框头。 */
function clauseStrophes(): void {
  D.poetry!.strophes.forEach((strophe, index) => {
    if (strophe.unit !== 'clause') {
      return;
    }
    for (const mark of strophe.marks) {
      const els = wordsOf(mark.wordIds);
      for (const el of els) {
        el.classList.add('pw');
        el.dataset.chain = `${index}:${mark.chain}`;
        el.style.setProperty('--pc', `var(--p${mark.chain % 8})`);
        if (strophe.chains.find((chain) => chain.index === mark.chain)?.antonym) {
          el.classList.add('anti');
        }
      }
      // 字母写在成分块的成分名后（「谓语 a」），同一块已有就不重复
      const rn = els[0]?.closest('.chip')?.querySelector('.rl .rn');
      if (mark.label && rn && !rn.querySelector(`.pl[data-label="${mark.label}"]`)) {
        rn.insertAdjacentHTML('beforeend', `<b class="pl" data-label="${esc(mark.label)}" style="--pc: var(--p${mark.chain % 8})">${esc(mark.label)}</b>`);
      }
    }
    const first = $(`[data-box="${strophe.members[0]}"] .bh .lab`);
    const text = [strophe.summary, strophe.pattern, strophe.kind].filter(Boolean).join(' · ') || '平行';
    first?.insertAdjacentHTML('afterend', `<span class="mk rh" title="${esc(`与后 ${strophe.members.length - 1} 句成联${strophe.note ? `：${strophe.note}` : ''}`)}">${esc(text)}</span>`);
  });
}

function devices(): void {
  for (const device of D.poetry!.devices) {
    for (const ids of device.wordIds) {
      for (const el of wordsOf(ids)) {
        el.classList.add('dv');
        el.title = `${device.label}${device.note ? `：${device.note}` : ''}`;
      }
    }
  }
  for (const chiasm of D.poetry!.chiasms) {
    for (const element of chiasm.elements) {
      const [first] = wordsOf(element.wordIds);
      first?.insertAdjacentHTML('afterbegin', `<b class="chi" title="长段交错${chiasm.note ? `：${esc(chiasm.note)}` : ''}">${esc(element.label)}</b>`);
    }
  }
}

function quotes(): void {
  for (const quote of D.poetry!.quotes) {
    const lab = $(`[data-box="${quote.clauseIds[0]}"] .bh .lab`);
    const lines = [`${quote.kind === 'quote' ? '引用' : '暗引'} ${quote.ot}`];
    if (quote.note) lines.push(quote.note);
    if (quote.translation.length > 0) lines.push('', '工作目录的旧约译文：', ...quote.translation);
    lab?.insertAdjacentHTML('afterend', `<span class="mk qt" title="${esc(lines.join('\n'))}">${quote.kind === 'quote' ? '引' : '暗引'} ${esc(quote.ot)}</span>`);
  }
}

let hovering = false;

/** 悬停一个成分或词：加亮与它对应的（同一联、同一链）。监听挂在画布上，切换视图重画方框后照样有效。 */
function hover(): void {
  if (hovering) {
    return;
  }
  hovering = true;
  const canvas = $('#canvas');
  canvas.addEventListener('mouseover', (event) => {
    const el = (event.target as HTMLElement).closest<HTMLElement>('[data-chain]');
    $$('.pair-lit', canvas).forEach((item) => item.classList.toggle('pair-lit', false));
    if (el) {
      $$(`[data-chain="${el.dataset.chain}"]`, canvas).forEach((item) => item.classList.add('pair-lit'));
    }
  });
}

/** 拆图时重置（下一张图重新挂监听）。 */
export function resetMarks(): void {
  hovering = false;
}

export function renderMarks(): void {
  if (!D.poetry) {
    return;
  }
  clauseStrophes();
  devices();
  quotes();
  hover();
}
