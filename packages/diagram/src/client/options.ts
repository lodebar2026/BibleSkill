/**
 * 把结构图工具栏的按钮整个搬进别处的设置面板（app 与公开网站共用；按钮上的监听照旧有效）：
 * 有开关状态的（aria-pressed，含「展开详情」）做成一行一个开关；没有开关状态的操作按钮（现在没有）排成一组小按钮。
 * 样式在 apps/studio/web/styles/settings.css。没有按钮可搬时返回 false。
 */
export function moveDiagramOptions(host: HTMLElement, panel: HTMLElement): boolean {
  const buttons = [...host.querySelectorAll<HTMLButtonElement>('#diagramCard > h2 .toolbar > button')];
  if (buttons.length === 0) return false;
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
  panel.replaceChildren(...rows, ...(actions.childElementCount > 0 ? [actions] : []));
  return true;
}
