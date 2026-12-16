/**
 * 地图底图：assets/basemap.json（scripts/build-basemap.mjs 从 Natural Earth 生成：陆地、湖泊多边形与河流线，经纬度已抽稀），
 * 以及可选的晕渲地形图（已投影成 Web Mercator 的 JPEG，四至写在 basemap.json 的 relief.bounds）。
 * 都没有时只画经纬网。返回的 SVG 片段用世界坐标（见 map.ts 的 project），由外层 <g transform> 缩放。
 * 第二期在这里加专题地图（扩展提供的图片与四至）。
 */
export type Basemap = {
  bounds: [number, number, number, number];
  relief?: { href: string; bounds: [number, number, number, number] };
  /** 每条线 / 每个环是扁平的 [经, 纬, 经, 纬, …]。 */
  land: number[][];
  lakes: number[][];
  rivers: number[][];
};

let loaded: Promise<Basemap | null> | null = null;

export function loadBasemap(): Promise<Basemap | null> {
  loaded ??= fetch('assets/basemap.json').then((response) => (response.ok ? response.json() as Promise<Basemap> : null)).catch(() => null);
  return loaded;
}

export const mercX = (lon: number) => lon;
export const mercY = (lat: number) => -Math.log(Math.tan(Math.PI / 4 + (Math.max(-85, Math.min(85, lat)) * Math.PI) / 360)) * (180 / Math.PI);

function pathOf(lines: number[][], close: boolean): string {
  return lines.map((flat) => {
    let d = '';
    for (let i = 0; i < flat.length; i += 2) d += `${i === 0 ? 'M' : 'L'}${mercX(flat[i]).toFixed(3)} ${mercY(flat[i + 1]).toFixed(3)}`;
    return close ? `${d}Z` : d;
  }).join('');
}

function graticule(): string {
  let d = '';
  for (let lon = -10; lon <= 80; lon += 5) d += `M${lon} ${mercY(60)}L${lon} ${mercY(0)}`;
  for (let lat = 0; lat <= 60; lat += 5) d += `M-10 ${mercY(lat).toFixed(3)}L80 ${mercY(lat).toFixed(3)}`;
  return `<path class="bm-grid" d="${d}"/>`;
}

let cached: string | null = null;

/** 底图的 SVG 片段（世界坐标）。 */
export async function basemapSvg(): Promise<string> {
  if (cached !== null) return cached;
  const map = await loadBasemap();
  if (!map) {
    cached = `<rect class="bm-sea" x="-10" y="${mercY(60)}" width="90" height="${mercY(0) - mercY(60)}"/>${graticule()}`;
    return cached;
  }
  const [w, s, e, n] = map.bounds;
  const land = pathOf(map.land, true);
  // 晕渲图只画在陆地上，与陆地底色相乘
  const relief = map.relief
    ? `<clipPath id="bmLandClip"><path d="${land}"/></clipPath><image href="${map.relief.href}" clip-path="url(#bmLandClip)" x="${mercX(map.relief.bounds[0])}" y="${mercY(map.relief.bounds[3])}" width="${map.relief.bounds[2] - map.relief.bounds[0]}" height="${mercY(map.relief.bounds[1]) - mercY(map.relief.bounds[3])}" preserveAspectRatio="none" class="bm-relief"/>`
    : '';
  cached = `<rect class="bm-sea" x="${w}" y="${mercY(n)}" width="${e - w}" height="${mercY(s) - mercY(n)}"/>`
    + `<path class="bm-land" d="${land}"/>${relief}`
    + `<path class="bm-lake" d="${pathOf(map.lakes, true)}"/><path class="bm-river" d="${pathOf(map.rivers, false)}"/>${graticule()}`;
  return cached;
}
