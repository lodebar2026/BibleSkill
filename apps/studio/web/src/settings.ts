/**
 * 顶栏的设置按钮与弹出面板。
 * 结构图工具栏里的选项不再显示在图上方：挂好图后把那些按钮整个搬进面板（按钮上的监听照旧有效），
 * 有开关状态的（aria-pressed，含「展开详情」）做成一行一个开关；没有开关状态的操作按钮（现在没有）排成一组小按钮。
 * 面板顶上是当前工作目录与「更换…」（main.ts 管选目录）。
 */
import { $ } from './dom.js';

const pop = () => $('#settingsPop');
const button = () => $('#settingsBtn');
const EMPTY = '<p class="set-note">打开一章、做过分析后，这里有结构图的选项。</p>';

function setOpen(open: boolean): void {
  pop().hidden = !open;
  button().setAttribute('aria-expanded', String(open));
}

/** 挂图后调用：把 host 里结构图工具栏的按钮搬进设置面板。 */
export function adoptDiagramOptions(host: HTMLElement): void {
  const buttons = [...host.querySelectorAll<HTMLButtonElement>('#diagramCard > h2 .toolbar > button')];
  const body = $('#settingsDiagram');
  if (buttons.length === 0) {
    body.innerHTML = EMPTY;
    return;
  }
  const actions = document.createElement('div');
  actions.className = 'set-actions';
  const rows = buttons.filter((item) => item.hasAttribute('aria-pressed')).map((item) => {
    const row = document.createElement('label');
    row.className = 'set-row';
    const text = document.createElement('span');
    text.textContent = item.textContent;
    if (item.title) row.title = item.title;
    item.textContent = '';
    item.className = 'set-switch';
    item.setAttribute('role', 'switch');
    item.append(document.createElement('i'));
    row.append(text, item);
    return row;
  });
  actions.append(...buttons.filter((item) => !item.hasAttribute('aria-pressed')));
  body.replaceChildren(...rows, ...(actions.childElementCount > 0 ? [actions] : []));
}

/** 图拆掉、没有图时调用。 */
export function clearDiagramOptions(): void {
  $('#settingsDiagram').innerHTML = EMPTY;
}

export function setupSettings(): void {
  clearDiagramOptions();
  button().addEventListener('click', () => setOpen(pop().hidden));
  $('#workdir').addEventListener('click', () => setOpen(false));
  document.addEventListener('mousedown', (event) => {
    const target = event.target as Node;
    if (!pop().hidden && !pop().contains(target) && !button().contains(target)) setOpen(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !pop().hidden) setOpen(false);
  });
}
