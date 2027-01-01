// The outermost surface of a figure around one place, as it is worn and posed
// right now: skin, clothes, scarves, hair, glasses and hearing devices. All
// points are in the space of one joint, in metres at the size of the base, so a
// surface that travels with that joint keeps its numbers.
import { Matrix4, Vector3 } from 'three';
import { facing } from './facing.mjs';
import { coverOf } from './own-geometry.mjs';
import { finish } from './pose-grid.mjs';
import { WORKWEAR, gives, wornAs } from './worn.mjs';

// What a hand meets there. Cloth and skin give, hard things do not, and hair
// lies flat under the hand. A bag strap gives way until it lies flat.
export function kindOf(mesh) {
  const { kind } = wornAs(mesh), { name = '' } = mesh.material;
  if (kind) return kind === 'shoe' ? 'cloth' : kind;
  if (name === 'Human_eyes') return 'hard';
  if (name.startsWith('Human_')) return null;
  if (gives(mesh.material)) return 'cloth';
  if (/hair|beard/i.test(name) && !name.startsWith('Accessory_')) return 'hair';
  return 'hard';
}

// The joints and shares of every point, four by four.
function sharesOf({ skinIndex, skinWeight }, count) {
  const joints = new Uint16Array(4 * count), weights = new Float32Array(4 * count);
  for (let i = 0; i < count; i++) for (let k = 0; k < 4; k++) {
    joints[4 * i + k] = skinIndex.getComponent(i, k);
    weights[4 * i + k] = skinWeight.getComponent(i, k);
  }
  return { joints, weights };
}

// One reader per mesh: skin weights and faces never change, points do.
function reader(mesh) {
  const { geometry, skeleton } = mesh, { count } = geometry.attributes.position;
  const index = geometry.index?.array ?? Uint32Array.from({ length: count }, (_, i) => i);
  return { mesh, geometry, count, ...mesh.isSkinnedMesh && sharesOf(geometry.attributes, count), index, bones: skeleton?.bones, points: new Float64Array(3 * count) };
}

// Does something for which the fine skin of these joints is not needed.
export function unseen({ lod }, joints, work) {
  for (const { userData } of lod[0]) userData.unseen = joints;
  try { return work(); } finally { for (const { userData } of lod[0]) delete userData.unseen; }
}

const m = new Matrix4(), n = new Matrix4();
// Points of a mesh in the space `into` gives, with morphs and skinning.
export function readPoints(r, into) {
  const { mesh, geometry, count, joints, weights, bones, points } = r, { array, itemSize, version } = geometry.attributes.position;
  if (bones) {
    const { skeleton } = mesh, rows = r.rows ??= new Float64Array(12 * bones.length), shape = version + ' ' + (mesh.morphTargetInfluences ?? '');
    // Asked again in the shape it had, with every joint where it was, a mesh has the points it had.
    // Whoever moves its points says so with `needsUpdate`, which counts the version up.
    let moved = r.shape !== shape || r.array !== array;
    r.shape = shape;
    r.array = array;
    // The mesh hangs in the figure's root, so its own matrix cancels out.
    bones.forEach((bone, b) => {
      const e = m.multiplyMatrices(into, bone.matrixWorld).multiply(n.multiplyMatrices(skeleton.boneInverses[b], mesh.bindMatrix)).elements;
      for (let k = 0; k < 3; k++) for (let c = 0, at = 12 * b + 4 * k; c < 4; c++, at++) {
        if (rows[at] !== e[4 * c + k]) moved = true;
        rows[at] = e[4 * c + k];
      }
    });
    if (!moved) return points;
  }
  if (itemSize === 3 && array.length === 3 * count) points.set(array);
  else for (let i = 0; i < count; i++) for (let k = 0; k < 3; k++) points[3 * i + k] = geometry.attributes.position.getComponent(i, k);
  (geometry.morphAttributes.position ?? []).forEach((target, t) => {
    const w = mesh.morphTargetInfluences?.[t];
    if (!w) return;
    const { array } = target;
    for (let i = 0; i < 3 * count; i++) points[i] += w * array[i];
  });
  if (!bones) {
    const e = m.multiplyMatrices(into, mesh.matrixWorld).elements;
    for (let i = 0; i < 3 * count; i += 3) {
      const x = points[i], y = points[i + 1], z = points[i + 2];
      points[i] = e[0] * x + e[4] * y + e[8] * z + e[12];
      points[i + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
      points[i + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
    }
    return points;
  }
  const { rows } = r;
  for (let i = 0; i < count; i++) {
    const x = points[3 * i], y = points[3 * i + 1], z = points[3 * i + 2];
    let a = 0, b = 0, c = 0;
    for (let k = 4 * i; k < 4 * i + 4; k++) {
      const w = weights[k];
      if (!w) continue;
      const at = 12 * joints[k];
      a += w * (rows[at] * x + rows[at + 1] * y + rows[at + 2] * z + rows[at + 3]);
      b += w * (rows[at + 4] * x + rows[at + 5] * y + rows[at + 6] * z + rows[at + 7]);
      c += w * (rows[at + 8] * x + rows[at + 9] * y + rows[at + 10] * z + rows[at + 11]);
    }
    points[3 * i] = a;
    points[3 * i + 1] = b;
    points[3 * i + 2] = c;
  }
  return points;
}

// One point of a mesh, as weights over three of its vertices.
export function pointAt(r, ids, weight, into, target, still) {
  const { mesh, geometry, joints, weights, bones } = r, { position } = geometry.attributes, { skeleton } = mesh, p = new Vector3(), q = new Vector3();
  let whole = 0;
  target.set(0, 0, 0);
  ids.forEach((i, corner) => {
    p.fromBufferAttribute(position, i);
    (geometry.morphAttributes.position ?? []).forEach((morph, t) => {
      const w = mesh.morphTargetInfluences?.[t];
      if (w) p.addScaledVector(q.fromBufferAttribute(morph, i), w);
    });
    if (!bones) {
      whole += weight[corner];
      return target.addScaledVector(p.applyMatrix4(mesh.matrixWorld), weight[corner]);
    }
    for (let k = 4 * i; k < 4 * i + 4; k++) if (weights[k]) {
      const b = joints[k];
      if (still?.test(bones[b].name)) continue;
      whole += weight[corner] * weights[k];
      m.multiplyMatrices(bones[b].matrixWorld, n.multiplyMatrices(skeleton.boneInverses[b], mesh.bindMatrix));
      target.addScaledVector(q.copy(p).applyMatrix4(m), weight[corner] * weights[k]);
    }
  });
  return whole > 0 ? target.divideScalar(whole).applyMatrix4(into) : null;
}

const child = /^(?:spine_0[123]|neck_01|(?:upperarm|lowerarm|thigh|calf|clavicle|scapula)_[lr])$/;
const next = { pelvis: 'spine_01', spine_01: 'spine_02', spine_02: 'spine_03', spine_03: 'neck_01', neck_01: 'head' };
const limb = { clavicle: 'upperarm', scapula: 'upperarm', upperarm: 'lowerarm', lowerarm: 'hand', thigh: 'calf', calf: 'foot' };

// Closest point of a triangle, in barycentric coordinates (Ericson).
export const bary = new Float64Array(3);
const set = (u, v, w) => { bary[0] = u; bary[1] = v; bary[2] = w; };
export function closest(P, a, b, c, px, py, pz) {
  a *= 3; b *= 3; c *= 3;
  const ax = P[a], ay = P[a + 1], az = P[a + 2];
  const abx = P[b] - ax, aby = P[b + 1] - ay, abz = P[b + 2] - az, acx = P[c] - ax, acy = P[c + 1] - ay, acz = P[c + 2] - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) return set(1, 0, 0);
  const bb = abx * abx + aby * aby + abz * abz, cc = acx * acx + acy * acy + acz * acz, bc = abx * acx + aby * acy + abz * acz;
  const d3 = d1 - bb, d4 = d2 - bc;
  if (d3 >= 0 && d4 <= d3) return set(0, 1, 0);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return set(1 - d1 / (d1 - d3), d1 / (d1 - d3), 0);
  const d5 = d1 - bc, d6 = d2 - cc;
  if (d6 >= 0 && d5 <= d6) return set(0, 0, 1);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return set(1 - d2 / (d2 - d6), 0, d2 / (d2 - d6));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + d5 - d6);
    return set(0, 1 - w, w);
  }
  const den = 1 / (va + vb + vc);
  set(va * den, vb * den, vc * den);
}

const CELL = .01;

// Faces of one mesh near the place, sorted into a grid.
function region(r, kind, { centre, radius, skip, axes }) {
  const { points, index, joints, weights, bones, mesh } = r, cover = bones && (r.cover ??= sharesOf(coverOf(r.geometry), r.count)), near = new Uint8Array(r.count), r2 = radius * radius, skipped = bones?.map(bone => skip.has(bone.name));
  for (let i = 0; i < r.count; i++) {
    const d = (points[3 * i] - centre.x) ** 2 + (points[3 * i + 1] - centre.y) ** 2 + (points[3 * i + 2] - centre.z) ** 2;
    if (!(d < r2)) continue;
    if (bones) {
      let own = 0;
      for (let k = 4 * i; k < 4 * i + 4; k++) if (skipped[cover.joints[k]]) own += cover.weights[k];
      if (own > .5) continue;
    }
    near[i] = 1;
  }
  const faces = [];
  for (let k = 0; k < index.length; k += 3) if (near[index[k]] && near[index[k + 1]] && near[index[k + 2]]) faces.push(index[k], index[k + 1], index[k + 2]);
  if (!faces.length) return null;
  const count = faces.length / 3, normals = new Float64Array(3 * count), keep = new Uint8Array(count);
  const heavy = i => {
    let best = 4 * i;
    for (let k = 4 * i + 1; k < 4 * i + 4; k++) if (weights[k] > weights[best]) best = k;
    return joints[best];
  };
  for (let f = 0; f < count; f++) {
    const a = 3 * faces[3 * f], b = 3 * faces[3 * f + 1], c = 3 * faces[3 * f + 2], P = points;
    const [x, y, z] = facing(P, a, b, c), l = Math.hypot(x, y, z);
    if (l < 1e-12) continue;
    normals[3 * f] = x / l;
    normals[3 * f + 1] = y / l;
    normals[3 * f + 2] = z / l;
    keep[f] = 1;
    // The inside of a shell of cloth faces the body and never meets a hand.
    const axis = kind === 'cloth' && bones && axes[heavy(faces[3 * f])];
    if (!axis) continue;
    const { p, d, dd } = axis, gx = P[a] - p.x, gy = P[a + 1] - p.y, gz = P[a + 2] - p.z, t = Math.max(0, Math.min(1, (gx * d.x + gy * d.y + gz * d.z) / dd));
    const ox = gx - t * d.x, oy = gy - t * d.y, oz = gz - t * d.z;
    if (normals[3 * f] * ox + normals[3 * f + 1] * oy + normals[3 * f + 2] * oz < -.25 * Math.hypot(ox, oy, oz)) keep[f] = 0;
  }
  // The points of the faces that stay, each once, in the order the faces name them.
  const taken = new Uint8Array(r.count), used = [];
  for (let k = 0; k < faces.length; k++) if (keep[Math.floor(k / 3)] && !taken[faces[k]]) {
    taken[faces[k]] = 1;
    used.push(faces[k]);
  }
  const part = { kind, mesh, points, faces: Uint32Array.from(faces), normals, keep, vertices: Uint32Array.from(used) };
  if (kind === 'hair') return part;
  // Which edges only one face uses is found when it is asked: see `alone`.
  const open = new Uint8Array(count), box = new Int32Array(6 * count), low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  for (let f = 0; f < count; f++) {
    if (!keep[f]) continue;
    for (let k = 0; k < 3; k++) {
      const x = points[3 * faces[3 * f] + k], y = points[3 * faces[3 * f + 1] + k], z = points[3 * faces[3 * f + 2] + k];
      const lo = box[6 * f + k] = Math.floor(Math.min(x, y, z) / CELL), hi = box[6 * f + 3 + k] = Math.floor(Math.max(x, y, z) / CELL);
      if (lo < low[k]) low[k] = lo;
      if (hi > high[k]) high[k] = hi;
    }
  }
  // The faces of every cell of the box around them, cell after cell in one
  // list: empty room costs a look, not a search.
  const [x0, y0, z0] = low, nx = Math.max(0, high[0] - x0 + 1), ny = Math.max(0, high[1] - y0 + 1), nz = Math.max(0, high[2] - z0 + 1);
  const start = new Uint32Array(nx * ny * nz + 2);
  const each = visit => {
    for (let f = 0; f < count; f++) {
      if (!keep[f]) continue;
      const b = 6 * f;
      for (let x = box[b] - x0; x <= box[b + 3] - x0; x++) for (let y = box[b + 1] - y0; y <= box[b + 4] - y0; y++) {
        const row = (x * ny + y) * nz - z0;
        for (let z = box[b + 2]; z <= box[b + 5]; z++) visit(row + z, f);
      }
    }
  };
  // Count two places on, so that filling a cell moves its start to its end, which is the start of the next.
  each(c => { start[c + 2]++; });
  for (let c = 2; c < start.length; c++) start[c] += start[c - 1];
  const list = new Uint32Array(start.at(-1));
  each((c, f) => { list[start[c + 1]++] = f; });
  return { ...part, open, grid: { x0, y0, z0, sx: nx, sy: ny, sz: nz, start, list }, seen: new Uint32Array(count), stamp: 0 };
}

// Skin given by its points and faces alone, as one such region.
export const surfaceOf = (points, faces) => region({ points, index: faces, count: points.length / 3 }, 'skin', { centre: { x: 0, y: 0, z: 0 }, radius: Infinity });

// The middle of a face and how far its corners are from it, worked out when the face is first looked at.
function ballOf({ faces, points: P, balls }, f) {
  const a = 3 * faces[3 * f], b = 3 * faces[3 * f + 1], c = 3 * faces[3 * f + 2];
  const x = balls[4 * f] = (P[a] + P[b] + P[c]) / 3, y = balls[4 * f + 1] = (P[a + 1] + P[b + 1] + P[c + 1]) / 3, z = balls[4 * f + 2] = (P[a + 2] + P[b + 2] + P[c + 2]) / 3;
  balls[4 * f + 3] = Math.max(Math.hypot(P[a] - x, P[a + 1] - y, P[a + 2] - z), Math.hypot(P[b] - x, P[b + 1] - y, P[b + 2] - z), Math.hypot(P[c] - x, P[c + 1] - y, P[c + 2] - z)) + 1e-6;
}

// Does only this face use its edge `k`? Vertices split by a seam in the texture count as
// one: those that have the same place, to a micrometre. Few edges are ever asked about, so
// each is counted when it is, among the faces of the cells where its first end can lie.
function alone(part, f, k) {
  const { open, faces, points: P, keep, seen, grid: { x0, y0, z0, sx, sy, sz, start, list } } = part, bit = 1 << k;
  // A face that is left out of the region has no edges to it.
  if (open[f] & 8 * bit || !keep[f]) return open[f] & bit;
  const stamp = ++part.stamp;
  const a = 3 * faces[3 * f + k], b = 3 * faces[3 * f + (k + 1) % 3], micro = i => Math.round(P[i] * 1e6);
  const is = (p, q) => micro(p) === micro(q) && micro(p + 1) === micro(q + 1) && micro(p + 2) === micro(q + 2);
  const cell = (i, d) => Math.floor((P[a + i] + d) / CELL);
  let uses = 0;
  for (let x = Math.max(cell(0, -2e-6) - x0, 0), xEnd = Math.min(cell(0, 2e-6) - x0, sx - 1); x <= xEnd; x++) {
    for (let y = Math.max(cell(1, -2e-6) - y0, 0), yEnd = Math.min(cell(1, 2e-6) - y0, sy - 1); y <= yEnd; y++) {
      for (let z = Math.max(cell(2, -2e-6) - z0, 0), zEnd = Math.min(cell(2, 2e-6) - z0, sz - 1); z <= zEnd; z++) {
        for (let c = (x * sy + y) * sz + z, n = start[c]; n < start[c + 1]; n++) {
          const g = list[n];
          if (seen[g] === stamp) continue;
          seen[g] = stamp;
          for (let e = 0; e < 3; e++) {
            const p = 3 * faces[3 * g + e], q = 3 * faces[3 * g + (e + 1) % 3];
            if (is(p, a) && is(q, b) || is(p, b) && is(q, a)) uses++;
          }
        }
      }
    }
  }
  open[f] |= 8 * bit | (uses === 1 && bit);
  return open[f] & bit;
}

// The nearest face of one region: signed gap (negative inside), the point and
// the outward normal. Returns false when nothing is within reach.
// `far` is a distance that certainly holds no surface, also when it fails, and
// `face` is then -1, or the face beside whose rim the point lies.
// `hint` is a face that is probably near.
export const found = { far: 0, gap: 0, face: 0, x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, u: 0, v: 0, w: 0 };
export function nearest(part, x, y, z, reach, hint = -1) {
  const { grid: { x0, y0, z0, sx, sy, sz, start, list }, points: P, faces, normals, seen } = part, stamp = ++part.stamp;
  // Fine skin has hundreds of faces in a cell. Most are ruled out by the ball
  // around them, and more so when the search starts from a face close by.
  const balls = part.balls ??= new Float64Array(4 * faces.length / 3);
  const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL), cz = Math.floor(z / CELL), rings = Math.ceil(reach / CELL);
  let least = reach * reach, near = reach, face = -1, u = 0, v = 0, w = 0, nx = 0, ny = 0, nz = 0;
  const look = f => {
    seen[f] = stamp;
    if (!balls[4 * f + 3]) ballOf(part, f);
    const k = 4 * f, bx = balls[k] - x, by = balls[k + 1] - y, bz = balls[k + 2] - z, wide = near + balls[k + 3];
    if (bx * bx + by * by + bz * bz > wide * wide) return;
    const a = faces[3 * f], b = faces[3 * f + 1], c = faces[3 * f + 2];
    closest(P, a, b, c, x, y, z);
    const p = bary[0], q = bary[1], r = bary[2];
    const dx = p * P[3 * a] + q * P[3 * b] + r * P[3 * c] - x, dy = p * P[3 * a + 1] + q * P[3 * b + 1] + r * P[3 * c + 1] - y, dz = p * P[3 * a + 2] + q * P[3 * b + 2] + r * P[3 * c + 2] - z;
    const d = dx * dx + dy * dy + dz * dz;
    if (d > least + 1e-13) return;
    if (d < least - 1e-13 || face < 0) {
      least = Math.min(d, least);
      near = Math.sqrt(least) + 1e-6;
      face = f; u = p; v = q; w = r;
      nx = normals[3 * f]; ny = normals[3 * f + 1]; nz = normals[3 * f + 2];
    } else {
      nx += normals[3 * f]; ny += normals[3 * f + 1]; nz += normals[3 * f + 2];
    }
  };
  if (hint >= 0) look(hint);
  const off = (c, at) => Math.max(c * CELL - at, at - (c + 1) * CELL, 0);
  // Rings of cells round the point, the nearest first, and of each only what is in the box.
  const i0 = x0 - cx, i1 = i0 + sx - 1, j0 = y0 - cy, j1 = j0 + sy - 1, k0 = z0 - cz, k1 = k0 + sz - 1;
  for (let ring = Math.max(0, i0, -i1, j0, -j1, k0, -k1); ring <= rings; ring++) {
    if (ring && (ring - 1) * CELL > near) break;
    for (let i = Math.max(-ring, i0), iEnd = Math.min(ring, i1); i <= iEnd; i++) {
      const ex = off(cx + i, x);
      if (ex > near) continue;
      for (let j = Math.max(-ring, j0), jEnd = Math.min(ring, j1); j <= jEnd; j++) {
        const ey = off(cy + j, y);
        if (ex * ex + ey * ey > near * near) continue;
        const shell = Math.max(Math.abs(i), Math.abs(j)) === ring, row = ((i - i0) * sy + j - j0) * sz - k0;
        for (let k = -ring; k <= ring; k += shell || !ring ? 1 : 2 * ring) {
          if (k < k0 || k > k1) continue;
          const ez = off(cz + k, z);
          if (ex * ex + ey * ey + ez * ez > near * near) continue;
          for (let n = start[row + k], end = start[row + k + 1]; n < end; n++) if (seen[list[n]] !== stamp) look(list[n]);
        }
      }
    }
  }
  found.far = Math.sqrt(least);
  found.face = face;
  if (face < 0) return false;
  const a = faces[3 * face], b = faces[3 * face + 1], c = faces[3 * face + 2], l = Math.hypot(nx, ny, nz) || 1;
  found.x = u * P[3 * a] + v * P[3 * b] + w * P[3 * c];
  found.y = u * P[3 * a + 1] + v * P[3 * b + 1] + w * P[3 * c + 1];
  found.z = u * P[3 * a + 2] + v * P[3 * b + 2] + w * P[3 * c + 2];
  const height = ((x - found.x) * nx + (y - found.y) * ny + (z - found.z) * nz) / l, distance = Math.sqrt(least);
  // Beside the rim of an open sheet there is no inside.
  if (Math.abs(height) < .8 * distance && (w < 1e-6 && alone(part, face, 0) || u < 1e-6 && alone(part, face, 1) || v < 1e-6 && alone(part, face, 2))) return false;
  found.gap = height < 0 ? -distance : distance;
  found.nx = nx / l; found.ny = ny / l; found.nz = nz / l;
  found.u = u; found.v = v; found.w = w;
  return true;
}

// Is a point inside closed skin? A ray leaves it once more than it enters it,
// also where fingers fold over each other and press together.
export function inside(part, x, y, z, out, limit = .12) {
  const { grid: { x0, y0, z0, sx, sy, sz, start, list }, points: P, faces, seen } = part, stamp = ++part.stamp;
  // Off the axes and edges of the mesh, so that it meets no corner.
  const dx = out.x + .0137, dy = out.y - .0091, dz = out.z + .0113, o = [x, y, z], d = [dx, dy, dz];
  const at = o.map(v => Math.floor(v / CELL)), step = d.map(Math.sign), next = d.map((v, k) => v ? ((at[k] + (v > 0)) * CELL - o[k]) / v : Infinity), each = d.map(v => CELL / Math.abs(v));
  let sum = 0;
  for (let t = 0; t <= limit;) {
    const i = at[0] - x0, j = at[1] - y0, h = at[2] - z0, cell = i >= 0 && i < sx && j >= 0 && j < sy && h >= 0 && h < sz ? (i * sy + j) * sz + h : -1;
    if (cell >= 0) for (let n = start[cell]; n < start[cell + 1]; n++) {
      const f = list[n];
      if (seen[f] === stamp) continue;
      seen[f] = stamp;
      const a = 3 * faces[3 * f], b = 3 * faces[3 * f + 1], c = 3 * faces[3 * f + 2];
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
      const hx = dy * vz - dz * vy, hy = dz * vx - dx * vz, hz = dx * vy - dy * vx, det = ux * hx + uy * hy + uz * hz;
      if (!det) continue;
      const sx = x - P[a], sy = y - P[a + 1], sz = z - P[a + 2], u = (sx * hx + sy * hy + sz * hz) / det;
      if (u < 0 || u > 1) continue;
      const qx = sy * uz - sz * uy, qy = sz * ux - sx * uz, qz = sx * uy - sy * ux, v = (dx * qx + dy * qy + dz * qz) / det;
      if (v < 0 || u + v > 1 || (vx * qx + vy * qy + vz * qz) / det < 0) continue;
      sum -= Math.sign(det);
    }
    const k = next[0] < next[1] ? next[0] < next[2] ? 0 : 2 : next[1] < next[2] ? 1 : 2;
    t = next[k];
    at[k] += step[k];
    next[k] += each[k];
  }
  return sum > 0;
}

// Is a point under a sheet, seen from outside along `out`? Beside the edge of a
// scarf or a lapel nothing covers it.
export function covered(part, x, y, z, out, limit = .035) {
  const { grid: { x0, y0, z0, sx, sy, sz, start, list }, points: P, faces, normals, seen } = part, stamp = ++part.stamp;
  for (let t = 0; t <= limit; t += .5 * CELL) {
    const i = Math.floor((x + t * out.x) / CELL) - x0, j = Math.floor((y + t * out.y) / CELL) - y0, k = Math.floor((z + t * out.z) / CELL) - z0;
    if (i < 0 || i >= sx || j < 0 || j >= sy || k < 0 || k >= sz) continue;
    for (let cell = (i * sy + j) * sz + k, n = start[cell]; n < start[cell + 1]; n++) {
      const f = list[n];
      if (seen[f] === stamp) continue;
      seen[f] = stamp;
      const nx = normals[3 * f], ny = normals[3 * f + 1], nz = normals[3 * f + 2], nd = nx * out.x + ny * out.y + nz * out.z;
      if (nd < .05) continue;
      const a = 3 * faces[3 * f], s = ((P[a] - x) * nx + (P[a + 1] - y) * ny + (P[a + 2] - z) * nz) / nd;
      if (s < 0) continue;
      const px = x + s * out.x, py = y + s * out.y, pz = z + s * out.z;
      closest(P, faces[3 * f], faces[3 * f + 1], faces[3 * f + 2], px, py, pz);
      const b = 3 * faces[3 * f + 1], c = 3 * faces[3 * f + 2], u = bary[0], v = bary[1], w = bary[2];
      if ((u * P[a] + v * P[b] + w * P[c] - px) ** 2 + (u * P[a + 1] + v * P[b + 1] + w * P[c + 1] - py) ** 2 + (u * P[a + 2] + v * P[b + 2] + w * P[c + 2] - pz) ** 2 < 1e-10) return true;
    }
  }
  return false;
}

// Where a ray leaves the outermost surface, with the part it belongs to.
export function leave(parts, o, d, limit, accept = () => true) {
  let best = null;
  for (const part of parts) {
    if (!accept(part)) continue;
    const { points: P, faces, keep, normals } = part;
    for (let f = 0; f < keep.length; f++) {
      if (!keep[f]) continue;
      const nd = normals[3 * f] * d.x + normals[3 * f + 1] * d.y + normals[3 * f + 2] * d.z;
      if (nd < .05) continue;
      const a = 3 * faces[3 * f], t = ((P[a] - o.x) * normals[3 * f] + (P[a + 1] - o.y) * normals[3 * f + 1] + (P[a + 2] - o.z) * normals[3 * f + 2]) / nd;
      if (t < -.012 || t > limit || best && t <= best.t) continue;
      const x = o.x + t * d.x, y = o.y + t * d.y, z = o.z + t * d.z;
      closest(P, faces[3 * f], faces[3 * f + 1], faces[3 * f + 2], x, y, z);
      const b = 3 * faces[3 * f + 1], c = 3 * faces[3 * f + 2], [u, v, w] = bary;
      const off = (u * P[a] + v * P[b] + w * P[c] - x) ** 2 + (u * P[a + 1] + v * P[b + 1] + w * P[c + 1] - y) ** 2 + (u * P[a + 2] + v * P[b + 2] + w * P[c + 2] - z) ** 2;
      if (off > 1e-12) continue;
      best = { t, part, face: f, weight: [u, v, w], point: new Vector3(x, y, z), normal: new Vector3(normals[3 * f], normals[3 * f + 1], normals[3 * f + 2]) };
    }
  }
  return best;
}

// Whether the line from one point to another passes through a sheet.
export function crossed({ points: P, faces, keep, normals }, from, to) {
  const x = to.x - from.x, y = to.y - from.y, z = to.z - from.z;
  for (let f = 0; f < keep.length; f++) {
    if (!keep[f]) continue;
    const a = 3 * faces[3 * f], b = 3 * faces[3 * f + 1], c = 3 * faces[3 * f + 2], u = normals[3 * f], v = normals[3 * f + 1], w = normals[3 * f + 2];
    const fall = x * u + y * v + z * w, t = ((P[a] - from.x) * u + (P[a + 1] - from.y) * v + (P[a + 2] - from.z) * w) / fall;
    if (!(t >= 0 && t <= 1)) continue;
    const px = from.x + t * x, py = from.y + t * y, pz = from.z + t * z;
    closest(P, faces[3 * f], faces[3 * f + 1], faces[3 * f + 2], px, py, pz);
    const [i, j, k] = bary;
    if ((i * P[a] + j * P[b] + k * P[c] - px) ** 2 + (i * P[a + 1] + j * P[b + 1] + k * P[c + 1] - py) ** 2 + (i * P[a + 2] + j * P[b + 2] + k * P[c + 2] - pz) ** 2 < 1e-10) return true;
  }
  return false;
}

// Reads the worn surfaces around a point of a joint's space. `skip` names the
// joints whose skin and clothes to leave out: a hand never blocks itself.
// `wanted` says of a kind whether it is asked for: the others are not read.
export function createSurfaceReader(figure) {
  const readers = new Map();
  const read = mesh => {
    let r = readers.get(mesh);
    if (!r || r.geometry !== mesh.geometry || r.count !== mesh.geometry.attributes.position.count || r.source !== mesh.geometry.index) {
      readers.set(mesh, r = reader(mesh));
      r.source = mesh.geometry.index;
    }
    return r;
  };
  const inverse = new Matrix4();
  return {
    space: bone => inverse.copy(figure.bones[bone].matrixWorld).invert().clone(),
    points: (mesh, into) => readPoints(read(mesh), into),
    pointAt: (mesh, ids, weight, into, target, still) => pointAt(read(mesh), ids, weight, into, target, still),
    around(...given) { return finish(this.reading(...given)); },
    // The same in short steps.
    * reading(bone, centre, radius, skip = new Set(), wanted = () => true) {
      unseen(figure, skip, () => figure.root.updateMatrixWorld(true));
      const into = this.space(bone), at = name => figure.bones[name] && new Vector3().setFromMatrixPosition(figure.bones[name].matrixWorld).applyMatrix4(into);
      const axes = figure.skeleton.bones.map(({ name }) => {
        // The skin and sleeves of the forearm hang on the joints that share out its turn and the bend of the wrist.
        name = name.replace(/^(lowerarm_twist_0\d|hand_half)/, 'lowerarm');
        if (!child.test(name) && name !== 'pelvis') return null;
        const [, part, side] = /^(.*?)(?:_([lr]))?$/.exec(name), p = at(name), end = at(side ? limb[part] + '_' + side : next[name]);
        if (!end) return null;
        const d = end.sub(p);
        return { p, d, dd: d.lengthSq() };
      });
      const parts = [];
      for (const mesh of figure.lod[0]) {
        const kind = kindOf(mesh);
        if (!kind || !wanted(kind)) continue;
        if (!mesh.isSkinnedMesh) {
          let own = false;
          for (let o = mesh.parent; o && o !== figure.root; o = o.parent) if (skip.has(o.name)) own = true;
          if (own) continue;
        }
        yield;
        const r = read(mesh);
        readPoints(r, into);
        yield;
        const part = region(r, kind, { centre, radius, skip, axes });
        // Scarves, hats and bags stand off the body, and there is air behind them.
        if (part) parts.push(Object.assign(part, { loose: kind === 'cloth' && !(wornAs(mesh).layer < WORKWEAR) }));
      }
      return parts;
    },
  };
}
