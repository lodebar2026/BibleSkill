import assert from 'node:assert/strict';
import { test } from 'node:test';
import { modelName } from './model-name.js';

test('模型名只留一个词', () => {
  assert.equal(modelName('agy:gemini-4-hydrogen-medium'), 'Hydrogen');
  assert.equal(modelName('agy:gemini-helium-medium'), 'Helium');
  assert.equal(modelName('agy:gemini-4-neon-medium'), 'Neon');
  assert.equal(modelName('gemini-4-argon-high'), 'Argon');
  assert.equal(modelName('claude:opus'), 'Opus');
  assert.equal(modelName('claude:opus@high'), 'Opus');
  assert.equal(modelName('claude-sonnet-4-5'), 'Sonnet');
  assert.equal(modelName(undefined), '');
});
