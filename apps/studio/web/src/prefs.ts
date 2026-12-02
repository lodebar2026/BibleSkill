/**
 * 界面偏好（模式、排版、右侧面板收起、对照里隐藏的译本……）：记在服务端的 ~/.config/bibleskill/studio.json。
 * 不用 localStorage：应用每次启动服务用的端口不同，页面地址跟着变，localStorage 按地址分开存，重开就读不到了。
 * 启动时先取一次（loadPrefs），之后读内存里的，改了写回服务端。
 */
import { api } from './api.js';

let cache: Record<string, string> = {};

export async function loadPrefs(): Promise<void> {
  cache = await api<Record<string, string>>('/api/prefs').catch(() => ({}));
}

export const getPref = (key: string): string | null => cache[key] ?? null;

export function setPref(key: string, value: string): void {
  if (cache[key] === value) return;
  cache[key] = value;
  void api('/api/prefs', { key, value }).catch(() => {});
}
