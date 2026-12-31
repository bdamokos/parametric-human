// The skin round a raised arm. Joints alone bend the shoulder like a tube: a bag
// hangs out at the back of the arm, with a notch under it. The base holds one
// target for each side that draws both into the line from the flank to the arm and
// hollows the armpit. Here it follows the arm, and clothes over it follow the skin.
import { Float32BufferAttribute, MathUtils, Vector3 } from 'three';
import { attachTargets, plain, turnedNormals } from '../geometry.mjs';
import { fittedPositions, triangleGrid } from '../garment.mjs';
import { shoulderGirdle } from './shoulder-girdle.mjs';

const { smoothstep } = MathUtils, { floor, hypot, min, max } = Math;
export const RAISED = { l: 'raised_l', r: 'raised_r' };

/** Share of the target for an upper arm whose direction against the chest has this height: 0 up to level, 1 straight up. */
export const raisedShare = up => smoothstep(up, -.05, 1.02);

/** Drive the targets of a figure whose base has them. Null for any other. */
export function raiseArms({ skeleton }, meshes) {
  const all = meshes.filter(({ morphTargetDictionary: names }) => names?.[RAISED.l] !== undefined);
  if (!all.length) return null;
  return shoulderGirdle(skeleton).fitShaft((side, _, up) => {
    const share = raisedShare(up);
    for (const { morphTargetDictionary: names, morphTargetInfluences: now } of all) now[names[RAISED[side]]] = share;
  });
}

// Close cloth moves as the very skin under it does. Loose cloth takes the mean move
// of the skin round it, over a wider patch the farther it hangs.
const REACH = .06, CELL = .03, SPREAD = .012, LOOSE = [.012, .028];

/** Hand the targets of the skin on to the clothes over it, in the resting pose. */
export function* raiseClothes(skin, clothes, own) {
  const { geometry, morphTargetDictionary: names } = skin, points = fittedPositions(skin);
  const targets = Object.values(RAISED).map(name => plain(geometry.morphAttributes.position[names[name]]));
  const nearest = triangleGrid(geometry, points, plain(geometry.userData.fullIndex ?? geometry.index), .025);
  // The skin that moves, and what lies a hand's breadth round it.
  const low = [9, 9, 9], high = [-9, -9, -9], cells = new Map(), key = (x, y, z) => (x * 1024 + y) * 1024 + z;
  const within = (p, k) => [0, 1, 2].every(c => p[k + c] > low[c] - .08 && p[k + c] < high[c] + .08);
  for (let k = 0; k < points.length; k += 3) if (targets.some(by => by[k] || by[k + 1] || by[k + 2])) for (let c = 0; c < 3; c++) {
    low[c] = min(low[c], points[k + c]);
    high[c] = max(high[c], points[k + c]);
  }
  for (let k = 0; k < points.length; k += 3) if (within(points, k)) {
    const cell = key(floor(points[k] / CELL), floor(points[k + 1] / CELL), floor(points[k + 2] / CELL));
    if (!cells.has(cell)) cells.set(cell, []);
    cells.get(cell).push(k);
  }
  const here = new Vector3(), part = new Vector3();
  for (const mesh of clothes) {
    const at = fittedPositions(mesh), moved = targets.map(() => new Float32Array(at.length));
    let any = false;
    for (let k = 0; k < at.length; k += 3) {
      if (k % 6000 === 5997) yield;
      if (!within(at, k)) continue;
      const hit = nearest(here.fromArray(at, k), REACH);
      if (!hit) continue;
      const least = hit.point.distanceTo(here), loose = smoothstep(least, ...LOOSE), reach = 1.5 * (least + SPREAD), near = [];
      hit.triangle.getBarycoord(hit.point, part);
      const mix = hit.ids.map((i, c) => [3 * i, (1 - loose) * part.getComponent(c)]);
      let sum = 0;
      if (loose) {
        const [x, y, z] = [0, 1, 2].map(c => floor(at[k + c] / CELL)), wide = Math.ceil(reach / CELL);
        for (let u = x - wide; u <= x + wide; u++) for (let v = y - wide; v <= y + wide; v++) for (let w = z - wide; w <= z + wide; w++) for (const j of cells.get(key(u, v, w)) ?? []) {
          const share = max(0, 1 - hypot(points[j] - at[k], points[j + 1] - at[k + 1], points[j + 2] - at[k + 2]) / reach) ** 2;
          if (share) { near.push([j, share]); sum += share; }
        }
        for (const [j, share] of near) mix.push([j, loose * share / sum]);
      }
      targets.forEach((by, t) => {
        for (const [j, share] of mix) for (let c = 0; c < 3; c++) if (by[j + c]) { moved[t][k + c] += share * by[j + c]; any = true; }
      });
    }
    if (!any) continue;
    yield;
    const tilts = turnedNormals(mesh, at, moved, {}, true);
    attachTargets(mesh, Object.values(RAISED).map((name, t) => ({ name, move: new Float32BufferAttribute(moved[t], 3), tilt: new Float32BufferAttribute(tilts[t], 3) })), undefined, own);
    yield;
  }
}
