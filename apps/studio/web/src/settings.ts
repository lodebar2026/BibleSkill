/**
 * 顶栏的设置按钮与弹出面板。
 * 结构图工具栏里的选项不再显示在图上方：挂好图后整个搬进面板（@bs/diagram 的 options.ts）。
 * 面板顶上是当前工作目录与「更换…」（main.ts 管选目录）。
 */
import { moveDiagramOptions } from '@bs/diagram/client';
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
  if (!moveDiagramOptions(host, $('#settingsDiagram'))) clearDiagramOptions();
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
