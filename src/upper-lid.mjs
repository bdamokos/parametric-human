// The skin between the upper margin and the brow: a crease close to the lashes, a lid
// without one, and a hood that hangs over the crease. Two rows of vertices make the
// fold. The lower one is its bottom, the upper one the edge of the skin that hangs in
// front of it, and the rows below and above share the way evenly. What the base leaves
// hollow under the brow fills up behind a round line from brow to lashes.
import { MathUtils } from 'three';
import { along, depthOf, gather, nearest, rowOf } from './lid-skin.mjs';

const { smoothstep, lerp } = MathUtils, { hypot, max, min, sqrt } = Math;
const TOP = 12;                   // where the lid ends below the brow, above its margin
const BOTTOM = 3.7, EDGE = 4.4;   // the two rows of the fold in the base
const FIRM = .3;                  // the skin this close to the margin stays
// Height of a full hood from the middle of the eye, along to the temple: over the
// inner third it is the crease of the base, beside the corner it reaches the lashes.
const HOOD = [[-14, 2.3], [-12, 3.0], [-9, 4.0], [-6, 4.75], [-3, 5.25], [0, 5.4], [3, 4.95], [6, 3.7], [9, 2.0], [12, .1], [15, -1.6], [19, -2.2], [24, -2.8]];

/**
 * Where the skin of the upper lid goes, as `moves` of [vertex, along, up, forwards], and `sheet`,
 * the part that a closing lid draws out evenly, with its neighbours. `low` and `hood` go from 0 to 1.
 */
export function upperLid(at, front, faces, rims, { low = 0, hood = 0 }) {
  const { upper } = rims, over = a => along(upper, a, 1), end = upper.at(-1)[0];
  const { nodes, triangles } = gather(at, front, faces, rims, ([a, b, c]) => a > -20 && a < 30 && b > -15 && b < 24 && c > -9);
  for (const n of nodes) n.t = n.p[1] - over(n.p[0]);
  const rowAt = (t, free) => {
    const list = nodes.map((n, i) => free(i) ? n : { ...n, skin: false });
    return rowOf(list, nearest(list, -11, over(-11) + t), nearest(list, end + 1, over(end) + t), n => n.t - t);
  };
  const bottom = rowAt(BOTTOM, () => true), edge = bottom && rowAt(EDGE, i => !bottom.includes(i));
  if (!edge) return { moves: [], sheet: [] };
  const line = row => row.map(i => [nodes[i].p[0], nodes[i].t]).sort((p, q) => p[0] - q[0]), bottoms = line(bottom), edges = line(edge);

  // Depth of the skin as it was at a height above the margin.
  const skin = (a, t) => depthOf(nodes, triangles, a, over(a) + (a < end ? max(t, FIRM) : t));
  const brow = a => (skin(a - 2.5, TOP) + 2 * skin(a, TOP) + skin(a + 2.5, TOP)) / 4;
  const lower = smoothstep(low, 0, .55), gone = smoothstep(low, .5, 1), moves = [], sheet = [], one = i => nodes[i].copies.values().next().value;
  for (const n of nodes) {
    const [a, , c] = n.p, { t } = n;
    if (!n.skin || a < end && t < -.05 || t > TOP + 3) continue;
    const inner = smoothstep(a, -17, -9), beside = smoothstep(a, end, end + 5), ends = 1 - smoothstep(a, end + 2, end + 11);
    const hung = hood * smoothstep(a, -15, -4), way = max(lower * (1 - smoothstep(a, end - 2, end + 5)), hung * ends) * inner, full = max(lower, .8 * hung) * inner * (1 - smoothstep(a, 14, 23));
    // The two rows as they were, the new height of the fold, and the two rows there.
    const [p, q] = [along(bottoms, a, 1), along(edges, a, 1)], fold = min(lerp(p, 1.3 - .5 * gone, lower), lerp(p, along(HOOD, a, 1) - over(a), hung));
    const s = lerp(q, fold + lerp(-.15, .5, gone * (1 - hung)), way), r = lerp(p, max(lerp(.35, -9, beside), fold + .3 * hung), way);
    // Beside the outer corner all of the skin slides along, less and less down to the cheek.
    const rest = min(0, s - q) * smoothstep(a, end + .5, end + 5);
    const up = t < 0 ? t + rest * smoothstep(t, -11, 0) : t < p ? lerp(rest, r, t / p) : t < q ? lerp(r, s, (t - p) / (q - p)) : t < TOP ? lerp(s, TOP, (t - q) / (TOP - q)) : t;
    const high = lerp(smoothstep(t, p, q), smoothstep(up - fold, -.9, .9), beside), firm = a < end && t < FIRM;
    // Beside the corners the skin close to the margin turns away and has no depth.
    const or = (depth, other) => Number.isFinite(depth) ? depth : other, root = or(skin(a, a < end ? .55 : 0), along(upper, a, 2));
    const now = firm ? c : or(skin(a, up), lerp(root, c, max(0, min(1, up / t)))), top = brow(a);
    if (!Number.isFinite(top)) continue;
    const round = top - (top - root) * (1 - min(1, max(0, up - .55) / (TOP - .55))) ** 1.5 - now;
    const fill = full * .5 * (round + sqrt(round * round + .09)) * lerp(lerp(gone, 1, beside), 1, high) * (1 - smoothstep(up, TOP - 2, TOP + 2)) * smoothstep(up, 0, .8);
    const ledge = high * (1 - smoothstep(up - fold, 0, 7)) * inner * (1 - smoothstep(a, end + 2, end + 9)) * max(1.1 * lower * (1 - gone), 1.3 * hung);
    const move = [0, up - t, now - c + fill + ledge];
    if (hypot(...move) < 1e-4) continue;
    for (const v of n.copies) moves.push([v, ...move]);
    const share = max(lower, .8 * hung) * inner * (1 - smoothstep(a, end - 1, end + 5));
    if (!firm && share > .01) sheet.push({ copies: [...n.copies], links: [...n.links].filter(i => nodes[i].skin).map(one), share, t });
  }
  return { moves, sheet: sheet.sort((p, q) => p.t - q.t).map(({ t, ...rest }) => rest) };
}
