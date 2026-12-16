#!/usr/bin/env node
/**
 * 生成编辑器地图的离线底图：apps/studio/web/assets/basemap.json（陆地、湖泊、河流）与 relief.jpg（晕渲地形，可选）。
 * 数据来自 Natural Earth（公有领域），先自行下载：
 *   陆地、河流、湖泊：natural-earth-vector 仓库的 geojson/ne_10m_land.geojson、ne_10m_rivers_lake_centerlines.geojson、ne_10m_lakes.geojson
 *   晕渲地形：naturalearthdata.com 的 10m「Shaded Relief」（SR_HR.zip，解压出 SR_HR.tif，21600×10800 等经纬度投影）
 * 用法：
 *   node scripts/build-basemap.mjs --land ne_10m_land.geojson --rivers ne_10m_rivers_lake_centerlines.geojson --lakes ne_10m_lakes.geojson [--relief SR_HR.tif] [--bounds -10,10,65,48]
 * 只取圣经世界一带（默认经度 −10°–65°、纬度 10°–48°，--bounds 西,南,东,北 可改），矢量按约 1 公里抽稀；晕渲图用 ImageMagick（magick）裁切、读成灰度，
 * 在这里按 Web Mercator 重排行，再交回 magick 存成 JPEG。地图怎么用它见 apps/studio/web/src/background/basemap.ts。
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    land: { type: 'string' },
    rivers: { type: 'string' },
    lakes: { type: 'string' },
    relief: { type: 'string' },
    tolerance: { type: 'string', default: '0.01' },
    // 西,南,东,北：往西到他施（西班牙）、往北含整个黑海、往南到示巴（也门）与古实
    bounds: { type: 'string', default: '-10,10,65,48' },
  },
});
if (!values.land || !values.rivers || !values.lakes) {
  console.error('用法：node scripts/build-basemap.mjs --land <geojson> --rivers <geojson> --lakes <geojson> [--relief <SR_HR.tif>]');
  process.exit(1);
}

const BOUNDS = values.bounds.split(',').map(Number);
if (BOUNDS.length !== 4 || BOUNDS.some(Number.isNaN)) throw new Error('--bounds 写成 西,南,东,北（度）');
const [W, S, E, N] = BOUNDS;
const TOL = Number(values.tolerance);
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../apps/studio/web/assets');

/** Sutherland–Hodgman：多边形环裁到矩形里。 */
function clipRing(ring) {
  const edges = [
    (p) => p[0] >= W, (p) => p[0] <= E, (p) => p[1] >= S, (p) => p[1] <= N,
  ];
  const cut = [
    (a, b) => [W, a[1] + ((b[1] - a[1]) * (W - a[0])) / (b[0] - a[0])],
    (a, b) => [E, a[1] + ((b[1] - a[1]) * (E - a[0])) / (b[0] - a[0])],
    (a, b) => [a[0] + ((b[0] - a[0]) * (S - a[1])) / (b[1] - a[1]), S],
    (a, b) => [a[0] + ((b[0] - a[0]) * (N - a[1])) / (b[1] - a[1]), N],
  ];
  let out = ring;
  for (let e = 0; e < 4 && out.length; e += 1) {
    const input = out;
    out = [];
    for (let i = 0; i < input.length; i += 1) {
      const cur = input[i];
      const prev = input[(i + input.length - 1) % input.length];
      const inCur = edges[e](cur);
      const inPrev = edges[e](prev);
      if (inCur) {
        if (!inPrev) out.push(cut[e](prev, cur));
        out.push(cur);
      } else if (inPrev) {
        out.push(cut[e](prev, cur));
      }
    }
  }
  return out;
}

/** 线裁到矩形：只留落在里面的连续段（端点在外的整段丢掉，河流在边界处断开无妨）。 */
function clipLine(line) {
  const inside = (p) => p[0] >= W && p[0] <= E && p[1] >= S && p[1] <= N;
  const parts = [];
  let current = [];
  for (const p of line) {
    if (inside(p)) current.push(p);
    else if (current.length) {
      parts.push(current);
      current = [];
    }
  }
  if (current.length) parts.push(current);
  return parts.filter((part) => part.length > 1);
}

/** Douglas–Peucker 抽稀。 */
function simplify(points) {
  if (points.length < 3) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [x1, y1] = points[a];
    const [x2, y2] = points[b];
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    let max = 0;
    let index = -1;
    for (let i = a + 1; i < b; i += 1) {
      // 闭合环首尾重合，基准线退化成点，改用到该点的距离
      const d = len < 1e-12 ? Math.hypot(points[i][0] - x1, points[i][1] - y1) : Math.abs(dy * points[i][0] - dx * points[i][1] + x2 * y1 - y2 * x1) / len;
      if (d > max) {
        max = d;
        index = i;
      }
    }
    if (max > TOL && index > 0) {
      keep[index] = 1;
      stack.push([a, index], [index, b]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

const flat = (points) => points.flatMap(([x, y]) => [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000]);

function geometries(file) {
  const json = JSON.parse(readFileSync(file, 'utf8'));
  return json.features.map((feature) => feature.geometry).filter(Boolean);
}

function polygons(file) {
  const out = [];
  for (const geometry of geometries(file)) {
    const polys = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.type === 'MultiPolygon' ? geometry.coordinates : [];
    for (const poly of polys) {
      for (const ring of poly) {
        const clipped = simplify(clipRing(ring));
        if (clipped.length >= 4) out.push(flat(clipped));
      }
    }
  }
  return out;
}

function lines(file) {
  const out = [];
  for (const geometry of geometries(file)) {
    const list = geometry.type === 'LineString' ? [geometry.coordinates] : geometry.type === 'MultiLineString' ? geometry.coordinates : [];
    for (const line of list) {
      for (const part of clipLine(line)) {
        const simple = simplify(part);
        if (simple.length > 1) out.push(flat(simple));
      }
    }
  }
  return out;
}

const mercY = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));

/** 晕渲图：裁出范围（等经纬度，每度 px 像素），按 Web Mercator 重排行，存 JPEG。 */
function relief(file) {
  const info = execFileSync('magick', ['identify', '-format', '%w %h', `${file}[0]`]).toString().trim().split(' ').map(Number);
  const [fullW, fullH] = info;
  const px = fullW / 360;
  const cropW = Math.round((E - W) * px);
  const cropH = Math.round((N - S) * px);
  const x0 = Math.round((W + 180) * px);
  const y0 = Math.round((90 - N) * px);
  if (Math.abs(fullH - 180 * px) > 1) throw new Error(`${file} 不是全球等经纬度图（${fullW}×${fullH}）`);
  const raw = execFileSync('magick', [`${file}[0]`, '-crop', `${cropW}x${cropH}+${x0}+${y0}`, '+repage', '-colorspace', 'Gray', '-depth', '8', 'gray:-'], { maxBuffer: 1 << 30 });
  // 输出宽不变，高按墨卡托的纵横比
  const outH = Math.round((cropW * (mercY(N) - mercY(S))) / ((E - W) * (Math.PI / 180)));
  const out = Buffer.alloc(cropW * outH);
  for (let j = 0; j < outH; j += 1) {
    const y = mercY(N) - ((j + 0.5) / outH) * (mercY(N) - mercY(S));
    const lat = (2 * Math.atan(Math.exp(y)) - Math.PI / 2) * (180 / Math.PI);
    const src = Math.min(cropH - 1, Math.max(0, (N - lat) * px - 0.5));
    const r0 = Math.floor(src);
    const r1 = Math.min(cropH - 1, r0 + 1);
    const t = src - r0;
    for (let i = 0; i < cropW; i += 1) {
      out[j * cropW + i] = Math.round(raw[r0 * cropW + i] * (1 - t) + raw[r1 * cropW + i] * t);
    }
  }
  const target = path.join(OUT, 'relief.jpg');
  execFileSync('magick', ['-size', `${cropW}x${outH}`, '-depth', '8', 'gray:-', '-quality', '72', '-interlace', 'JPEG', target], { input: out });
  return { href: 'assets/relief.jpg', bounds: BOUNDS };
}

mkdirSync(OUT, { recursive: true });
const basemap = {
  bounds: BOUNDS,
  ...(values.relief ? { relief: relief(values.relief) } : {}),
  land: polygons(values.land),
  lakes: polygons(values.lakes),
  rivers: lines(values.rivers),
};
const json = JSON.stringify(basemap);
writeFileSync(path.join(OUT, 'basemap.json'), json);
console.log(`basemap.json ${(json.length / 1024).toFixed(0)} KB：陆地 ${basemap.land.length} 环、湖泊 ${basemap.lakes.length}、河流 ${basemap.rivers.length}${basemap.relief ? '，relief.jpg 已写' : ''}`);
