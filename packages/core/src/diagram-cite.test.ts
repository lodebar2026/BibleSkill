import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lineCut, placeVerseLines } from './diagram-cite.js';
import type { DiagramText } from './diagram.js';

// 徒 17:28 的结构：……“我们也是他的子孙。”——引诗从第 4 个词起
const order = new Map(['w1', 'w2', 'w3', 'w4', 'w5', 'w6'].map((id, index) => [id, index]));

test('按词序切：点号留在前一行，前引号归下一行', () => {
  const translation: DiagramText = [
    { text: '正如', w: 'w1' },
    { text: '你们的诗人', w: 'w2 w3' },
    { text: '说：' },
    { text: '“' },
    { text: '我们也是', w: 'w4 w5' },
    { text: '他的子孙', w: 'w6' },
    { text: '。”' },
  ] as DiagramText;
  assert.equal(lineCut(translation, 'w4', order), 3);
  assert.deepEqual(placeVerseLines(translation, [{ tokenId: 'w4', bcv: 44017028, kind: 'short', level: null }], order), [
    { wordId: 'w4', kind: 'short', level: null, at: 3 },
  ]);
});

test('译文语序与原文交叉、一段跨两行、没有译文：切不开', () => {
  const crossed = [{ text: '他的子孙', w: 'w6' }, { text: '诗人', w: 'w2' }] as DiagramText;
  assert.equal(lineCut(crossed, 'w4', order), null);
  const straddle = [{ text: '诗人说我们', w: 'w3 w4' }] as DiagramText;
  assert.equal(lineCut(straddle, 'w4', order), null);
  assert.equal(lineCut([], 'w4', order), null);
});

test('短注留在前一行', () => {
  const translation = [{ text: '诗人', w: 'w2 w3' }, { text: '', brief: '指亚拉突' }, { text: '我们也是', w: 'w4' }] as DiagramText;
  assert.equal(lineCut(translation, 'w4', order), 2);
});
