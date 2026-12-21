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

/**
 * 对话页的模型与思考级别分开选，哪个模型都能换级别：
 * - claude 的级别写在 @ 后面（claude:opus@high，medium 不写）；
 * - agy 的级别是模型名的后缀（gemini-4-hydrogen-high），换级别就是换成同名的另一个模型。各家有哪几档按 agy 实际提供的列出。
 */
export const CHAT_FAMILIES: Array<{ base: string; label: string; efforts: string[] }> = [
  { base: 'agy:gemini-helium', label: 'Helium', efforts: ['medium', 'high'] },
  { base: 'agy:gemini-4-hydrogen', label: 'Hydrogen', efforts: ['low', 'medium', 'high', 'xhigh'] },
  { base: 'agy:gemini-4-neon', label: 'Neon', efforts: ['low', 'medium', 'high', 'xhigh'] },
  { base: 'claude:opus', label: 'Opus', efforts: ['low', 'medium', 'high'] },
];

const LEVEL = /-(none|low|medium|high|xhigh|max)$/;

/** 写法拆成模型与思考级别：claude:opus@high → claude:opus + high；agy:gemini-4-hydrogen-high → agy:gemini-4-hydrogen + high（没有后缀的级别为空，用 agy 的默认）。 */
export function splitModel(spec: string): { base: string; effort?: string } {
  const claude = /^(claude:[^@\s]+)(?:@(\w+))?$/.exec(spec);
  if (claude) return { base: claude[1], effort: claude[2] ?? 'medium' };
  const level = LEVEL.exec(spec);
  return level ? { base: spec.slice(0, -level[0].length), effort: level[1] } : { base: spec };
}

/** 模型与思考级别合成写法：claude 的 medium 不写；agy 接在模型名后面。 */
export function joinModel(base: string, effort?: string): string {
  if (base.startsWith('claude:')) return effort && effort !== 'medium' ? `${base}@${effort}` : base;
  return effort ? `${base}-${effort}` : base;
}

/** 这个模型可选的思考级别（列表里没有的模型给 low / medium / high）。 */
export const effortsOf = (base: string) => CHAT_FAMILIES.find((family) => family.base === base)?.efforts ?? ['low', 'medium', 'high'];

/** 模型的显示名（列表里没有的用 modelName）。 */
export const familyLabel = (base: string) => CHAT_FAMILIES.find((family) => family.base === base)?.label ?? modelName(base);
