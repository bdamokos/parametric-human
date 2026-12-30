import { MathUtils, Vector3 } from 'three';
import { edgeLine, followNeck, neckShape } from './neck-shape.mjs';
import { neckline } from './shirt-collars.mjs';

const { sin, cos, atan2, exp, max, min, PI } = Math;
const { lerp } = MathUtils;

// Up the neck and round the fold: share of the height above the seam and
// distance from the skin.
const tube = [[0, .0036], [.2, .0042], [.4, .0038], [.6, .0029], [.8, .0024], [.93, .0024], [.985, .0030], [1, .0046], [.99, .0062], [.95, .0074]];
// Then down beside it to the hem.
const fall = 8;

// The mean over neighbours in a closed row of numbers.
const blur = (list, width) => list.map((_, i) => {
  let sum = 0, total = 0;
  for (let d = -12; d <= 12; d++) {
    const w = exp(-.5 * (d / width) ** 2);
    sum += w * list[(i + d + list.length) % list.length];
    total += w;
  }
  return sum / total;
});
// The highest of the neighbours in such a row.
const highest = (list, reach) => list.map((_, i) => max(...Array.from({ length: 2 * reach + 1 }, (_, k) => list[(i + k - reach + list.length) % list.length])));

// A ribbed tube knitted up from the neck seam. It lies on the neck of the
// wearer up to a finger below the jaw, then turns over itself and hangs close
// to the neck down to its foot, clear of the shoulders. A short neck gets a
// lower collar, not one inside the chin.
export function foldedNeck(ctx) {
  const { grid, level, main, trim, figure, body, neck } = ctx;
  const at = neckline(ctx, true), shape = neckShape(figure, body), ribs = level ? 40 : 64, wide = level ? 3 : 5;
  const front = at(0, 0, 0).y, back = at(PI, 0, 0).y;
  const top = edgeLine(shape, { front: front + .054, back: back + .046, room: .011, floor: a => at(a, 0, 0).y + .024 });
  const base = trim.clone().multiplyScalar(.69), hem = main.clone().multiplyScalar(.8), last = tube.length + fall + 1;
  // The ribs run straight down: the place on the seam under one of them.
  const stations = Array.from({ length: 2 * ribs }, (_, i) => {
    const a = (i / ribs - 1) * PI, { x, z } = shape.at(a, at(a, 0, 0).y, .010), below = atan2(x, z - neck.z);
    return { a, below, seam: at(below, 0, 0) };
  });
  const ups = blur(stations.map(({ a, seam }) => max(top(a), seam.y + .012)), level ? 2 : 3);
  // The hem runs evenly along the seam, and as far out as the foot of the tube needs.
  const hems = blur(highest(stations.map(({ seam }) => seam.y), wide - 1), .8 * wide).map((y, i) => min(y, ups[i] - .010));
  const outs = blur(highest(stations.map(({ seam }) => max(.0095, .7 * shape.off(seam) + .0055)), wide), wide);
  const columns = [...stations, stations[0]].map(({ a, below, seam }, i) => {
    const k = i % stations.length, up = ups[k], wall = tube.map(([share, off]) => shape.at(a, lerp(seam.y, up, share), off));
    const from = wall.at(-1), foot = shape.at(a, hems[k], outs[k]), out = new Vector3(sin(a), 0, cos(a));
    const outer = Array.from({ length: fall }, (_, n) => {
      const w = (n + 1) / fall;
      return from.clone().lerp(foot, w).addScaledVector(out, .0014 * sin(PI * w));
    });
    wall[0].lerp(at(below, 0, -.0008), .5);
    return [at(below, .008, -.0012), ...[...wall, ...outer].map(p => p.addScaledVector(out, i % 2 ? -.0002 : .0002)), foot.clone().addScaledVector(out, -.003).setY(foot.y + .0015)];
  });
  // The fold shows its outer side on both layers.
  grid(2 * ribs, last, (u, v) => columns[Math.round(u * 2 * ribs)][Math.round(v * last)], (u, v) => {
    const row = Math.round(v * last);
    if (!row) return base;
    return (row === last ? hem : main).clone().multiplyScalar(1 + .055 * cos(2 * PI * ribs * u));
  }, { shown: tube.length });
}

// The collar bends with the neck inside it.
export const fitNeck = (details, ctx) => followNeck(details, ctx, .008, .02);
