import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { type ClauseText } from './schemas.js';
import { WorkFileStore, parseStyle } from './store.js';

const BCV = 1001001;

function text(sub: string, value: string, zh: string): ClauseText {
  return {
    bcv: BCV, sub, translationSpan: 1, formatted: JSON.stringify([{ text: value }]), paraTitle: null,
    renderings: [{ tokens: 'o010010010021', zh }], alternatives: [], sources: ['ai'], version: 0,
  };
}

async function tempStore(): Promise<WorkFileStore> {
  return new WorkFileStore(await mkdtemp(path.join(tmpdir(), 'bs-store-')));
}

test('整节替换只把有变化的子句记进 history.jsonl，并带上来源', async () => {
  const store = await tempStore();
  await store.replaceClauseTextsForVerses('创世记', 1, new Set([BCV]), [text('a', '起初', '起初'), text('b', '神创造', '创造')]);
  await store.replaceClauseTextsForVerses('创世记', 1, new Set([BCV]), [text('a', '起初', '起初'), text('b', '神造了', '造')], undefined, 'human');
  await store.replaceClauseTextsForVerses('创世记', 1, new Set([BCV]), [text('a', '起初', '起初')], undefined, 'human');
  const history = await store.readHistory('创世记', 1);
  assert.deepEqual(history.map((entry) => [entry.origin, entry.sub, entry.before === null, entry.after === null]), [
    ['ai', 'a', true, false],
    ['ai', 'b', true, false],
    ['human', 'b', false, false],
    ['human', 'b', false, true],
  ]);
});

test('style.md 的 frontmatter 选项与正文', () => {
  const style = parseStyle('---\ndisputes: on  # 标出争议\n---\n## 用语\n- 用现代口语词\n');
  assert.deepEqual(style.options, { disputes: 'on' });
  assert.equal(style.text, '## 用语\n- 用现代口语词');
  assert.deepEqual(parseStyle('只有正文').options, { disputes: 'off' });
  assert.throws(() => parseStyle('---\ndisputes: maybe\n---\n'), /选项不对/);
  // 旧 style.md 里已取消的选项（翻译档位、clauseOrder）略过
  assert.deepEqual(parseStyle('---\nliteralness: 4\nclauseOrder: source\n---\n').options, { disputes: 'off' });
});

test('terms.yaml 合并条目时保留注释', async () => {
  const store = await tempStore();
  const file = path.join(store.projectRoot, 'terms.yaml');
  await writeFile(file, '# 我的术语偏好\n- lemma: עָבַד  # 服事 / 事奉\n  zh: 事奉\n');
  await store.upsertTermPreferences([
    { lemma: 'עָבַד', zh: '服事', avoid: ['事奉'] },
    { lemma: 'לָקַח', strong: 'H3947', zh: '取', avoid: [] },
  ]);
  const raw = await readFile(file, 'utf8');
  assert.match(raw, /# 我的术语偏好/);
  assert.match(raw, /# 服事 \/ 事奉/);
  assert.match(raw, /avoid: \[ 事奉 \]/);
  assert.deepEqual((await store.readTermPreferences()).map((item) => item.zh), ['服事', '取']);

  // 带后缀的 Strong 并进已有的基本号条目，avoid 取并集
  await store.upsertTermPreferences([{ lemma: 'לָקַח', strong: 'H3947G', zh: '取', avoid: ['拿'] }]);
  await store.upsertTermPreferences([{ lemma: 'לָקַח', strong: 'H3947G', zh: '取', avoid: ['带'] }]);
  const merged = await store.readTermPreferences();
  assert.equal(merged.length, 2);
  assert.deepEqual(merged[1], { lemma: 'לָקַח', strong: 'H3947', zh: '取', avoid: ['拿', '带'] });
});

test('术语表：同一个词不同搭配的条目各自一条；搭配写法不同（带不带元音、次序）算同一条', async () => {
  const store = await tempStore();
  const base = { strong: 'H2803', senseKey: null, lemma: 'חָשַׁב', level: 'preferred' as const, note: '', scope: 'all' };
  await store.upsertGlossary([{ ...base, zh: '想' }, { ...base, frame: 'obj2+לְ', zh: '算为' }]);
  await store.upsertGlossary([{ ...base, frame: 'ל+obj2', zh: '算…为' }]);
  const entries = await store.readGlossary();
  assert.deepEqual(entries.map((entry) => [entry.frame ?? null, entry.zh]).sort(), [['ל+obj2', '算…为'], [null, '想']].sort());
});

test('术语表：词组条目与同一个词的普通条目各自一条，写法不同算同一条', async () => {
  const store = await tempStore();
  const base = { strong: 'H1696', senseKey: null, lemma: 'דָּבַר', level: 'preferred' as const, note: '', scope: 'all' };
  await store.upsertGlossary([{ ...base, zh: '讲' }, { ...base, phrase: 'עַל+לֵב', zh: '对…的心说话' }]);
  await store.upsertGlossary([{ ...base, phrase: 'על+לב', zh: '对...的心讲话' }]);
  assert.deepEqual((await store.readGlossary()).map((entry) => entry.zh).sort(), ['对…的心讲话', '讲'].sort());
});
