import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { DEFAULT_MODELS, parseModelSpec, resolveConfig } from './config.js';

test('模型写法：cli、模型、可选思考级别', () => {
  assert.deepEqual(parseModelSpec('claude:opus@high'), { cli: 'claude', model: 'opus', effort: 'high' });
  assert.deepEqual(parseModelSpec('claude:opus'), { cli: 'claude', model: 'opus', effort: 'medium' });
  assert.deepEqual(parseModelSpec('agy:gemini-4-argon-medium'), { cli: 'agy', model: 'gemini-4-argon-medium', effort: undefined });
  assert.throws(() => parseModelSpec('gpt:x'), /模型写法不对/);
  assert.throws(() => parseModelSpec('claude:opus@huge'), /模型写法不对/);
});

test('config.json 的 models 缺项时用默认', () => {
  const workdir = mkdtempSync(path.join(tmpdir(), 'bs-config-'));
  try {
    writeFileSync(path.join(workdir, 'config.json'), JSON.stringify({ dataDb: 'bible.sqlite', models: { translate: 'claude:opus@high' } }));
    const config = resolveConfig({ BS_WORKDIR: workdir });
    assert.deepEqual(config.models, { analyze: DEFAULT_MODELS.analyze, translate: 'claude:opus@high', compare: 'claude:opus@high', chat: DEFAULT_MODELS.analyze });
  } finally {
    rmSync(workdir, { recursive: true, force: true });
  }
});

test('chat 模型没写时同 analyze；comparison 有 server 与 calls 才生效', () => {
  const workdir = mkdtempSync(path.join(tmpdir(), 'bs-config-'));
  try {
    writeFileSync(path.join(workdir, 'config.json'), JSON.stringify({
      dataDb: 'bible.sqlite', models: { analyze: 'claude:opus' },
      comparison: { server: 'ext', calls: [{ tool: 'lookup', args: { source: 'x' } }] },
    }));
    const config = resolveConfig({ BS_WORKDIR: workdir });
    assert.equal(config.models.chat, 'claude:opus');
    assert.deepEqual(config.comparison, { server: 'ext', calls: [{ tool: 'lookup', args: { source: 'x' } }] });
    writeFileSync(path.join(workdir, 'config.json'), JSON.stringify({ dataDb: 'bible.sqlite', comparison: { server: 'ext', calls: [] } }));
    assert.equal(resolveConfig({ BS_WORKDIR: workdir }).comparison, undefined);
  } finally {
    rmSync(workdir, { recursive: true, force: true });
  }
});

test('sessionReuseMinutes：一个数两家都用，按家写只取写了的，没写为空（自动取）', () => {
  const workdir = mkdtempSync(path.join(tmpdir(), 'bs-config-'));
  const reuse = (value: unknown) => {
    writeFileSync(path.join(workdir, 'config.json'), JSON.stringify({ dataDb: 'bible.sqlite', ...(value === undefined ? {} : { sessionReuseMinutes: value }) }));
    return resolveConfig({ BS_WORKDIR: workdir }).sessionReuseMinutes;
  };
  try {
    assert.deepEqual(reuse(undefined), {});
    assert.deepEqual(reuse(30), { claude: 30, agy: 30 });
    assert.deepEqual(reuse({ claude: 60 }), { claude: 60 });
    assert.deepEqual(reuse({ claude: -1, agy: 10, other: 3 }), { agy: 10 });
    assert.deepEqual(reuse('60'), {});
  } finally {
    rmSync(workdir, { recursive: true, force: true });
  }
});

test('reference：参照项目的 root 展开 ~、相对工作目录；没有参照项目也没有译本时不生效', () => {
  const workdir = mkdtempSync(path.join(tmpdir(), 'bs-config-'));
  try {
    writeFileSync(path.join(workdir, 'config.json'), JSON.stringify({
      dataDb: 'bible.sqlite',
      reference: { projects: [{ name: 'A', root: '~/x' }, { name: 'B', root: '../y' }, { name: '', root: 'z' }], versions: ['CUVS', 3] },
    }));
    const config = resolveConfig({ BS_WORKDIR: workdir });
    assert.deepEqual(config.reference, {
      projects: [{ name: 'A', root: path.join(process.env.HOME ?? '~', 'x') }, { name: 'B', root: path.resolve(workdir, '../y') }],
      versions: ['CUVS'],
    });
    writeFileSync(path.join(workdir, 'config.json'), JSON.stringify({ dataDb: 'bible.sqlite', reference: { projects: [] } }));
    assert.equal(resolveConfig({ BS_WORKDIR: workdir }).reference, undefined);
  } finally {
    rmSync(workdir, { recursive: true, force: true });
  }
});
