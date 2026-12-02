import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyPoetryOp, toggleBreak } from './poetry-edit.js';
import { emptyPoetry, type PoetryContent } from './poetry-schema.js';

// 创 4:23：诗从 עָדָה 起，四行
const VERSE = ['o010040230011', 'o010040230041', 'o010040230061', 'o010040230072', 'o010040230081', 'o010040230112', 'o010040230131', 'o010040230153', 'o010040230162', 'o010040230173'];
const base = (): PoetryContent => ({
  ...emptyPoetry(),
  spans: [{ first: 'o010040230041', last: 'o010040230173' }],
  breaks: ['o010040230072', 'o010040230112', 'o010040230153'],
  strophes: [
    { members: ['1004023.1', '1004023.2'], links: [{ a: 'o010040230061', b: 'o010040230081', kind: 'synonym' }] },
    { members: ['1004023.3', '1004023.4'], links: [] },
  ],
  stanzas: [{ first: '1004023.3', last: '1004023.4' }],
});

test('分行：后面的诗行改号，联与诗节跟着改；再点一次合并回去', () => {
  const split = toggleBreak(base(), 'o010040230061', VERSE);
  assert.deepEqual(split.breaks, ['o010040230061', 'o010040230072', 'o010040230112', 'o010040230153']);
  assert.deepEqual(split.strophes.map((strophe) => strophe.members), [['1004023.1', '1004023.3'], ['1004023.4', '1004023.5']]);
  assert.deepEqual(split.stanzas[0], { first: '1004023.4', last: '1004023.5' });
  const merged = toggleBreak(split, 'o010040230061', VERSE);
  assert.deepEqual(merged, base());
  assert.throws(() => toggleBreak(base(), 'o010040230173', VERSE), /节末/);
});

test('建联保留两端都在的对应；加删对应、语义标签、诗节', () => {
  let content = applyPoetryOp(base(), { kind: 'setStrophe', members: ['1004023.1', '1004023.2', '1004023.3'] });
  assert.equal(content.strophes.length, 1);
  assert.equal(content.strophes[0].links.length, 1);
  assert.equal(applyPoetryOp(base(), { kind: 'setStrophe', members: ['1004023.2', '1004023.3'] }).strophes.find((strophe) => strophe.members[0] === '1004023.2')!.links.length, 0);
  content = applyPoetryOp(content, { kind: 'addLink', member: '1004023.3', link: { a: 'o010040230072', b: 'o010040230112', kind: 'synonym' } });
  content = applyPoetryOp(content, { kind: 'addLink', member: '1004023.3', link: { a: 'o010040230072', b: 'o010040230112', kind: 'repetition' } });
  assert.equal(content.strophes[0].links.length, 2);
  assert.equal(content.strophes[0].links[1].kind, 'repetition');
  content = applyPoetryOp(content, { kind: 'removeLink', member: '1004023.1', a: 'o010040230061', b: 'o010040230081' });
  content = applyPoetryOp(content, { kind: 'setStropheKind', member: '1004023.2', stropheKind: 'restate' });
  assert.equal(content.strophes[0].kind, 'restate');
  assert.throws(() => applyPoetryOp(content, { kind: 'removeStrophe', member: '1004023.4' }), /不在任何联里/);
  content = applyPoetryOp(content, { kind: 'setStanza', first: '1004023.1', last: '1004023.4', title: '拉麦之歌' });
  assert.deepEqual(content.stanzas.map((stanza) => stanza.first), ['1004023.1', '1004023.3']);
  content = applyPoetryOp(content, { kind: 'removeStanza', first: '1004023.3' });
  assert.equal(content.stanzas.length, 1);
});
