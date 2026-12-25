// The gums around teeth that moved. The sheet follows the necks, runs evenly
// through the space between two teeth, and closes to a ridge where one is gone.
import { Vector3 } from 'three';
import { archOf, axesOf } from './arrange.mjs';

const MM = .001;
export const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
// Place across the sheet, from the fold under the lip (0) over the margins of the
// neck (.46 and .54) to the midline of the palate or the floor (1).
export const zoneAt = (uv, i) => (((1 - uv.getY(i)) % .5) - .002) / .496;

/**
 * Move `points` (flat, fitted bind space) with the crowns. `upper(i)` tells the
 * jaw of a vertex and `recession` how far age has drawn the margin back, in mm.
 * Returns how much of a ridge each vertex has become.
 */
export function fitGums(points, uv, crowns, matrices, upper, { gone, recession, tilt }) {
  const axes = axesOf(tilt), { up } = axes, ridge = new Float32Array(uv.count), p = new Vector3(), a = new Vector3(), b = new Vector3();
  for (const jaw of [1, -1]) {
    const own = crowns.filter(crown => crown.jaw === jaw), arch = archOf(own, axes);
    const row = own.map(crown => ({ crown, matrix: matrices.get(crown), at: arch.nearest(crown.centre)[0], neck: crown.centre.clone().addScaledVector(crown.up, crown.height / 2) }))
      .sort((x, y) => x.at - y.at);
    for (let i = 0; i < uv.count; i++) {
      if (upper(i) !== (jaw > 0)) continue;
      p.fromArray(points, 3 * i);
      const [s, far] = arch.nearest(p), zone = zoneAt(uv, i);
      let k = row.findIndex(({ at }) => at > s);
      k = k < 0 ? row.length : k;
      const before = row[Math.max(0, k - 1)], after = row[Math.min(row.length - 1, k)], share = before === after ? 0 : (s - before.at) / (after.at - before.at);
      const t = smooth(.15, .85, share), deep = jaw * (p.dot(up) - before.neck.dot(up) * (1 - share) - after.neck.dot(up) * share) / MM;
      const hold = (1 - smooth(1.5, 9, deep)) * (1 - smooth(6, 14, far / MM));
      const closest = share < .5 ? before : after;
      if (gone.has(closest.crown.number) && zone > .27 && zone < .66) {
        const { crown } = closest, side = p.clone().sub(crown.centre), x = Math.abs(side.dot(crown.along)) / (.5 * crown.width);
        const lone = n => gone.has((share < .5 ? row[k - 1 + n] : row[k + n])?.crown.number), outer = side.dot(crown.along) * (crown.side === 'l' ? 1 : -1) > 0 ? 1 : -1;
        // The bone has gone with the root: the ridge is lower and thinner than the
        // gum was, and highest next to the neighbours that still hold it.
        const w = (lone(outer) ? 1 : 1 - smooth(.72, 1.12, x)) * smooth(.27, .36, zone) * (1 - smooth(.58, .66, zone));
        const u = Math.max(-1, Math.min(1, (.5 - zone) / .13)), front = crown.number % 10 < 4;
        const half = crown.depth * (front ? .40 : .36), across = Math.sin(.5 * Math.PI * u) * half - (front ? .12 : 0) * crown.depth;
        const height = crown.height / 2 + (.5 + 1.1 * (1 - x * x * .6) + 3.4 * (1 - Math.cos(.5 * Math.PI * u))) * MM;
        a.copy(crown.centre).addScaledVector(crown.along, side.dot(crown.along)).addScaledVector(crown.out, across).addScaledVector(crown.up, height);
        p.lerp(a, w);
        ridge[i] = w;
      }
      const margin = smooth(.30, .42, zone) * (1 - smooth(.56, .64, zone));
      a.copy(p).applyMatrix4(before.matrix).sub(p);
      b.copy(p).applyMatrix4(after.matrix).sub(p);
      const apart = Math.max(0, b.clone().sub(a).dot(arch.direction((before.at + after.at) / 2)) / MM);
      p.addScaledVector(a.lerp(b, t), hold);
      // A papilla that no longer reaches a contact is low and blunt.
      const middle = 1 - (2 * share - 1) ** 2;
      p.addScaledVector(up, jaw * MM * margin * (recession + Math.min(1.8, .75 * apart) * middle ** 3));
      p.toArray(points, 3 * i);
    }
  }
  return ridge;
}

/** Normals of a flat list of points, without seams where vertices share a place. */
export function normalsOf(points, index, same) {
  const normals = new Float64Array(points.length), a = new Vector3(), b = new Vector3(), c = new Vector3();
  for (let f = 0; f < index.count; f += 3) {
    const ids = [index.getX(f), index.getX(f + 1), index.getX(f + 2)];
    a.fromArray(points, 3 * ids[0]);
    b.fromArray(points, 3 * ids[1]).sub(a);
    c.fromArray(points, 3 * ids[2]).sub(a);
    b.cross(c);
    for (const i of ids) for (let k = 0; k < 3; k++) normals[3 * same[i] + k] += b.getComponent(k);
  }
  const out = new Float64Array(points.length);
  for (let i = 0; i < same.length; i++) a.fromArray(normals, 3 * same[i]).normalize().toArray(out, 3 * i);
  return out;
}

/** For each vertex the first one at the same place. */
export function samePlace(points) {
  const first = new Map(), same = new Uint32Array(points.length / 3);
  for (let i = 0; i < same.length; i++) {
    const key = [0, 1, 2].map(k => Math.round(points[3 * i + k] * 1e6)).join();
    if (!first.has(key)) first.set(key, i);
    same[i] = first.get(key);
  }
  return same;
}
