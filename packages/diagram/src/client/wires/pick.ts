/**
 * 句法连线挑走法并画出：按「交叉数 → 折点数 → 长度」取最好的；跨度短的先定。
 * 指向同一个词的几条线一起挑（可共用一段主干绕开别的线）：组合不多时穷举；各组按其中跨度最短的那条排先后。
 */
import { $ } from '../dom.js';
import { D, byId } from '../model.js';
import { type Point, type Seg, crossJoints, crosses, length, overlapping, pathD, polyline } from './geometry.js';
import type { Layout } from './layout.js';
import type { Wire } from './routes.js';

/** 从句连线上要标的「宾语」「引语」「定语」等：同一组（指向同一个词）、标签相同的几条线记在一起，标签只标一次。 */
export type ArgumentLines = Array<{ key: string; text: string; lines: Point[][] }>;

export function pickWires(L: Layout, wires: Wire[], logicSegs: Seg[]): ArgumentLines {
  const { segs, svg, tips, verticals, cost, crossings, crowded, hitArea, arrow } = L;
  const argumentLines: ArgumentLines = [];
  const groupSegs = new Map<string, Seg[]>();
  const groups = new Map<string, Wire[]>();
  for (const wire of wires) {
    groups.set(wire.group, [...(groups.get(wire.group) ?? []), wire]);
  }
  // 每条线最后伸向目标的那段竖线（横道到箭头尖，整句修饰的还伸进母句框）不论走哪种走法都一样，先记下：
  // 别组的线不贴着它走、不在它旁边几像素处折过，免得看着接成一条（徒 16:15f 指 μένετε 的线从框底 20% 处直下，
  // 与 15d 落在 15g 框边同一 x 的整句箭头只隔 4px，像一根主干；15f 改走起始侧沟槽）
  const stubs = wires.filter((wire) => wire.candidates.length > 0).map((wire) => {
    const ends = wire.candidates.map((points) => points.at(-2)![1]);
    const [x, tip] = wire.candidates[0].at(-1)!;
    const lane = ends.reduce((best, y) => (Math.abs(y - tip) < Math.abs(best - tip) ? y : best));
    return { group: wire.group, seg: { x1: x, y1: lane, x2: x, y2: wire.into ?? tip } };
  });
  const gap = (a: Seg, b: Seg) => Math.hypot(
    Math.max(0, Math.max(Math.min(a.x1, a.x2), Math.min(b.x1, b.x2)) - Math.min(Math.max(a.x1, a.x2), Math.max(b.x1, b.x2))),
    Math.max(0, Math.max(Math.min(a.y1, a.y2), Math.min(b.y1, b.y2)) - Math.min(Math.max(a.y1, a.y2), Math.max(b.y1, b.y2))),
  );
  const nearStubs = (wire: Wire, path: Seg[]) => stubs.filter((stub) => stub.group !== wire.group && path.some((seg) => gap(seg, stub.seg) < 6)).length;
  const score = (wire: Wire, index: number) => {
    const points = wire.candidates[index];
    const path = polyline(points);
    const logicCrossings = path.reduce((sum, seg) => sum + logicSegs.filter((other) => crosses(seg, other)).length, 0);
    const own = groupSegs.get(wire.group) ?? [];
    const joints = crossJoints(path, own);
    // 与别组的线重合（同一条竖道或横道上有一段叠在一起）看不出各自指向哪个词，与交叉同价
    const shared = path.reduce((sum, seg) => sum + segs.filter((other) => !own.includes(other) && overlapping(seg, other)).length, 0);
    // 新约：主干、分叉优先走起始侧（左侧），尾侧留给逻辑虚线；只在左侧会多出交叉时才走尾侧
    // 母句同一侧有几组线、这组排在单数位时反过来走尾侧，与起始侧那组左右分开（routes.ts 的 preferFar）
    // 正对目标词、一根竖线直上的不算哪一侧，不受左右交替约束（徒 10:17e 紧挨 17d 下方、对着 ἄνδρες，直上；17f 走尾侧）
    // 从子句框侧边横出、只折一次的也一样（徒 11:1b 从右边横出指 ἀδελφοί，这组轮到走尾侧，它原不算尾侧被罚，改绕尾侧沟槽多折了两次）
    const straight = points.length <= 3;
    const farCost = straight ? 0 : wire.preferFar ? (wire.farSide.has(index) ? 0 : 500) : !D.isOT && wire.farSide.has(index) ? 500 : 0;
    // 几条线指向同一个词时，都从起始侧沟槽汇进主干（包括正对着目标词、本可直上的那条，如引语的第一句）；
    // 旧约同样，起始侧在右（创 30:25d 原直上 וַיֹּאמֶר，同一段话的 25e–26d 都从右侧横接主干）。
    // 这组轮到走尾侧时同理，都从尾侧沟槽横接主干（徒 17:5c–d：5c 走尾侧，5d 原从框底直落横道）
    // 汇主干的线都从框的侧边横出（第一段是横线），不从框底、框顶竖着出再折（5c 曾从框底出、绕空隙折到 5d 的竖道）
    const sideCost = (groups.get(wire.group)?.length ?? 0) > 1
      && (!(wire.preferFar ? wire.farSide : wire.startSide).has(index) || points[0][1] !== points[1][1]) ? 400 : 0;
    return (cost(path) + logicCrossings + joints + shared + nearStubs(wire, path)) * 1000 + crowded(points) * 300 + (points.length - 2) * 40 + length(points) * 0.05 + farCost + sideCost;
  };
  const commit = (wire: Wire, best: Point[]) => {
    // 与先画的线交叉处，后画的这条跨过去
    const hops = crossings(best);
    const lines = polyline(best);
    segs.push(...lines);
    groupSegs.set(wire.group, [...(groupSegs.get(wire.group) ?? []), ...lines]);
    // 句法竖线也记下，逻辑虚线不贴着它们走
    for (const seg of lines.filter((item) => item.x1 === item.x2)) {
      verticals.push({ x: seg.x1, top: Math.min(seg.y1, seg.y2), bottom: Math.max(seg.y1, seg.y2) });
    }
    hitArea(best, wire.clause);
    const wireLabel = byId.get(wire.clause)?.wireLabel;
    // 几条线指向同一个词（汇成一条主干）、标签又相同时只标一次，放在它们共用的那段上（见 labels.ts）。
    // 只算框外的线：伸进母句框的那段不放标签，免得压在母句的框头、成分上（徒 10:15b 在 15c 上方，标签曾落在 15c 框里）
    if (wireLabel) {
      const labelKey = `${wire.group}|${wireLabel}`;
      const line: Point[] = best;
      const entry = argumentLines.find((item) => item.key === labelKey);
      if (entry) {
        entry.lines.push(line);
      } else {
        argumentLines.push({ key: labelKey, text: wireLabel, lines: [line] });
      }
    }
    if (wire.into === null) {
      arrow(svg, best, '', hops, wire.clause);
    } else {
      // 框外一段画在下层；伸进框里的一段画在母句框里的 svg.inner，压在成分块上、文字下
      L.path(svg, pathD(best, hops), '', wire.clause);
      const [x, y] = best.at(-1)!;
      const parentBox = $(`[data-box="${byId.get(wire.clause)!.parentId}"]`);
      arrow(parentBox ? L.inner(parentBox) : tips, [[x, y], [x, wire.into]], '', [], wire.clause);
    }
  };
  // 沟槽里的竖道（从侧边横出、竖走、再横进横道的那段）的横坐标：同组几条线各走各的竖道时，每多一条罚一次，
  // 让它们共用一根树干、各自横接上去（徒 17:5d 原在自己框外另起一根竖道，没接到 5c 的尾侧竖道上）
  const gutterAt = (wire: Wire, i: number) => {
    const points = wire.candidates[i];
    return points.length >= 5 && (wire.startSide.has(i) || wire.farSide.has(i)) ? Math.round(points.at(-3)![0]) : null;
  };
  // 同组几条线走两侧时另罚：主干拆成左右两条，看着像两组（撒上 9:27c–d、27f–g 是同一段引语，中间隔着主线句 27e，
  // 27f–g 走起始侧要穿过 27e 接主线的短横线，改走了尾侧，27c–d 仍走起始侧）。整组一起走不会多出交叉的那一侧。
  // 主干不在轮到的那一侧时，正对目标词直上的也算没跟上（27c）
  const SPLIT = 1000;
  type Side = 'start' | 'far' | null;
  const sideOf = (wire: Wire, i: number): Side => {
    if (wire.startSide.has(i) || wire.farSide.has(i)) {
      return wire.startSide.has(i) ? 'start' : 'far';
    }
    // 从起始侧沟槽出来、经空隙折到目标词处的走法没记在 startSide（27d 曾借它躲过加罚）
    const points = wire.candidates[i];
    return points.length > 3 && points[0][1] === points[1][1] ? 'start' : null;
  };
  const preferred = (wire: Wire): Side => (wire.preferFar ? 'far' : 'start');
  const strays = (wire: Wire, side: Side, trunk: Side) => trunk !== null && side !== trunk && (side !== null || trunk !== preferred(wire));
  const minSpan = (group: Wire[]) => Math.min(...group.map((wire) => wire.span));
  for (const group of [...groups.values()].sort((a, b) => minSpan(a) - minSpan(b))) {
    group.sort((a, b) => a.span - b.span);
    const combos = group.reduce((product, wire) => product * wire.candidates.length, 1);
    if (group.length === 1 || combos > 20000) {
      // 逐条挑时先定跨度大的：它的竖道在最外圈，跨度小的再横接上去，不另起竖道（徒 22:3b–e 四句都修饰 ἀνήρ）
      const used = new Set<number>();
      let trunkSide: Side = null;
      for (const wire of [...group].reverse()) {
        const own = (i: number) => {
          const g = gutterAt(wire, i);
          return score(wire, i) + (g !== null && used.size > 0 && !used.has(g) ? 200 : 0) + (strays(wire, sideOf(wire, i), trunkSide) ? SPLIT : 0);
        };
        const index = wire.candidates.reduce((best, _, i) => (own(i) < own(best) ? i : best), 0);
        const g = gutterAt(wire, index);
        if (g !== null) {
          used.add(g);
        }
        trunkSide ??= sideOf(wire, index);
        commit(wire, wire.candidates[index]);
      }
      continue;
    }
    const singles = group.map((wire) => wire.candidates.map((_, i) => score(wire, i)));
    const gutterOf = group.map((wire) => wire.candidates.map((_, i) => gutterAt(wire, i)));
    const pick = group.map(() => 0);
    let bestPick = [...pick];
    let bestScore = Infinity;
    const walk = (depth: number, sum: number) => {
      if (sum >= bestScore) {
        return;
      }
      if (depth === group.length) {
        const gutters = new Set(pick.map((i, d) => gutterOf[d][i]).filter((x) => x !== null));
        const sides = pick.map((i, d) => sideOf(group[d], i));
        sum += Math.max(0, gutters.size - 1) * 200;
        const trunk = sides.find((side) => side !== null && side !== preferred(group[0])) ?? null;
        if (sides.some((side) => strays(group[0], side, trunk))) {
          // 走轮到的那一侧的几条不付 sideCost：补上，免得它们越多越不肯跟着换到另一侧
          sum += SPLIT + sides.filter((side) => side === preferred(group[0])).length * 400;
        }
        if (sum >= bestScore) {
          return;
        }
        bestScore = sum;
        bestPick = [...pick];
        return;
      }
      for (const [i, single] of singles[depth].entries()) {
        pick[depth] = i;
        const mine = polyline(group[depth].candidates[i]);
        const picked = pick.slice(0, depth).flatMap((j, d) => polyline(group[d].candidates[j]));
        const mutual = picked.reduce((m, seg) => m + mine.filter((other) => crosses(seg, other)).length, 0)
          + crossJoints(mine, [...(groupSegs.get(group[0].group) ?? []), ...picked]);
        walk(depth + 1, sum + single + mutual * 1000);
      }
    };
    walk(0, 0);
    group.forEach((wire, d) => commit(wire, wire.candidates[bestPick[d]]));
  }
  return argumentLines;
}
