/**
 * 界面上显示的模型名：只留一个词，不带 CLI、厂家、版本号与思考级别。纯函数，前端也用（@bs/core/model-name）。
 *
 *   agy:gemini-helium-medium   → Helium
 *   agy:gemini-4-hydrogen-medium → Hydrogen
 *   claude:opus@high             → Opus
 *   claude-sonnet-4-5            → Sonnet
 */
const NOISE = new Set(['gemini', 'claude', 'gpt', 'openai', 'anthropic', 'google', 'low', 'medium', 'high', 'xhigh', 'max', 'preview', 'latest']);

export function modelName(spec: string | undefined | null): string {
  if (!spec) return '';
  const bare = spec.replace(/^[a-z]+:/i, '').replace(/@.*$/, '');
  const word = bare.split(/[-_\s/.]+/).find((part) => part && !NOISE.has(part.toLowerCase()) && !/^\d+$/.test(part));
  if (!word) return bare;
  return word[0].toUpperCase() + word.slice(1);
}
