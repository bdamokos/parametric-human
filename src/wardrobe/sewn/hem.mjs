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
  for (let j = 4 * i; j < 4 * i + 4; j++) if (weights[j]) for (let k = 0, b = 12 * joints[j], w = weights[j]; k < 12; k++) blend[k] += w * bones[b + k];
  return blend;
}

export function hemRest(figure, { mesh, arrays: { position: rest, lift } }, belt) {
  const beneath = figure.lod[0].find(m => m.isSkinnedMesh && m.material.name === 'Garment_bottom') ?? figure.lod[0].find(m => m.material.name === 'Human_skin');
  const { position: under, normal: facing, skinIndex: { array: ownJoints }, skinWeight: { array: ownWeights } } = beneath.geometry.attributes;
  const cut = under.array.slice(), low = belt - .34, high = belt + .10, ids = [], eased = [];
  for (let i = 0; i < rest.length / 3; i++) if (rest[3 * i + 1] < high) {
    ids.push(i);
    eased.push(1 - MathUtils.smoothstep(rest[3 * i + 1], belt + .02, high));
  }
  // Points of the trousers about 9 mm apart, once each.
  const taken = new Set(), legs = [];
  for (let i = 0; i < cut.length / 3; i++) {
    const [x, y, z] = cut.subarray(3 * i, 3 * i + 3), key = Math.round(x / .009) + '_' + Math.round(y / .009) + '_' + Math.round(z / .009);
    if (y < low || y > high + .03 || taken.has(key)) continue;
    taken.add(key);
    legs.push(i);
  }
  const count = legs.length, bones = new Float64Array(12 * figure.skeleton.bones.length), points = new Float32Array(3 * count), normals = new Float32Array(3 * count);
  const slots = 4096, start = new Int32Array(slots + 1), sorted = new Int32Array(count), slot = new Int32Array(count);
  const hash = (x, y, z) => ((x * 73856093 ^ y * 19349663 ^ z * 83492791) >>> 0) % slots, at = v => Math.floor(v / cell);
  function gather() {
    const p = beneath.geometry.attributes.position.array, n = beneath.geometry.attributes.normal.array;
    start.fill(0);
    for (let k = 0; k < count; k++) {
      const i = legs[k], m = blended(bones, ownJoints, ownWeights, i), x = p[3 * i], y = p[3 * i + 1], z = p[3 * i + 2], u = n[3 * i], v = n[3 * i + 1], w = n[3 * i + 2];
      for (let a = 0; a < 3; a++) {
        points[3 * k + a] = m[a] * x + m[3 + a] * y + m[6 + a] * z + m[9 + a];
        normals[3 * k + a] = m[a] * u + m[3 + a] * v + m[6 + a] * w;
      }
      start[1 + (slot[k] = hash(at(points[3 * k]), at(points[3 * k + 1]), at(points[3 * k + 2])))]++;
    }
    for (let s = 0; s < slots; s++) start[s + 1] += start[s];
    const next = start.slice();
    for (let k = 0; k < count; k++) sorted[next[slot[k]]++] = k;
  }
  const cells = new Int32Array(27);
  return function settle() {
    const { position: { array: p }, skinIndex: { array: joints }, skinWeight: { array: weights } } = mesh.geometry.attributes;
    palette(figure, bones);
    gather();
    for (let k = 0; k < ids.length; k++) {
      const i = ids[k], q = 3 * i, m = blended(bones, joints, weights, i), x = p[q], y = p[q + 1], z = p[q + 2];
      const X = m[0] * x + m[3] * y + m[6] * z + m[9], Y = m[1] * x + m[4] * y + m[7] * z + m[10], Z = m[2] * x + m[5] * y + m[8] * z + m[11];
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
          const share = (1 - d) ** 4;
          total += share;
          depth += share * (dx * normals[l] + dy * normals[l + 1] + dz * normals[l + 2]);
          u += share * normals[l]; v += share * normals[l + 1]; w += share * normals[l + 2];
        }
      }
      const size = Math.sqrt(u * u + v * v + w * w);
      if (!(total > 1e-4) || size < .35 * total) continue;
      // Far from every point of the trousers the push fades out.
      const push = Math.min(deepest, gap + (lift?.[i] ?? 0) - depth / total) * eased[k] * Math.min(1, total * 4) / size;
      if (push <= 0) continue;
      u *= push; v *= push; w *= push;
      // Back into the bind pose through the inverse of the blend.
      const A = m[4] * m[8] - m[7] * m[5], B = m[7] * m[2] - m[1] * m[8], C = m[1] * m[5] - m[4] * m[2], D = m[0] * A + m[3] * B + m[6] * C;
      if (Math.abs(D) < .02) continue;
      p[q] += (A * u + (m[6] * m[5] - m[3] * m[8]) * v + (m[3] * m[7] - m[6] * m[4]) * w) / D;
      p[q + 1] += (B * u + (m[0] * m[8] - m[6] * m[2]) * v + (m[6] * m[1] - m[0] * m[7]) * w) / D;
      p[q + 2] += (C * u + (m[3] * m[2] - m[0] * m[5]) * v + (m[0] * m[4] - m[3] * m[1]) * w) / D;
    }
  };
}
