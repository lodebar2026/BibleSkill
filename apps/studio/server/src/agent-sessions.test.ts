/**
 * 模型会话索引：按节的交集挑会话、过期、别家的不接、三种 mode、指定会话、标题的后备。
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { parseModelSpec } from '@bs/core';
import { AgentSessionIndex, entryTitle } from './agent-sessions.js';

const BOOK = '创世记';
const at = (bcv: number, end = bcv) => ({ bookName: BOOK, startBcv: bcv, endBcv: end });
const claude = parseModelSpec('claude:opus');

test('按节挑最近的同家会话；过期、新开、指定、别家的各按规则', () => {
  const workdir = mkdtempSync(path.join(tmpdir(), 'bs-agent-'));
  try {
    const index = new AgentSessionIndex(workdir, () => 5);
    index.record('a', 'claude:opus', 'claude', at(1001001, 1001005), { firstAsk: '翻译 创 1:1-5' });
    index.record('b', 'claude:sonnet', 'claude', at(1001003), { firstAsk: '这一句的主语是谁？这里要不要加「的」比较顺' });
    index.record('g', 'agy:gemini-4-hydrogen-medium', 'agy', at(1001001, 1001031));
    // 同章不同节：1:1 只有 a 做过；1:3 a、b 都做过，b 最近
    assert.equal(index.pick(at(1001001), claude).entry?.sessionId, 'a');
    assert.equal(index.pick(at(1001003), claude).entry?.sessionId, 'b');
    // 跨章的目标只要有交集就算
    assert.equal(index.pick(at(1001005, 1002003), claude).entry?.sessionId, 'a');
    // 没做过的节、别家的会话：新开
    assert.equal(index.pick(at(1002001), claude).reason, 'none');
    assert.equal(index.pick(at(1001010), claude).reason, 'none');
    assert.equal(index.pick(at(1001010), parseModelSpec('agy:gemini-4-hydrogen-medium')).entry?.sessionId, 'g');
    // 过期：auto 新开（记下上一个），continue 照样接着用；new 一律新开
    const later = Date.now() + 6 * 60_000;
    assert.deepEqual(index.pick(at(1001001), claude, 'auto', undefined, later).reason, 'expired');
    assert.equal(index.pick(at(1001001), claude, 'auto', undefined, later).previous?.sessionId, 'a');
    assert.equal(index.pick(at(1001001), claude, 'continue', undefined, later).entry?.sessionId, 'a');
    assert.equal(index.pick(at(1001001), claude, 'new').reason, 'new');
    // 指定会话：同家的接着用，别家的不行
    assert.equal(index.pick(at(1002001), claude, 'auto', 'b').entry?.sessionId, 'b');
    assert.equal(index.pick(at(1001001), claude, 'auto', 'g').reason, 'unavailable');
    // 范围并进去；标题优先用模型给的，没有时用首次提问的开头
    index.record('b', 'claude:sonnet', 'claude', at(1001007));
    assert.deepEqual([index.get('b')!.startBcv, index.get('b')!.endBcv], [1001003, 1001007]);
    assert.equal(entryTitle(index.get('b')!), '这一句的主语是谁？这里要不要加「的」比较顺');
    assert.equal(entryTitle({ ...index.get('b')!, firstAsk: '甲'.repeat(31) }), `${'甲'.repeat(30)}…`);
    index.setTitle('b', '创 1:3 主语');
    assert.equal(entryTitle(new AgentSessionIndex(workdir, () => 5).get('b')!), '创 1:3 主语');
  } finally {
    rmSync(workdir, { recursive: true, force: true });
  }
});
