/** 页面模板（assets/*.html）：{{x}} 转义后填入，{{{x}}} 原样填入；模板里写了、没给值的报错。 */
import { readFileSync } from 'node:fs';

export const asset = (name: string): string => readFileSync(new URL(`../assets/${name}`, import.meta.url), 'utf8');
export const esc = (value: unknown): string => String(value ?? '').replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]!);

export function fill(template: string, values: Record<string, string | number>, escape: (value: unknown) => string = esc): string {
  const value = (key: string) => {
    if (!(key in values)) throw new Error(`模板缺少 ${key}`);
    return values[key];
  };
  return template.replace(/\{\{\{(\w+)\}\}\}|\{\{(\w+)\}\}/g, (_, raw: string | undefined, key: string) => (raw ? String(value(raw)) : escape(value(key))));
}
