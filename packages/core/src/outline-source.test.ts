import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { resolveRangeText } from './chunks.js';
import { BibleDb } from './db.js';
import { OUTLINE_FULL_LIMIT, OUTLINE_PARTS, outlineParts, outlineText, readOutlineRows } from './outline-source.js';
import { listBooks, parseScriptureRange } from './ref.js';

const DB = fileURLToPath(new URL('../../../data/bible.sqlite', import.meta.url));

test('outlineParts：全部书卷分完后每部分都不超过上限，首尾相接，分界都在段首（有小标题的数据里是大段起点）', { skip: existsSync(DB) ? false : '没有 data/bible.sqlite' }, () => {
  const db = new BibleDb(DB);
  try {
    for (const book of listBooks()) {
      const range = parseScriptureRange(resolveRangeText(db, book.name));
      const parts = outlineParts(db, range);
      const listed = OUTLINE_PARTS[book.id] ?? [];
      assert.equal(parts.length, listed.length + 1, `${book.name}：${parts.join('、')}`);
      let words = 0;
      const breaks = db.paragraphsInRange(range.startBcv, range.endBcv);
      if (book.id !== 19 && breaks.some((item) => item.heading)) {
        const sections = new Set(breaks.filter((item) => item.heading).map((item) => `${Math.floor(item.bcv / 1000) % 1000}:${item.bcv % 1000}`));
        assert.deepEqual(listed.filter((place) => !sections.has(place)), [], `${book.name}有分界不是大段起点`);
      }
      for (const [index, part] of parts.entries()) {
        const rows = readOutlineRows(db, parts.length > 1 ? parseScriptureRange(part) : range);
        const size = rows.reduce((sum, row) => sum + outlineText(row.tokens).length, 0);
        words += rows.reduce((sum, row) => sum + row.tokens.length, 0);
        assert.ok(size <= OUTLINE_FULL_LIMIT, `${part} 有 ${size} 字符`);
        assert.ok(rows[0].start, `${part} 不是从段首开始`);
        if (index > 0 && db.hasParagraphs(book.id) && book.id !== 19) assert.match(part, new RegExp(` ${listed[index - 1]}-`));
      }
      assert.equal(words, db.tokensInRange(range.startBcv, range.endBcv).length, `${book.name}分完后词数不符`);
    }
    // 短范围不分
    assert.deepEqual(outlineParts(db, parseScriptureRange('创 1-3')), ['创世记 1:1-3:24']);
  } finally {
    db.close();
  }
});
