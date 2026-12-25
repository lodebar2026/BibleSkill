/** 顶栏的黑夜模式按钮，与 app 的相同：选过就记着，没选过跟随系统。 */
import { getPref, setPref } from './prefs.js';

const SUN = '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M5 19l1.5-1.5M17.5 6.5L19 5"/>';
const MOON = '<path d="M21 13.5A9 9 0 1 1 10.5 3a7 7 0 0 0 10.5 10.5z"/>';
const system = matchMedia('(prefers-color-scheme: dark)');

function apply(dark: boolean): void {
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  const button = document.querySelector<HTMLElement>('#themeToggle')!;
  button.hidden = false;
  button.title = dark ? '切换到日间模式' : '切换到黑夜模式';
  button.setAttribute('aria-pressed', String(dark));
  button.innerHTML = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${dark ? SUN : MOON}</svg>`;
}

export function setupTheme(): void {
  const saved = () => getPref('theme');
  const followed = () => (saved() ? saved() === 'dark' : system.matches);
  apply(followed());
  system.addEventListener('change', () => apply(followed()));
  document.querySelector('#themeToggle')!.addEventListener('click', () => {
    const dark = document.documentElement.dataset.theme !== 'dark';
    setPref('theme', dark ? 'dark' : 'light');
    apply(dark);
  });
}
