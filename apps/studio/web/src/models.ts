/** 界面里可选的模型（下拉）：写法同 config.json 的 models。默认选中 config.json 里的值；它不在列表里时也列出来。 */
import { esc } from './dom.js';

export const MODELS: Array<{ spec: string; label: string }> = [
  { spec: 'agy:gemini-4-hydrogen-medium', label: 'Gemini Hydrogen' },
  { spec: 'agy:gemini-4-neon-medium', label: 'Gemini Neon' },
  { spec: 'claude:opus', label: 'Claude Opus' },
];

/** <option> 列表；selected 为当前选中的写法（默认用 config.json 的值）。 */
export function modelOptions(configured: string | undefined, selected = configured): string {
  const list = configured && !MODELS.some((model) => model.spec === configured)
    ? [...MODELS, { spec: configured, label: configured }] : MODELS;
  return list.map((model) => `<option value="${esc(model.spec)}"${model.spec === selected ? ' selected' : ''}>${esc(model.label)}${model.spec === configured ? '（默认）' : ''}</option>`).join('');
}
