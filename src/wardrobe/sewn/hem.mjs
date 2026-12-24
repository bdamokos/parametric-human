// Keeps the lower part of a sewn top off the trousers. The points and normals
// of the trousers around a stitch blend into one smooth surface, so the hem
// comes to rest on it without a jump. What it does depends on the pose alone.
import { MathUtils } from 'three';

const reach = .035, gap = .0035, deepest = .045, cell = reach;

// Bone matrices from the bind pose to the pose, in the frame of the root.
export function palette({ skeleton, root }, out) {
  const r = root.matrixWorld.clone().invert(), m = r.clone();
  skeleton.bones.forEach((bone, j) => {
    const e = m.multiplyMatrices(r, bone.matrixWorld).multiply(skeleton.boneInverses[j]).elements;
    for (let k = 0; k < 12; k++) out[12 * j + k] = e[k + Math.floor(k / 3)];
  });
  return out;
}

const blend = new Float64Array(12);
export function blended(bones, joints, weights, i) {
  blend.fill(0);
  for (let j = 4 * i; j < 4 * i + 4; j++) {
    const w = weights[j], b = 12 * joints[j];
    if (w) for (let k = 0; k < 12; k++) blend[k] += w * bones[b + k];
  }
  return blend;
}

export function hemRest(figure, { mesh, cloth, arrays: { position: rest, lift } }, belt) {
  const beneath = figure.lod[0].find(m => m.isSkinnedMesh && m.material.name === 'Garment_bottom') ?? figure.lod[0].find(m => m.material.name === 'Human_skin');
  const { position: under, skinIndex: { array: ownJoints }, skinWeight: { array: ownWeights } } = beneath.geometry.attributes;
  const cut = under.array.slice(), low = belt - .34, high = belt + .10, ids = [], eased = [];
  // One point of a surface for each cube of this size.
  function thin(points, from, to, size, count = points.length / 3) {
    const taken = new Set(), found = [];
    for (let i = 0; i < count; i++) {
      const y = points[3 * i + 1], key = Math.round(points[3 * i] / size) + '_' + Math.round(y / size) + '_' + Math.round(points[3 * i + 2] / size);
      if (y < from || y > to || taken.has(key)) continue;
      taken.add(key);
      found.push(i);
    }
    return Int32Array.from(found);
  }
  const legs = thin(cut, low, high + .03, .009), nodes = thin(rest, -Infinity, high + .02, .02, cloth), size = nodes.length;
  // Each stitch takes the surface beneath it from the four nodes around it.
  const slots = 4, near = [], share = [];
  for (let i = 0; i < rest.length / 3; i++) {
    const [x, y, z] = rest.subarray(3 * i, 3 * i + 3);
    if (y > high) continue;
    const close = Array.from({ length: slots }, () => [Infinity, 0]);
    for (let k = 0; k < size; k++) {
      const n = 3 * nodes[k], d = (rest[n] - x) ** 2 + (rest[n + 1] - y) ** 2 + (rest[n + 2] - z) ** 2;
      if (d >= close[slots - 1][0]) continue;
      let at = slots - 1;
      while (at && close[at - 1][0] > d) close[at] = close[--at];
      close[at] = [d, k];
    }
    const w = close.map(([d]) => 1 / (d + 4e-5)), sum = w.reduce((a, b) => a + b);
    ids.push(i);
    eased.push(1 - MathUtils.smoothstep(y, belt + .02, high));
    close.forEach(([, k], j) => { near.push(k); share.push(w[j] / sum); });
  }
  const count = legs.length, bones = new Float64Array(12 * figure.skeleton.bones.length), points = new Float32Array(3 * count), normals = new Float32Array(3 * count);
  const buckets = 4096, start = new Int32Array(buckets + 1), next = new Int32Array(buckets), sorted = new Int32Array(count), bucket = new Int32Array(count);
  const hash = (x, y, z) => ((x * 73856093 ^ y * 19349663 ^ z * 83492791) >>> 0) % buckets, at = v => Math.floor(v / cell);
  const pose = (m, x, y, z, a) => m[a] * x + m[3 + a] * y + m[6 + a] * z;
  function gather() {
    const p = beneath.geometry.attributes.position.array, n = beneath.geometry.attributes.normal.array;
    start.fill(0);
    for (let k = 0; k < count; k++) {
      const i = legs[k], q = 3 * i, m = blended(bones, ownJoints, ownWeights, i);
      for (let a = 0; a < 3; a++) {
        points[3 * k + a] = pose(m, p[q], p[q + 1], p[q + 2], a) + m[9 + a];
        normals[3 * k + a] = pose(m, n[q], n[q + 1], n[q + 2], a);
      }
      start[1 + (bucket[k] = hash(at(points[3 * k]), at(points[3 * k + 1]), at(points[3 * k + 2])))]++;
    }
    for (let s = 0; s < buckets; s++) next[s] = start[s + 1] += start[s];
    for (let k = count; k--;) sorted[--next[bucket[k]]] = k;
  }
  // The surface beneath a node as a plane: its normal, how far out it lies
  // along it, and how sure that is.
  const planes = new Float64Array(5 * size), cells = new Int32Array(27);
  function lay(k, X, Y, Z) {
    let total = 0, depth = 0, u = 0, v = 0, w = 0, seen = 0;
    for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (let c = -1; c < 2; c++) {
      const s = hash(at(X) + a, at(Y) + b, at(Z) + c);
      let known = false;
      for (let j = 0; j < seen; j++) if (cells[j] === s) known = true;
      if (known) continue;
      cells[seen++] = s;
      for (let j = start[s]; j < start[s + 1]; j++) {
        const l = 3 * sorted[j], dx = X - points[l], dy = Y - points[l + 1], dz = Z - points[l + 2], d = (dx * dx + dy * dy + dz * dz) / (reach * reach);
        if (d >= 1) continue;
        const part = (1 - d) ** 4;
        total += part;
        depth += part * (dx * normals[l] + dy * normals[l + 1] + dz * normals[l + 2]);
        u += part * normals[l]; v += part * normals[l + 1]; w += part * normals[l + 2];
      }
    }
    const length = Math.sqrt(u * u + v * v + w * w), sure = total > 1e-4 ? Math.min(1, total * 4) * MathUtils.smoothstep(length / total, .3, .6) : 0, o = 5 * k;
    planes[o + 4] = sure;
    if (!sure) return;
    planes[o] = u /= length; planes[o + 1] = v /= length; planes[o + 2] = w /= length;
    planes[o + 3] = u * X + v * Y + w * Z - depth / total;
  }
  return function settle() {
    const { position: { array: p }, skinIndex: { array: joints }, skinWeight: { array: weights } } = mesh.geometry.attributes;
    palette(figure, bones);
    gather();
    for (let k = 0; k < size; k++) {
      const q = 3 * nodes[k], m = blended(bones, joints, weights, nodes[k]);
      lay(k, pose(m, p[q], p[q + 1], p[q + 2], 0) + m[9], pose(m, p[q], p[q + 1], p[q + 2], 1) + m[10], pose(m, p[q], p[q + 1], p[q + 2], 2) + m[11]);
    }
    for (let k = 0; k < ids.length; k++) {
      let sure = 0;
      for (let j = slots * k; j < slots * (k + 1); j++) sure += share[j] * planes[5 * near[j] + 4];
      if (sure < .01) continue;
      const i = ids[k], q = 3 * i, m = blended(bones, joints, weights, i), x = p[q], y = p[q + 1], z = p[q + 2];
      const X = m[0] * x + m[3] * y + m[6] * z + m[9], Y = m[1] * x + m[4] * y + m[7] * z + m[10], Z = m[2] * x + m[5] * y + m[8] * z + m[11];
      let u = 0, v = 0, w = 0;
      for (let j = slots * k; j < slots * (k + 1); j++) {
        const o = 5 * near[j], push = gap + (lift?.[i] ?? 0) + planes[o + 3] - X * planes[o] - Y * planes[o + 1] - Z * planes[o + 2];
        if (push <= 0 || !planes[o + 4]) continue;
        const s = share[j] * planes[o + 4] * Math.min(deepest, push);
        u += s * planes[o]; v += s * planes[o + 1]; w += s * planes[o + 2];
      }
      u *= eased[k]; v *= eased[k]; w *= eased[k];
      if (!(u || v || w)) continue;
      // Back into the bind pose through the inverse of the blend.
      const A = m[4] * m[8] - m[7] * m[5], B = m[7] * m[2] - m[1] * m[8], C = m[1] * m[5] - m[4] * m[2], D = m[0] * A + m[3] * B + m[6] * C;
      if (Math.abs(D) < .02) continue;
      p[q] += (A * u + (m[6] * m[5] - m[3] * m[8]) * v + (m[3] * m[7] - m[6] * m[4]) * w) / D;
      p[q + 1] += (B * u + (m[0] * m[8] - m[6] * m[2]) * v + (m[6] * m[1] - m[0] * m[7]) * w) / D;
      p[q + 2] += (C * u + (m[3] * m[2] - m[0] * m[5]) * v + (m[0] * m[4] - m[3] * m[1]) * w) / D;
    }
  };
}
