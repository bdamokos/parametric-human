// Lay pieces of cloth on the outside of a garment that is already cut, wherever that
// is: round the neck, over a shoulder or across the waist.
import { Vector3 } from 'three';
import { triangleCells } from '../shared/closest.mjs';

// Returns the point `lift` metres off the cloth nearest to `p`, and `n` as the way it
// faces there. `meshes` lie as they were cut. `skip(mesh, i)` leaves out what is not to lie on.
export function outside(meshes, skip = () => false) {
  const corners = [], normals = [];
  for (const mesh of meshes) {
    const { index, attributes: { position, normal } } = mesh.geometry, off = Uint8Array.from({ length: position.count }, (_, i) => skip(mesh, i) ? 1 : 0);
    for (let k = 0; k < index.count; k += 3) {
      const face = [0, 1, 2].map(c => index.getX(k + c));
      if (face.some(i => off[i])) continue;
      for (const i of face) {
        corners.push(position.getX(i), position.getY(i), position.getZ(i));
        normals.push(normal.getX(i), normal.getY(i), normal.getZ(i));
      }
    }
  }
  const size = .03, flat = Float64Array.from(corners), cells = triangleCells(flat, size), limit = { least: Infinity }, spot = new Vector3(), a = new Vector3(), b = new Vector3(), c = new Vector3(), share = new Vector3(), e = new Vector3(), f = new Vector3();
  let best = -1, from;
  const visit = (n, at) => {
    const d = Math.hypot(at[0] - from.x, at[1] - from.y, at[2] - from.z);
    if (d >= limit.least) return;
    limit.least = d; best = n; spot.fromArray(at);
  };
  return function lie(p, lift, n = new Vector3()) {
    from = p; best = -1; limit.least = Infinity;
    cells.begin();
    for (let ring = 0; (ring - 1) * size <= Math.min(limit.least, .4); ring++) cells.ring(p.x, p.y, p.z, ring, limit, visit);
    if (best < 0) return p.clone();
    a.fromArray(flat, 9 * best); b.fromArray(flat, 9 * best + 3); c.fromArray(flat, 9 * best + 6);
    const all = e.subVectors(b, a).cross(f.subVectors(c, a)), area = all.lengthSq() || 1e-18, face = all.clone();
    share.set(e.subVectors(b, spot).cross(f.subVectors(c, spot)).dot(face) / area, e.subVectors(c, spot).cross(f.subVectors(a, spot)).dot(face) / area, 0);
    share.z = 1 - share.x - share.y;
    n.set(0, 0, 0);
    for (let k = 0; k < 3; k++) n.addScaledVector(e.fromArray(normals, 9 * best + 3 * k), share.getComponent(k));
    n.normalize();
    return spot.clone().addScaledVector(n, lift);
  };
}

// How far a garment reaches out from an upright line, in every direction, between two
// heights: the way round for a sash. Hollows are spanned, as by a tight cloth.
export function girdle(points, middle, low, high, count = 96) {
  const reach = new Float64Array(count), angle = 2 * Math.PI / count;
  for (const { x, y, z } of points) {
    if (y < low || y > high) continue;
    for (let k = 0; k < count; k++) {
      const a = k * angle - Math.PI;
      reach[k] = Math.max(reach[k], (x - middle.x) * Math.sin(a) + (z - middle.z) * Math.cos(a));
    }
  }
  // The corners of the hull of its tangents, as a smooth radius.
  const radius = Float64Array.from(reach, (r, k) => {
    let least = Infinity;
    for (let j = 0; j < count; j++) {
      const c = Math.cos((j - k) * angle);
      if (c > .05) least = Math.min(least, reach[j] / c);
    }
    return least;
  });
  return a => {
    const t = ((a + Math.PI) / angle % count + count) % count, k = Math.floor(t), u = t - k;
    return radius[k] * (1 - u) + radius[(k + 1) % count] * u;
  };
}

/** Tells the stitches of a sleeve, or the skin of an arm, for `outside`. */
export const onArm = most => (mesh, i) => {
  const { skinIndex, skinWeight } = mesh.geometry.attributes, { bones } = mesh.skeleton;
  let share = 0;
  for (let j = 0; j < 4; j++) if (/arm|hand|thumb|index|middle|ring|pinky/.test(bones[skinIndex.getComponent(i, j)].name)) share += skinWeight.getComponent(i, j);
  return share > most;
};
