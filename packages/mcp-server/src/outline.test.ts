import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { BibleDb, WorkFileStore, emptyOutline, mergeOutline, parseScriptureRange, type ClauseEntity, type ClauseText, type Outline } from '@bs/core';
import { applyOutline, buildOutlineBriefing, humanHeadings, settleHeadings, submitOutline } from './outline.js';
import { createDeps } from './service.js';

const DB = fileURLToPath(new URL('../../../data/bible.sqlite', import.meta.url));
const title = (text: string) => JSON.stringify([{ text }]);
const A = 'n44016001001';
const B = 'n44016002001';
const clauses = [
  { id: '44016001a', firstWordId: A, lastWordId: 'n44016001009' },
  { id: '44016002a', firstWordId: B, lastWordId: 'n44016002009' },
] as ClauseEntity[];
const row = (bcv: number, paraTitle: string | null): ClauseText => ({
  bcv, sub: 'a', translationSpan: 1, formatted: JSON.stringify([{ text: '译文。' }]), paraTitle, renderings: [], alternatives: [], sources: ['ai'], version: 0,
});
const outline: Outline = { units: [], headings: [{ start: A, title: '提摩太同行', source: 'ai' }], covered: [[44016001, 44016040]], version: 0 };

test('settleHeadings：没给用大纲的，给了不同的写回大纲，没有标题的地方不采用', () => {
  const omitted = [row(44016001, '[]'), row(44016002, '[]')];
  assert.deepEqual(settleHeadings(outline, clauses, omitted), { outline: null, notes: [] });
  assert.deepEqual(omitted.map((item) => item.paraTitle), [title('提摩太同行'), '[]']);

  const adjusted = [row(44016001, title('提摩太跟随')), row(44016002, title('多出来的'))];
  const result = settleHeadings(outline, clauses, adjusted);
  assert.deepEqual(result.outline?.headings, [{ start: A, title: '提摩太跟随', source: 'ai', draft: '提摩太同行' }]);
  assert.deepEqual(adjusted.map((item) => item.paraTitle), [title('提摩太跟随'), '[]']);
  assert.equal(result.notes.length, 2);
});

test('settleHeadings：人定的标题不改；没列过大纲的节不管', () => {
  const human: Outline = { ...outline, headings: [{ start: A, title: '人定的', source: 'human' }] };
  const rows = [row(44016001, title('模型改的'))];
  assert.equal(settleHeadings(human, clauses, rows).outline, null);
  assert.equal(rows[0].paraTitle, title('人定的'));
  const outside = [row(44016001, title('自拟'))];
  settleHeadings({ ...outline, covered: [[44017001, 44017034]] }, clauses, outside);
  assert.equal(outside[0].paraTitle, title('自拟'));
});

test('humanHeadings 与 mergeOutline：人改的标 human，重列时保留', () => {
  const edited = humanHeadings(outline, clauses, [row(44016001, title('提摩太同行'))], [row(44016001, title('保罗带上提摩太'))])!;
  assert.deepEqual(edited.headings, [{ start: A, title: '保罗带上提摩太', source: 'human' }]);
  assert.equal(humanHeadings(outline, clauses, [row(44016001, title('提摩太同行'))], [row(44016001, title('提摩太同行'))]), null);
  const merged = mergeOutline(edited, [44016001, 44016040], { units: [], headings: [{ start: A, title: '重列的', source: 'ai' }, { start: B, title: '新的', source: 'ai' }] });
  assert.deepEqual(merged.headings.map((item) => item.title), ['保罗带上提摩太', '新的']);
  assert.deepEqual(mergeOutline(emptyOutline(), [1001001, 1001031], { units: [], headings: [] }).covered, [[1001001, 1001031]]);
});

test('大纲简报与提交：短范围给全文，整卷分部分；校验位置、重复与长度', { skip: existsSync(DB) ? false : '没有 data/bible.sqlite' }, async () => {
  const workdir = mkdtempSync(path.join(tmpdir(), 'bs-outline-'));
  const db = new BibleDb(DB);
  try {
    if (!db.hasParagraphs(1)) return;
    const store = new WorkFileStore(workdir);
    const deps = createDeps(db, store);
    const range = parseScriptureRange('创 1-3');
    const short = await buildOutlineBriefing(deps, range);
    assert.ok(short.paragraphs && short.paragraphs.length > 3);
    assert.match(short.paragraphs[0], /^★?1:1\tבראשית ברא/);

    const whole = await buildOutlineBriefing(deps, parseScriptureRange('创 1-50'));
    assert.equal(whole.paragraphs, undefined);
    assert.ok(whole.parts!.length > 1);
    assert.match(whole.parts!.at(-1)!, /-50:26$/);
    const acts = await buildOutlineBriefing(deps, parseScriptureRange('徒 8:1-3'));
    assert.ok(acts.paragraphs!.some((line) => /^★?8:1b\t/.test(line)), acts.paragraphs!.join('\n'));
    assert.doesNotMatch(acts.paragraphs!.join('').normalize('NFD'), /[\u0300-\u036f]/);

    const places = short.paragraphs.map((line) => line.split('\t')[0]);
    const stars = places.filter((place) => place.startsWith('★')).map((place) => place.slice(1));
    if (stars.length < 2) return;
    const [first, second] = stars;
    const all = (titles: string[]) => stars.map((at, index) => ({ at, title: titles[index] ?? `标题${index}` }));
    const bad = await submitOutline(deps, range, [], [{ at: '1:99', title: '甲' }, { at: first, title: '带标点。' }]);
    assert.equal(bad.written, false);
    assert.match(bad.errors!.join(), /1:99.*带标点.*还没有标题/);
    const plain = places.find((place) => place && !place.startsWith('★'))!;
    assert.match((await submitOutline(deps, range, [], [...all([]), { at: plain, title: '多的' }])).errors!.join(), /不是大段起点/);
    const same = await submitOutline(deps, range, [], all(['同名', '同名']));
    assert.match(same.errors!.join(), /同名.*2 次/);
    assert.deepEqual(await store.readOutline('创世记'), emptyOutline());

    const units = [{ at: first, title: '起初', summary: '造天地' }];
    assert.match((await submitOutline(deps, range, units, all([]))).errors!.join(), /缺少 theme/);
    const ok = await submitOutline(deps, range, units, all(['神创造天地', '第二段']), false, '主线甲');
    assert.equal(ok.written, true);
    assert.deepEqual((await store.readOutline('创世记')).covered, [[1001001, 1003024]]);
    assert.ok(ok.remaining!.length > 0);
    // patch：换一条、删一条，其余照旧
    assert.equal((await submitOutline(deps, range, [], [{ at: first, title: '起初神创造' }, { at: second, title: '' }], true)).written, true);
    const patchedOutline = await store.readOutline('创世记');
    assert.equal(patchedOutline.headings[0].title, '起初神创造');
    assert.equal(patchedOutline.headings.length, stars.length - 1);
    assert.equal(patchedOutline.units[0].summary, '造天地');
    // 主线：以后不给就沿用，也可以单独改；简报里带上
    assert.equal(patchedOutline.theme, '主线甲');
    await submitOutline(deps, range, units, all(['神创造天地', '第二段']));
    assert.equal((await store.readOutline('创世记')).theme, '主线甲');
    assert.equal((await submitOutline(deps, range, [], [], true, '主线乙')).written, true);
    assert.equal((await buildOutlineBriefing(deps, range)).theme, '主线乙');
    await submitOutline(deps, range, [], [{ at: first, title: '起初神创造' }, { at: second, title: '' }], true);
    assert.deepEqual((await applyOutline(deps, range, false)).changes, []);
  } finally {
    db.close();
    rmSync(workdir, { recursive: true, force: true });
  }
});
