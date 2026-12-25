import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { emptyPoetry } from './poetry-schema.js';
import { bookSlug, chapterFingerprint, type ChapterContent, parseChapter, PublishFile, reviewState } from './publish.js';

const dir = mkdtempSync(path.join(tmpdir(), 'bs-publish-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const YAML = `# 发布清单
site:
  title: 译读
chapters:
  创 1: {}   # 先放这一章
  徒 16:
approvedNotes: {}
forbidden: [甲, 乙]
`;

test('发布清单：标记、取消审核与批准译注都保留注释和别的条目', async () => {
  const file = new PublishFile(dir);
  writeFileSync(file.filePath, YAML);
  const chapter = parseChapter('创世记 1');
  await file.setReviewed(chapter, { at: '2026-12-25', hash: 'abc' });
  await file.setReviewed(parseChapter('徒 16'), { at: '2026-12-26', hash: 'def' });
  await file.approveNotes([{ hash: '123456789012', text: 'BDAG：如此' }]);
  let config = await file.read();
  assert.deepEqual(config.chapters.map((item) => [item.bookName, item.chapter, item.reviewed]), [
    ['创世记', 1, { at: '2026-12-25', hash: 'abc' }], ['使徒行传', 16, { at: '2026-12-26', hash: 'def' }]]);
  assert.equal(config.approvedNotes['123456789012'], 'BDAG：如此');
  assert.match(readFileSync(file.filePath, 'utf8'), /# 发布清单[\s\S]*# 先放这一章/);
  assert.match(readFileSync(file.filePath, 'utf8'), /^approvedNotes:\n  "?123456789012"?: BDAG：如此\nforbidden: \[甲, 乙\]$/m);
  await file.setReviewed(chapter, null);
  config = await file.read();
  assert.equal(config.chapters[0].reviewed, null);
  await assert.rejects(file.setReviewed(parseChapter('创 2'), null), /没有这一章/);
});

test('发布清单：同一章写两次、不是整章、日期写错都报错；空文件可读', async () => {
  const file = new PublishFile(dir);
  writeFileSync(file.filePath, 'chapters:\n  创 1: {}\n  创世记 1: {}\n');
  await assert.rejects(file.read(), /写了两次/);
  writeFileSync(file.filePath, 'chapters:\n  创 1:1-3: {}\n');
  await assert.rejects(file.read(), /一整章/);
  writeFileSync(file.filePath, 'chapters:\n  创 1: { reviewed: { at: 昨天, hash: a } }\n');
  await assert.rejects(file.read(), /格式不对/);
  writeFileSync(file.filePath, '# 空\n');
  assert.deepEqual((await file.read()).chapters, []);
});

test('书卷网址名固定用英文全名', () => {
  assert.deepEqual([1, 9, 44].map(bookSlug), ['genesis', '1-samuel', 'acts']);
});

function content(): ChapterContent {
  return {
    entities: [{
      id: '1001001a', type: 'qatal', parentId: null, modifies: null, firstWordId: 'o010010010011', lastWordId: 'o010010010012', verbRange: null, verbPerson: null, verbStem: null,
      subjectRange: null, br: null, alone: false, status: 'accepted', alternatives: [], seedDiff: null, sources: ['ai'], note: '', version: 1,
    }],
    texts: [{ bcv: 1001001, sub: 'a', translationSpan: 1, formatted: JSON.stringify([{ text: '起初' }]), paraTitle: '[]', renderings: [{ tokens: 'o010010010012', zh: '起初', at: 0 }], alternatives: [], sources: ['ai'], version: 1 }],
    outline: { units: [], headings: [{ start: 'o010010010011', title: '创造', source: 'ai' }, { start: 'o010020010011', title: '别的章', source: 'ai' }], covered: [], version: 1 },
    poetry: { ...emptyPoetry(), version: 1 },
  };
}

test('内容指纹：译文、小标题、子句分析、诗歌结构一改就变；版本号、来源、对照位置、别章标题不算', () => {
  const base = chapterFingerprint(content(), 1, 1);
  const changed = (edit: (value: ChapterContent) => void) => {
    const value = content();
    edit(value);
    return chapterFingerprint(value, 1, 1) !== base;
  };
  assert.equal(changed((v) => { v.texts[0].formatted = JSON.stringify([{ text: '太初' }]); }), true);
  assert.equal(changed((v) => { v.outline.headings[0].title = '神创造'; }), true);
  assert.equal(changed((v) => { v.entities[0].status = 'ambiguous'; }), true);
  assert.equal(changed((v) => { v.poetry.breaks.push('o010010010012'); }), true);
  assert.equal(changed((v) => { v.texts[0].renderings[0].note = '说明'; }), true);
  assert.equal(changed((v) => {
    v.texts[0].version = 9; v.entities[0].version = 9; v.outline.version = 9; v.poetry.version = 9;
    v.texts[0].sources = ['human']; v.texts[0].paraTitle = JSON.stringify([{ text: '旧标题' }]);
    delete v.texts[0].renderings[0].at; v.outline.headings[1].title = '改了';
  }), false);
  assert.deepEqual([null, { at: '2026-12-25', hash: base }, { at: '2026-12-25', hash: 'x' }].map((item) => reviewState(item, base).label),
    ['AI 译稿，未经人工审校', '已人工审校（2026-12-25）', '人工审校后有改动']);
});
