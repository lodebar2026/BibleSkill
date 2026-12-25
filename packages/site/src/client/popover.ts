/** 顶栏的弹出层（选章、设置）：点按钮开关，点外面或按 Esc 关掉。 */
export function setupPopover(button: HTMLElement, pop: HTMLElement, onOpen: () => void = () => {}): void {
  const setOpen = (open: boolean) => {
    if (open) onOpen();
    pop.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
  };
  button.setAttribute('aria-haspopup', 'true');
  setOpen(false);
  button.addEventListener('click', (event) => {
    event.preventDefault();
    setOpen(pop.hidden);
  });
  document.addEventListener('mousedown', (event) => {
    const target = event.target as Node;
    if (!pop.hidden && !pop.contains(target) && !button.contains(target)) setOpen(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || pop.hidden) return;
    event.stopPropagation();
    setOpen(false);
    button.focus();
  }, true);
}
