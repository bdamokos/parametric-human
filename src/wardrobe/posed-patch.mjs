import { Matrix4 } from 'three';

// Work on part of a skinned mesh in its posed shape, then store the result
// in the pattern. Positions go back through each vertex's own blend.
export function posedPatch(mesh) {
  const { geometry, skeleton } = mesh, { position, normal, skinIndex, skinWeight } = geometry.attributes;
  const bones = skeleton.bones.map(() => new Float64Array(12)), stamps = new Int32Array(bones.length).fill(-1);
  const m = new Matrix4(), inverse = new Float64Array(9);
  // The blended matrix of each vertex, kept until the skeleton moves.
  const e = new Float64Array(12 * position.count), seen = new Int32Array(position.count).fill(-1);
  const joints = skinIndex.array, weights = skinWeight.array;
  const posed = new Float64Array(3 * position.count), sums = new Float64Array(3 * position.count);
  let pass = 0, shift = null;
  // What the shapes of the mesh add to the stored points in this pose.
  function shapes() {
    const moves = geometry.morphAttributes.position ?? [], active = moves.flatMap((_, k) => mesh.morphTargetInfluences?.[k] ? [k] : []);
    if (!active.length) return null;
    const out = new Float64Array(3 * position.count);
    for (const k of active) for (let i = 0, w = mesh.morphTargetInfluences[k], { array } = moves[k]; i < out.length; i++) out[i] += w * array[i];
    return out;
  }
  function bone(b) {
    const out = bones[b];
    if (stamps[b] === pass) return out;
    stamps[b] = pass;
    const { elements: a } = m.multiplyMatrices(skeleton.bones[b].matrixWorld, skeleton.boneInverses[b])
      .premultiply(mesh.bindMatrixInverse).multiply(mesh.bindMatrix);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 3; r++) out[3 * c + r] = a[4 * c + r];
    return out;
  }
  function blend(i) {
    const o = 12 * i;
    if (seen[i] === pass) return o;
    seen[i] = pass;
    e.fill(0, o, o + 12);
    for (let j = 4 * i; j < 4 * i + 4; j++) {
      const w = weights[j];
      if (!w) continue;
      const b = bone(joints[j]);
      for (let k = 0; k < 12; k++) e[o + k] += w * b[k];
    }
    return o;
  }
  function invert(o) {
    const a = e[o], b = e[o + 1], c = e[o + 2], d = e[o + 3], f = e[o + 4], g = e[o + 5], h = e[o + 6], k = e[o + 7], l = e[o + 8];
    const x = f * l - g * k, y = g * h - d * l, z = d * k - f * h, det = a * x + b * y + c * z;
    const s = 1 / (Math.abs(det) < .004 ? .004 * (Math.sign(det) || 1) : det);
    inverse[0] = x * s; inverse[1] = (c * k - b * l) * s; inverse[2] = (b * g - c * f) * s;
    inverse[3] = y * s; inverse[4] = (a * l - c * h) * s; inverse[5] = (c * d - a * g) * s;
    inverse[6] = z * s; inverse[7] = (b * h - a * k) * s; inverse[8] = (a * f - b * d) * s;
  }
  function apply(M, o, x, y, z, out, k) {
    out[k] = M[o] * x + M[o + 3] * y + M[o + 6] * z;
    out[k + 1] = M[o + 1] * x + M[o + 4] * y + M[o + 7] * z;
    out[k + 2] = M[o + 2] * x + M[o + 5] * y + M[o + 8] * z;
  }
  // Carry any point of the pattern with the blend of vertex i.
  function carry(i, x, y, z, out, k) {
    const o = blend(i);
    apply(e, o, x, y, z, out, k);
    out[k] += e[o + 9]; out[k + 1] += e[o + 10]; out[k + 2] += e[o + 11];
  }
  function read(i, out = posed, k = 3 * i) {
    const p = position.array, o = 3 * i;
    if (shift) carry(i, p[o] + shift[o], p[o + 1] + shift[o + 1], p[o + 2] + shift[o + 2], out, k);
    else carry(i, p[o], p[o + 1], p[o + 2], out, k);
  }
  return {
    // Call once the skeleton has moved.
    refresh() { pass++; shift = shapes(); },
    carry, read,
    // What the shapes add to coordinate k of the stored points.
    added: k => (shift ? shift[k] : 0),
    // Carry a point rigidly with one bone.
    follow(b, x, y, z, out) {
      const M = bone(b);
      apply(M, 0, x, y, z, out, 0);
      out[0] += M[9]; out[1] += M[10]; out[2] += M[11];
    },
    // Turn a direction with the blend of vertex i.
    rotate(i, x, y, z, out, k) { apply(e, blend(i), x, y, z, out, k); },
    write(i, x, y, z) {
      const o = blend(i);
      invert(o);
      apply(inverse, 0, x - e[o + 9], y - e[o + 10], z - e[o + 11], position.array, 3 * i);
      if (shift) for (let k = 3 * i; k < 3 * i + 3; k++) position.array[k] -= shift[k];
    },
    // The faces round a set of vertices, for shading them. share fades
    // the new shading into the old one at the edge of the set.
    around(ids, share) {
      const inner = new Uint8Array(position.count), index = geometry.index.array, faces = [];
      for (const i of ids) inner[i] = 1;
      for (let k = 0; k < index.length; k += 3) {
        if (inner[index[k]] || inner[index[k + 1]] || inner[index[k + 2]]) faces.push(index[k], index[k + 1], index[k + 2]);
      }
      return { ids: Uint32Array.from(ids), share, faces: Uint32Array.from(faces), points: Uint32Array.from(new Set(faces)) };
    },
    // Light the posed surface. The renderer turns normals by the skinning
    // blend, so store the direction that this blend carries to the true one.
    // amount scales every share.
    shade({ ids, share, faces, points }, amount = 1) {
      for (const i of points) {
        read(i);
        sums[3 * i] = sums[3 * i + 1] = sums[3 * i + 2] = 0;
      }
      const P = posed, S = sums;
      for (let k = 0; k < faces.length; k += 3) {
        const a = 3 * faces[k], b = 3 * faces[k + 1], c = 3 * faces[k + 2];
        const ax = P[a] - P[b], ay = P[a + 1] - P[b + 1], az = P[a + 2] - P[b + 2];
        const cx = P[c] - P[b], cy = P[c + 1] - P[b + 1], cz = P[c + 2] - P[b + 2];
        const x = cy * az - cz * ay, y = cz * ax - cx * az, z = cx * ay - cy * ax;
        S[a] += x; S[a + 1] += y; S[a + 2] += z;
        S[b] += x; S[b + 1] += y; S[b + 2] += z;
        S[c] += x; S[c + 1] += y; S[c + 2] += z;
      }
      const n = normal.array, to = new Float64Array(3);
      for (let j = 0; j < ids.length; j++) {
        const i = ids[j], k = 3 * i, w = amount * (share ? share[j] : 1);
        invert(blend(i));
        const s = 1 / (Math.sqrt(S[k] * S[k] + S[k + 1] * S[k + 1] + S[k + 2] * S[k + 2]) || 1);
        apply(inverse, 0, s * S[k], s * S[k + 1], s * S[k + 2], to, 0);
        const l = w / (Math.sqrt(to[0] * to[0] + to[1] * to[1] + to[2] * to[2]) || 1);
        for (let c = 0; c < 3; c++) n[k + c] = (1 - w) * n[k + c] + l * to[c];
      }
      normal.needsUpdate = true;
    },
  };
}
