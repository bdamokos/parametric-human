// Where the parts of a hand lie on the unposed skin: joints and their axes, and
// the nail beds. Lengths are in units of a reference hand of 187.6 mm, so 1 is
// close to a millimetre on every base.
import { Vector3 } from 'three';
import { fittedPositions } from '../garment.mjs';
import { plain } from '../geometry.mjs';
import { DIGITS, handModel } from '../shared/hand-model.mjs';

// Wrist to the middle knuckle on the reference hand.
const PALM = 85.4;

export function handUnit(model) {
  return model.bind.middle_01.p.length() / PALM;
}

// The skin of one hand in the frame of the hand joint, with vertex normals and
// triangles. `positions` holds the fitted bind pose of the whole mesh.
export function handSurface(mesh, side, positions = fittedPositions(mesh)) {
  const { index, attributes: { skinIndex, skinWeight, uv } } = mesh.geometry;
  const model = handModel(mesh.skeleton, side), unit = handUnit(model);
  const ofHand = new RegExp('^(hand|thumb|index|middle|ring|pinky)_(.*_)?' + model.side + '$'), own = mesh.skeleton.bones.map(b => ofHand.test(b.name)), joints = plain(skinIndex), weights = plain(skinWeight), step = skinIndex.itemSize;
  const toHand = model.toHand.clone().multiply(mesh.bindMatrix), ids = new Int32Array(positions.length / 3).fill(-1), vertices = [], points = [], coords = [], digit = [], shares = [], p = new Vector3();
  const names = mesh.skeleton.bones.map(b => DIGITS.findIndex(d => b.name.startsWith(d) && !b.name.includes('metacarpal')));
  for (let i = 0; i < positions.length / 3; i++) {
    let share = 0;
    for (let k = step * i; k < step * i + 4; k++) if (own[joints[k]]) share += weights[k];
    if (share < .02) continue;
    const parts = [0, 0, 0, 0, 0];
    for (let k = step * i; k < step * i + 4; k++) if (own[joints[k]] && names[joints[k]] >= 0) parts[names[joints[k]]] += weights[k];
    p.fromArray(positions, 3 * i).applyMatrix4(toHand).divideScalar(unit);
    ids[i] = vertices.length;
    vertices.push(i);
    points.push(p.x, p.y, p.z);
    coords.push(uv ? uv.getX(i) : 0, uv ? uv.getY(i) : 0);
    digit.push(...parts);
    shares.push(share);
  }
  const triangles = [], list = mesh.geometry.userData.fullIndex ?? index;
  const corners = list.isBufferAttribute ? plain(list) : list;
  for (let i = 0; i < corners.length; i += 3) {
    const u = ids[corners[i]], v = ids[corners[i + 1]], w = ids[corners[i + 2]];
    if (u >= 0 && v >= 0 && w >= 0) triangles.push(u, v, w);
  }
  // Split vertices along the texture seam share one normal.
  const weld = new Map(), same = vertices.map((_, i) => {
    const key = [0, 1, 2].map(k => Math.round(points[3 * i + k] * 1e3)).join();
    if (!weld.has(key)) weld.set(key, i);
    return weld.get(key);
  });
  const normals = new Float64Array(points.length), a = new Vector3(), b = new Vector3(), c = new Vector3();
  for (let i = 0; i < triangles.length; i += 3) {
    const [u, v, w] = triangles.slice(i, i + 3);
    a.fromArray(points, 3 * u);
    b.fromArray(points, 3 * v).sub(a);
    c.fromArray(points, 3 * w).sub(a);
    b.cross(c);
    for (const k of [u, v, w]) for (let j = 0; j < 3; j++) normals[3 * same[k] + j] += b.getComponent(j);
  }
  for (let i = 0; i < vertices.length; i++) {
    a.fromArray(normals, 3 * same[i]);
    if (same[i] === i) a.normalize();
    a.toArray(normals, 3 * i);
  }
  return { model, unit, vertices, points: Float64Array.from(points), normals, uv: coords, digit, shares, triangles };
}

// Joints with their axes: `along` bisects the bones on either side, `pad` faces
// the palm side and `across` completes them.
export function handJoints(model) {
  const unit = handUnit(model), result = {};
  for (const digit of DIGITS) {
    const chain = model.digits[digit].filter(h => !h.name.endsWith('_metacarpal'));
    result[digit] = chain.map((h, k) => {
      const next = new Vector3(0, 1, 0).applyQuaternion(h.bindQ), along = next.clone();
      if (k) along.add(new Vector3(0, 1, 0).applyQuaternion(chain[k - 1].bindQ)).normalize();
      const pad = new Vector3(0, 0, 1).applyQuaternion(h.bindQ);
      pad.addScaledVector(along, -pad.dot(along)).normalize();
      const p = h.bindP.clone().divideScalar(unit), length = chain[k + 1] ? chain[k + 1].bindP.distanceTo(h.bindP) / unit : 26;
      return { p, along, next, pad, across: along.clone().cross(pad), length, hinge: h };
    });
  }
  return result;
}

const ARCH = (u, v) => [1, u, v, u * u, u * v, v * v, u * u * v, v * v * v];
// Fit an arch to the dorsal skin around a bed: points of the skin as [x, y, z, how
// far they face up], and the terms of the arch.
export function layBed(skin, { centre, half, base, edge }, power = ARCH) {
  const rows = [];
  for (const [a, b, c, up] of skin) {
    const u = (a - centre) / half, v = (b - base) / (edge - base);
    if (up > .35 && Math.abs(u) < 1.15 && v > -.12 && v < 1.03) rows.push({ u, v, f: power(u, v), c });
  }
  const m = power(0, 0).length, A = Array.from({ length: m }, (_, i) => new Float64Array(m + 1).fill(0).map((_, j) => i === j ? 1e-3 : 0));
  for (const { f, c } of rows) for (let i = 0; i < m; i++) {
    for (let j = 0; j < m; j++) A[i][j] += f[i] * f[j];
    A[i][m] += f[i] * c;
  }
  for (let i = 0; i < m; i++) for (let r = 0; r < m; r++) if (r !== i) {
    const k = A[r][i] / A[i][i];
    for (let j = i; j <= m; j++) A[r][j] -= k * A[i][j];
  }
  const w = A.map((row, i) => row[m] / row[i]);
  const height = (u, v) => power(u, v).reduce((sum, f, i) => sum + f * w[i], 0);
  // How far single points of the middle stand proud of that arch.
  const proud = rows.reduce((most, { u, v, c }) => Math.abs(u) < .5 && v > .12 && v < .95 ? Math.max(most, c - height(u, v)) : most, 0);
  return { height, proud, rows: rows.length };
}

// The bed of each nail, measured on the skin: a frame at the last joint, the
// half width, the cuticle and the edge of the bed, and the height of the bed
// as a smooth surface. `x` runs across, `y` towards the tip, `z` out of the nail.
export function nailBeds(surface) {
  const joints = handJoints(surface.model), { points, normals, digit } = surface, p = new Vector3(), n = new Vector3();
  return DIGITS.map((name, d) => {
    const joint = joints[name][2], y = joint.next, z = new Vector3(0, 0, -1).applyQuaternion(joint.hinge.bindQ), x = y.clone().cross(z);
    const skin = [];
    let tip = 0, left = 0, right = 0;
    for (let i = 0; i < points.length / 3; i++) {
      if (digit[5 * i + d] < .5) continue;
      p.fromArray(points, 3 * i).sub(joint.p);
      n.fromArray(normals, 3 * i);
      const q = [p.dot(x), p.dot(y), p.dot(z), n.dot(z)];
      if (q[1] < 2) continue;
      skin.push(q);
      tip = Math.max(tip, q[1]);
      if (q[1] > 12 && q[1] < 20) {
        left = Math.min(left, q[0]);
        right = Math.max(right, q[0]);
      }
    }
    const thumb = d === 0, centre = .5 * (left + right), half = (thumb ? .345 : .32) * (right - left);
    const base = tip * (thumb ? .5 : .425), edge = tip * (thumb ? .925 : .905);
    return { digit: name, joint, x, y, z, centre, half, base, edge, tip, ...layBed(skin, { centre, half, base, edge }) };
  });
}
