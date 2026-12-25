import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tailHtml } from './section-mark.js';

test('段落标记包一层带说明，标点与空格照留', () => {
  assert.match(tailHtml('׃ פ '), /^׃ <span class="pesamekh" title="开放段[^"]+">פ<\/span> $/);
  assert.match(tailHtml('׃ ׆ ס'), /^׃ ׆ <span class="pesamekh closed" title="封闭段[^"]+">ס<\/span>$/);
  assert.match(tailHtml(' ס '), /^ <span class="pesamekh closed"/);
});

test('没有段落标记的照原样，只转义', () => {
  assert.equal(tailHtml('׃ '), '׃ ');
  assert.equal(tailHtml(''), '');
  assert.equal(tailHtml('<'), '&lt;');
});
