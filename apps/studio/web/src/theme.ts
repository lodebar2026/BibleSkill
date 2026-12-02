/**
 * 顶栏的黑夜模式按钮（样式参照 BibleTranslation 的 theme-btn）：给 <html> 设 data-theme="light" / "dark"，
 * studio.css 与结构图（diagram.css）都按它换配色。选过就记在界面偏好（prefs.ts）；没选过跟随系统，系统切换时跟着变。
 */
import { $ } from './dom.js';
import { getPref, setPref } from './prefs.js';

type Theme = 'light' | 'dark';

const KEY = 'bs-theme';
const SUN = '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M5 19l1.5-1.5M17.5 6.5L19 5"/>';
const MOON = '<path d="M21 13.5A9 9 0 1 1 10.5 3a7 7 0 0 0 10.5 10.5z"/>';
const system = matchMedia('(prefers-color-scheme: dark)');

function apply(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  const button = $('#themeToggle');
  const dark = theme === 'dark';
  button.title = dark ? '切换到日间模式' : '切换到黑夜模式';
  button.setAttribute('aria-pressed', String(dark));
  button.innerHTML = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${dark ? SUN : MOON}</svg>`;
}

const saved = (): Theme | null => {
  const value = getPref(KEY);
  return value === 'light' || value === 'dark' ? value : null;
};

export function setupTheme(): void {
  apply(saved() ?? (system.matches ? 'dark' : 'light'));
  system.addEventListener('change', () => {
    if (!saved()) apply(system.matches ? 'dark' : 'light');
  });
  $('#themeToggle').addEventListener('click', () => {
    const next: Theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    setPref(KEY, next);
    apply(next);
  });
}
