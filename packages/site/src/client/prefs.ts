/** 界面选择记在读者自己的浏览器里（localStorage，不用 cookie）；浏览器不让存时只在本页有效。 */
export function getPref(key: string): string | null {
  try {
    return localStorage.getItem(`bs-${key}`);
  } catch {
    return null;
  }
}

export function setPref(key: string, value: string): void {
  try {
    localStorage.setItem(`bs-${key}`, value);
  } catch {
    // 隐私模式等存不了：不影响阅读
  }
}
