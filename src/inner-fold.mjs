// The fold of the upper lid that runs down in front of the inner corner of the
// eye. A row of skin just outside the opening becomes its free edge and moves to a
// curve from the lid past the corner to the lower lid. The margins stay where they
// are, so the skin between them and the edge turns into the underside of the fold,
// and the skin beyond follows as an elastic sheet that slides over the side of the
// nose.
import { MathUtils } from 'three';
import { along, depthOf, gather, nearest, rowOf } from './lid-skin.mjs';

const { smoothstep, lerp } = MathUtils, { hypot, max, min } = Math;
const REACH = 22;                 // the skin that takes part, from the corner
const ROW = 1.15;                 // distance of the free edge from the opening, before it moves
const HELD = 5, LOOSE = 17;       // the sheet lets go of the nose between these distances from the corner
const LID = [4, 10];           // and becomes a part of the upper lid between these

/**
 * Where the skin beside an inner corner goes. `skin` lists each place with its `copies` along seams,
 * its `move` along, up and forwards, and the `part`: 1 on the free edge, -1 behind it and 0 on the
 * sheet beyond. Where it hangs free, its `links` hold it, and `share` is how much.
 * `hidden` is how much of the upper and the lower margin the fold covers.
 */
export function innerFold(at, front, faces, rims, amount) {
  const { upper, lower } = rims, [ka, kb] = upper[0];
  const { nodes, triangles } = gather(at, front, faces, rims, p => p[2] >= 0 && hypot(p[0] - ka, p[1] - kb) <= REACH);
  // The free edge is the row of vertices that keeps closest to `ROW` from the opening.
  const [from, to] = [[upper, 10, 1], [lower, 5, -1]].map(([rim, a, up]) => nearest(nodes, ka + a, along(rim, ka + a, 1) + up * ROW));
  const row = rowOf(nodes, from, to, ({ s }) => s < ROW ? 4 * (ROW - s) : s - ROW);
  if (!row) return { skin: [], hidden: null };
  const share = amount ** .7, first = nodes[row[0]].p, last = nodes[row.at(-1)].p;
  // The free edge, from the lid above the lashes round the corner to the lower lid.
  const bends = [first, [ka + 3.8, kb + 3.2], [ka + 3.2, kb - 1.4], last];
  const curve = t => [0, 1].map(k => (1 - t) ** 3 * bends[0][k] + 3 * t * (1 - t) ** 2 * bends[1][k] + 3 * t * t * (1 - t) * bends[2][k] + t ** 3 * bends[3][k]);
  const way = [0];
  for (let i = 1; i < row.length; i++) way.push(way[i - 1] + hypot(...[0, 1, 2].map(k => nodes[row[i]].p[k] - nodes[row[i - 1]].p[k])));
  // Even steps on the curve, so that no part of the edge is long and straight.
  const steps = [0], fine = 60;
  for (let i = 1; i <= fine; i++) steps.push(steps[i - 1] + hypot(...curve(i / fine).map((v, k) => v - curve((i - 1) / fine)[k])));
  const spread = s => {
    let i = 1;
    while (i < fine && steps[i] < s * steps[fine]) i++;
    return curve((i - 1 + (s * steps[fine] - steps[i - 1]) / (steps[i] - steps[i - 1] || 1)) / fine);
  };
  for (const n of nodes) Object.assign(n, { move: [0, 0, 0], hold: !n.skin || n.s < .32 });
  // The row zigzags in the base. A small fold evens that out, without drawing the bend together.
  let even = row.map(i => nodes[i].p);
  for (let pass = 0; pass < 20; pass++) even = even.map((p, k) => k && k < row.length - 1 ? p.map((v, j) => v + (pass % 2 ? -.53 : .5) * ((even[k - 1][j] + even[k + 1][j]) / 2 - v)) : p);
  row.forEach((i, k) => {
    const n = nodes[i], s = k / (row.length - 1), to = spread(lerp(way[k] / way.at(-1), s, .55)), from = n.p.map((v, j) => lerp(v, even[k][j], min(1, 5 * amount)));
    n.edge = true;
    n.move = [lerp(from[0], to[0], share) - n.p[0], lerp(from[1], to[1], share) - n.p[1], share * 1.1 * smoothstep(s, 0, .35) * (1 - smoothstep(s, .7, 1))];
  });
  // Which side of the edge a vertex is on: the underside is what the margin reaches without crossing it.
  const under = new Set(), queue = nodes.flatMap((n, i) => n.skin && n.hold ? [i] : []);
  for (const i of queue) for (const j of nodes[i].links) if (nodes[j].skin && !nodes[j].edge && !under.has(j) && nodes[j].s < 2) {
    under.add(j);
    queue.push(j);
  }
  const free = nodes.flatMap((n, i) => n.hold || n.edge ? [] : [i]), firm = free.map(i => {
    const d = hypot(nodes[i].p[0] - ka, nodes[i].p[1] - kb);
    return under.has(i) ? 0 : .8 * smoothstep(d, HELD, LOOSE) ** 2 + (d > LOOSE + 2 ? 50 : 0);
  });
  for (let pass = 0; pass < 160; pass++) free.forEach((i, k) => {
    const n = nodes[i], sum = [0, 0, 0];
    let all = firm[k];
    for (const j of n.links) {
      const o = nodes[j];
      if (!o.skin) continue;
      const w = 1 / (.2 + hypot(n.p[0] - o.p[0], n.p[1] - o.p[1], n.p[2] - o.p[2]));
      all += w;
      for (let c = 0; c < 3; c++) sum[c] += w * o.move[c];
    }
    if (all) n.move = sum.map(v => v / all);
  });
  // The underside stays behind the edge or on the lids, and never stands free in the opening.
  const edge = row.map(i => [0, 1].map(k => nodes[i].p[k] + nodes[i].move[k])), open = (a, b) => a > ka && b < along(upper, a, 1) && b > along(lower, a, 1);
  const covered = (a, b) => edge.reduce((sum, p, k) => k && (p[1] > b) !== (edge[k - 1][1] > b) && a < lerp(p[0], edge[k - 1][0], (b - p[1]) / (edge[k - 1][1] - p[1])) ? !sum : sum, false);
  for (const i of under) if (!nodes[i].hold) {
    const { p, move } = nodes[i];
    let t = 1;
    while (t > 0 && open(p[0] + t * move[0], p[1] + t * move[1]) && !covered(p[0] + t * move[0], p[1] + t * move[1])) t -= .1;
    nodes[i].move = move.map(v => max(0, t) * v);
  }
  // The sheet lies on the face as it was, and over the opening it spans from rim to rim.
  const span = a => max(along(lower, max(a, ka + 2.5), 2), along(upper, max(a, ka + 2.5), 2));
  const sheet = nodes.flatMap((n, i) => n.skin && !n.hold && !under.has(i) && hypot(...n.move) > 1e-4 ? [i] : []);
  for (const i of sheet) {
    const n = nodes[i], a = n.p[0] + n.move[0], b = n.p[1] + n.move[1];
    n.floor = (open(a, b) ? span(a) : depthOf(nodes, triangles, a, b)) + n.move[2];
    if (!Number.isFinite(n.floor) && hypot(n.p[0] - ka, n.p[1] - kb) > 2 * HELD) n.floor = n.p[2];
    n.depth = Number.isFinite(n.floor) ? n.floor : n.p[2];
  }
  const smooth = (i, amount) => {
    const n = nodes[i], near = [...n.links].filter(j => nodes[j].skin && !under.has(j) && !nodes[j].hold);
    n.depth = max(n.floor, lerp(n.depth, near.reduce((sum, j) => sum + (nodes[j].depth ?? nodes[j].p[2]), 0) / near.length, amount));
  };
  // Where the old skin dips into the corner there is nothing to lie on: the sheet spans that.
  const spans = sheet.filter(i => !Number.isFinite(nodes[i].floor));
  for (let pass = 0; pass < 40; pass++) for (const i of spans) smooth(i, 1);
  for (let pass = 0; pass < 3; pass++) for (const i of sheet) if (!nodes[i].edge) smooth(i, .5 * (1 - smoothstep(hypot(nodes[i].p[0] - ka, nodes[i].p[1] - kb), HELD, LOOSE)));
  const skin = [], one = i => nodes[i].copies.values().next().value;
  nodes.forEach((n, i) => {
    if (!n.skin || hypot(...n.move) < 1e-4) return;
    const below = under.has(i), held = n.hold || i === row[0] || i === row.at(-1) || !below && hypot(n.move[0], n.move[1]) < .8;
    // The free edge hangs from the sheet, not from the margin below it.
    const links = held ? [] : [...n.links].filter(j => nodes[j].skin && (below || !under.has(j) && !nodes[j].hold)).map(one);
    skin[below ? 'push' : 'unshift']({
      copies: [...n.copies], move: [n.move[0], n.move[1], n.depth === undefined ? n.move[2] : n.depth - n.p[2]], part: n.edge ? 1 : below ? -1 : 0,
      // Over the lid its upper end goes with the lid.
      links, share: 1 - smoothstep(n.p[0] + n.move[0], ka + LID[0], ka + LID[1]),
    });
  });
  // The share of each margin, from the corner, that lies behind the fold.
  const [above, below] = [upper, lower].map(rim => {
    let hidden = 0, length = 0;
    for (let i = 1; i < rim.length; i++) {
      length += hypot(rim[i][0] - rim[i - 1][0], rim[i][1] - rim[i - 1][1], rim[i][2] - rim[i - 1][2]);
      if (covered(rim[i][0], rim[i][1])) hidden = length;
    }
    return hidden / length;
  });
  return { skin, hidden: { above, below } };
}
