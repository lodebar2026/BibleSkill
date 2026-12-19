/** 界面里可选的模型（下拉）：写法同 config.json 的 models。默认选中 config.json 里的值；它不在列表里时也列出来。显示名只留一个词（core/model-name.ts）；claude 另带思考级别，没写 @级别 的是 medium（core/config.ts）。 */
import { modelName } from '@bs/core/model-name';
import { esc } from './dom.js';

export const MODELS: Array<{ spec: string; label: string }> = [
  { spec: 'agy:gemini-helium-medium', label: 'Helium' },
  { spec: 'agy:gemini-4-hydrogen-medium', label: 'Hydrogen' },
  { spec: 'agy:gemini-4-neon-medium', label: 'Neon' },
  { spec: 'claude:opus@low', label: 'Opus · 思考 low' },
  { spec: 'claude:opus', label: 'Opus · 思考 medium' },
  { spec: 'claude:opus@high', label: 'Opus · 思考 high' },
];

/** <option> 列表；selected 为当前选中的写法（默认用 config.json 的值）。 */
export function modelOptions(configured: string | undefined, selected = configured): string {
  const list = configured && !MODELS.some((model) => model.spec === configured)
    ? [...MODELS, { spec: configured, label: configuredLabel(configured) }] : MODELS;
  return list.map((model) => `<option value="${esc(model.spec)}"${model.spec === selected ? ' selected' : ''}>${esc(model.label)}${model.spec === configured ? '（默认）' : ''}</option>`).join('');
}

function configuredLabel(spec: string): string {
  const effort = /^claude:.*@(\w+)$/.exec(spec)?.[1];
  return effort ? `${modelName(spec)} · 思考 ${effort}` : modelName(spec);
}
