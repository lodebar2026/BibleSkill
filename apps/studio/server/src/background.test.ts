import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCommentary } from './background.js';

test('背景注释：取段落，不可用与空结果带原因', () => {
  assert.deepEqual(parseCommentary(JSON.stringify({ reference: '创 42:1-17', sections: [{ ref: '42:1', text: '饥荒……' }, { ref: '42:2' }] })), { reference: '创 42:1-17', sections: [{ ref: '42:1', text: '饥荒……' }] });
  assert.deepEqual(parseCommentary(JSON.stringify({ available: false, reason: '连不上' })), { sections: [], error: '连不上' });
  assert.deepEqual(parseCommentary(JSON.stringify({ sections: [{ ref: '42:1', text: '42:1-38\n\n标题' }, { ref: '42:6', text: '42:1-38\n\n标题\n\n42:6. 注释' }] })).sections, [{ ref: '42:1', text: '42:1-38\n\n标题' }, { ref: '42:6', text: '42:6. 注释' }]);
  assert.equal(parseCommentary(JSON.stringify({ sections: [], notFound: true, reason: '本段没有注释' })).error, '本段没有注释');
  assert.match(parseCommentary('oops').error ?? '', /不是 JSON/);
});
