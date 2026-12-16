import assert from 'node:assert/strict';
import { test } from 'node:test';
import { backgroundFromDb, entityFromDb, mapTokensToExt, parseExtBackground, relatedIds, routeOf, type TipnrRow, type TipnrSource } from './background.js';

const row = (id: string, kind: 'person' | 'place', extra: Partial<TipnrRow> = {}): TipnrRow => ({ id, kind, name: id.split('@')[0], summary: `${id} 简介`, article: '', lat: null, lon: null, family: '[]', ...extra });

function fakeDb(rows: TipnrRow[], tokens: Array<{ tokenId: string; bcv: number; entityId: string }>): TipnrSource {
  return {
    hasTipnr: () => true,
    tipnrInRange: () => [],
    tipnrEntities: (ids) => rows.filter((item) => ids.includes(item.id)),
    tipnrTokens: (start, end) => tokens.filter((item) => item.bcv >= start && item.bcv <= end),
  };
}

const joseph = row('Joseph@Gen.30.24', 'person', { family: JSON.stringify([{ id: 'Jacob@Gen.25.26', relation: 'father' }, { id: 'Benjamin@Gen.35.18', relation: 'sibling' }, { id: 'Ghost@Gen.1.1', relation: 'child' }]) });
const egypt = row('Egypt@Gen.12.10', 'place', { lat: 26.8, lon: 30.8 });
const canaan = row('Canaan@Gen.9.18', 'place');
const db = fakeDb([joseph, egypt, canaan, row('Jacob@Gen.25.26', 'person'), row('Benjamin@Gen.35.18', 'person')], [
  { tokenId: 'o1', bcv: 1042003, entityId: 'Egypt@Gen.12.10' },
  { tokenId: 'o2', bcv: 1042006, entityId: 'Joseph@Gen.30.24' },
  { tokenId: 'o3', bcv: 1042006, entityId: 'Egypt@Gen.12.10' },
  { tokenId: 'o4', bcv: 1042007, entityId: 'Canaan@Gen.9.18' },
  { tokenId: 'o5', bcv: 1042004, entityId: 'Benjamin@Gen.35.18' },
]);

test('公开数据：按专名词算实体、节与 tokens，按首次出现排序', () => {
  const result = backgroundFromDb(db, 1042001, 1042017);
  assert.equal(result.source, 'public');
  assert.deepEqual(result.places.map((place) => [place.id, place.verses, place.lat]), [['Egypt@Gen.12.10', [1042003, 1042006], 26.8], ['Canaan@Gen.9.18', [1042007], undefined]]);
  assert.deepEqual(result.people.map((person) => person.id), ['Benjamin@Gen.35.18', 'Joseph@Gen.30.24']);
  assert.equal(result.tokens.o3, 'Egypt@Gen.12.10');
  // 没有事件时同节出现的算相关
  assert.deepEqual([...relatedIds(result, 'Joseph@Gen.30.24')].sort(), ['Egypt@Gen.12.10', 'Joseph@Gen.30.24']);
  assert.equal(backgroundFromDb({ ...db, hasTipnr: () => false }, 1, 2).source, 'none');
});

test('公开数据的人物：近亲分组，本段出现的标 inRange，缺的实体用 id 里的名字', () => {
  const entity = entityFromDb(db, 'Joseph@Gen.30.24', 1042001, 1042017)!;
  assert.deepEqual(entity.family.map((item) => [item.name, item.group, item.inRange]), [['Jacob', 'parent', false], ['Benjamin', 'sibling', true], ['Ghost', 'child', false]]);
  assert.equal(entityFromDb(db, 'Nobody@Gen.1.1'), undefined);
});

const extText = JSON.stringify({
  places: [{ id: '@Egypt', name: '埃及', nameEn: 'Egypt', lat: 26, lon: 30, bbox: [24, 22, 36, 31], verses: [1042003, 1042006] }, { id: '@Canaan', name: '迦南', nameEn: 'Canaan', verses: [1042007] }, { id: '@Haran', name: '哈兰', nameEn: 'Haran', lat: 36.8, lon: 39, verses: [] }],
  people: [{ id: '#Joseph', name: '约瑟', nameEn: 'Joseph (patriarch)', verses: [1042006] }, { id: '#Jacob', name: '雅各', nameEn: 'Jacob', verses: [1042001] }],
  events: [
    { id: 'patriarchs', title: '族长时期', refs: [{ start: 1012001, end: 1050026 }], placeIds: ['@Canaan'], personIds: ['#Jacob', '#Joseph'], verses: [] },
    { id: 'trip', title: '兄弟去埃及', parentId: 'patriarchs', date: { start: -1878, end: -1878, label: '公元前1878年' }, refs: [{ start: 1042001, end: 1042038 }], placeIds: ['@Canaan', '@Egypt'], personIds: ['#Joseph'], verses: [1042001] },
    { id: 'move', title: '雅各离开哈兰', parentId: 'patriarchs', date: { start: -1900, end: -1900, label: '' }, refs: [{ start: 1031001, end: 1031055 }], placeIds: ['@Haran', '@Canaan'], personIds: ['#Jacob', '#Joseph'], verses: [] },
  ],
  eras: [{ title: '族长', group: '', start: -2100, end: -1800 }, { title: 'bad' }],
});

test('扩展结果解析：缺字段的丢掉，不可用时带原因', () => {
  const result = parseExtBackground(extText);
  assert.equal(result.source, 'ext');
  assert.deepEqual(result.places[0].bbox, [24, 22, 36, 31]);
  assert.equal(result.places[1].lat, undefined);
  assert.equal(result.events[1].date?.start, -1878);
  assert.equal(result.eras.length, 1);
  assert.deepEqual(parseExtBackground(JSON.stringify({ available: false, reason: '连不上' })), { places: [], people: [], events: [], eras: [], tokens: {}, source: 'ext', available: false, reason: '连不上' });
  assert.equal(parseExtBackground('Error: boom').available, false);
});

test('专名词对到扩展实体：名字相同优先，没有节交集的不对', () => {
  const ext = parseExtBackground(extText);
  const tokens = backgroundFromDb(db, 1042001, 1042017);
  const rows = db.tipnrTokens(1042001, 1042017);
  const kinds = new Map([...tokens.places.map((item) => [item.id, 'place'] as const), ...tokens.people.map((item) => [item.id, 'person'] as const)]);
  const names = new Map([...tokens.places, ...tokens.people].map((item) => [item.id, item.nameEn]));
  const mapped = mapTokensToExt(rows, kinds, names, ext);
  assert.deepEqual(mapped, { o1: '@Egypt', o3: '@Egypt', o2: '#Joseph', o4: '@Canaan' });
});

test('焦点联动与人物路线', () => {
  const ext = parseExtBackground(extText);
  // 大事件「族长时期」不把哈兰连到约瑟以外的人；约瑟出现在两个具体事件里
  assert.deepEqual([...relatedIds(ext, '#Joseph')].sort(), ['#Jacob', '#Joseph', '@Canaan', '@Egypt', '@Haran', 'move', 'trip']);
  assert.deepEqual([...relatedIds(ext, '@Egypt')].sort(), ['#Joseph', '@Canaan', '@Egypt', 'trip']);
  assert.deepEqual([...relatedIds(ext, 'patriarchs')].sort(), ['#Jacob', '#Joseph', '@Canaan', 'move', 'patriarchs', 'trip']);
  // 路线按经文先后：哈兰 → 迦南（创 31），再到迦南 → 埃及（创 42），相邻的迦南合并；迦南没有坐标所以略过
  assert.deepEqual(routeOf(ext, '#Joseph'), ['@Haran', '@Egypt']);
});
