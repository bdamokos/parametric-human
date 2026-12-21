import { Matrix4, Vector3 } from 'three';

// Work on part of a skinned mesh in its posed shape, then store the result
// in the pattern. Positions go back through each vertex's own blend.
export function posedPatch(mesh) {
  const { geometry, skeleton } = mesh, { position, normal, skinIndex, skinWeight } = geometry.attributes;
  const bones = skeleton.bones.map(() => new Float64Array(12)), stamps = new Int32Array(bones.length).fill(-1);
  const m = new Matrix4(), v = new Vector3(), e = new Float64Array(12), inverse = new Float64Array(9);
  const joints = skinIndex.array, weights = skinWeight.array;
  const posed = new Float64Array(3 * position.count), sums = new Float64Array(3 * position.count);
  let pass = 0;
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
    e.fill(0);
    for (let j = 4 * i; j < 4 * i + 4; j++) {
      const w = weights[j];
      if (!w) continue;
      const b = bone(joints[j]);
      for (let k = 0; k < 12; k++) e[k] += w * b[k];
    }
  }
  function invert() {
    const [a, b, c, d, f, g, h, k, l] = e;
    const x = f * l - g * k, y = g * h - d * l, z = d * k - f * h, det = a * x + b * y + c * z;
    const s = 1 / (Math.abs(det) < .004 ? .004 * (Math.sign(det) || 1) : det);
    inverse[0] = x * s; inverse[1] = (c * k - b * l) * s; inverse[2] = (b * g - c * f) * s;
    inverse[3] = y * s; inverse[4] = (a * l - c * h) * s; inverse[5] = (c * d - a * g) * s;
    inverse[6] = z * s; inverse[7] = (b * h - a * k) * s; inverse[8] = (a * f - b * d) * s;
  }
  function apply(M, x, y, z, out, k) {
    out[k] = M[0] * x + M[3] * y + M[6] * z;
    out[k + 1] = M[1] * x + M[4] * y + M[7] * z;
    out[k + 2] = M[2] * x + M[5] * y + M[8] * z;
  }
  // Carry any point of the pattern with the blend of vertex i.
  function carry(i, x, y, z, out, k) {
    blend(i);
    apply(e, x, y, z, out, k);
    out[k] += e[9]; out[k + 1] += e[10]; out[k + 2] += e[11];
  }
  function read(i, out = posed, k = 3 * i) {
    const p = position.array, o = 3 * i;
    carry(i, p[o], p[o + 1], p[o + 2], out, k);
  }
  return {
    // Call once the skeleton has moved.
    refresh() { pass++; },
    carry, read,
    // Carry a point rigidly with one bone.
    follow(b, x, y, z, out) {
      const M = bone(b);
      apply(M, x, y, z, out, 0);
      out[0] += M[9]; out[1] += M[10]; out[2] += M[11];
    },
    // Turn the last vertex carried or read.
    rotate(x, y, z, out, k) { apply(e, x, y, z, out, k); },
    write(i, x, y, z) {
      blend(i);
      invert();
      apply(inverse, x - e[9], y - e[10], z - e[11], position.array, 3 * i);
    },
    // The faces round a set of vertices, for shading them.
    around(ids) {
      const inner = new Uint8Array(position.count), index = geometry.index.array, faces = [];
      for (const i of ids) inner[i] = 1;
      for (let k = 0; k < index.length; k += 3) {
        if (inner[index[k]] || inner[index[k + 1]] || inner[index[k + 2]]) faces.push(index[k], index[k + 1], index[k + 2]);
      }
      return { ids: Uint32Array.from(ids), faces: Uint32Array.from(faces), points: Uint32Array.from(new Set(faces)) };
    },
    // Light the posed surface. The renderer turns normals by the skinning
    // blend, so store the direction that this blend carries to the true one.
    shade({ ids, faces, points }) {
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
      const n = normal.array;
      for (const i of ids) {
        const k = 3 * i;
        blend(i);
        invert();
        v.set(S[k], S[k + 1], S[k + 2]).normalize();
        apply(inverse, v.x, v.y, v.z, n, k);
        const l = Math.hypot(n[k], n[k + 1], n[k + 2]) || 1;
        n[k] /= l; n[k + 1] /= l; n[k + 2] /= l;
      }
      normal.needsUpdate = true;
    },
  };
}

// Shade a mesh once all of its fits are in place, and put it back before
// the next pose. Later fits rest on earlier ones, so undo them in reverse.
export function posedLayer(mesh, surface) {
  const { geometry } = mesh, { normal } = geometry.attributes;
  let normals, active = false;
  return {
    surface,
    release() {
      if (!active) return;
      normal.array.set(normals);
      normal.needsUpdate = true;
      active = false;
    },
    shade(patches) {
      if (!patches.length) return;
      normals ??= new Float32Array(normal.array.length);
      normals.set(normal.array);
      active = true;
      geometry.computeVertexNormals();
      for (const patch of patches) surface.shade(patch);
    },
  };
}
