// The cloth round the armhole as it is posed. Where it lies half on the arm the
// blend of the joints creases it, tears thread from the cloth and turns normals the
// wrong way round. All of that is put right on the posed cloth and taken back
// through the blend that will pose it.
import { MathUtils, Vector3 } from 'three';
import { triangleGrid } from '../../garment.mjs';
import { plain } from '../../geometry.mjs';
import { RAISED } from '../../shared/raised-arm.mjs';

const { smoothstep } = MathUtils, { abs, max, min, sqrt } = Math, hypot = (x, y, z) => sqrt(x * x + y * y + z * z);

// A stitch and the shadow line of a seam are strips of four points, one after the other
// around: the first two across one end, the last two across the other. None is this wide or
// this long, in metres. Their two triangles may lie far apart in the index.
const torn = { wide: .0025, long: .02 }, thread = { half: .0005, proud: .0008 };
const apart = (p, a, b) => hypot(p[3 * a] - p[3 * b], p[3 * a + 1] - p[3 * b + 1], p[3 * a + 2] - p[3 * b + 2]);
function strips({ parts, index }) {
  const found = new Map();
  for (const { name, start, count } of parts) if (name === 'stitch') for (let k = start; k < start + count; k += 3) if (index[k] !== index[k + 1]) (found.get(index[k]) ?? found.set(index[k], []).get(index[k])).push(k);
  return [...found].map(([a, faces]) => ({ faces, points: [a, a + 1, a + 2, a + 3] }));
}

/**
 * The garment with strips that stay as they are cut. Those that the change to the bind
 * pose tore apart in the pit of the arm go, and both edges of the others follow the same
 * joints, or they would part in the pose.
 */
export function whole(garment) {
  const index = garment.index.slice(), weights = garment.weights.slice(), joints = garment.joints.slice(), { rest } = garment;
  for (const { faces, points: [a, b, c, d] } of strips(garment)) {
    if (max(apart(rest, a, b), apart(rest, c, d)) > torn.wide || max(apart(rest, b, c), apart(rest, d, a)) > torn.long) for (const k of faces) index.fill(a, k, k + 3);
    for (const list of [weights, joints]) { list.copyWithin(4 * b, 4 * a, 4 * a + 4); list.copyWithin(4 * c, 4 * d, 4 * d + 4); }
  }
  return { ...garment, index, weights, joints };
}

// Creases in the cloth of a raised arm are drawn smooth: from which bend on, beyond what
// the hanging cloth has there, and how far from the armhole.
const crease = { from: .1, to: .45, rings: 3, passes: 15, near: .09, far: .15 };

// Adds a move of the posed cloth to the point k before the pose, through its blend m of the joints, with the cofactors a, b, d of the first row.
function back(to, k, m, o, a, b, d, e, X, Y, Z) {
  to[k] += e * (a * X + (m[o + 6] * m[o + 5] - m[o + 3] * m[o + 8]) * Y + (m[o + 3] * m[o + 7] - m[o + 6] * m[o + 4]) * Z);
  to[k + 1] += e * (b * X + (m[o] * m[o + 8] - m[o + 6] * m[o + 2]) * Y + (m[o + 6] * m[o + 1] - m[o] * m[o + 7]) * Z);
  to[k + 2] += e * (d * X + (m[o + 3] * m[o + 2] - m[o] * m[o + 5]) * Y + (m[o] * m[o + 4] - m[o + 3] * m[o + 1]) * Z);
}

/** Lays one side's cloth, given each bone's matrix, how far the arm is up and the share of each target of the raised arm. */
export function armhole(mesh, garment, { ids: own }, first) {
  const { geometry } = mesh, { seam, index, rest, cloth } = garment, part = new Float32Array(seam.length), ids = [], faces = [], slot = new Int32Array(seam.length).fill(-1), corners = [];
  for (const i of own) if ((part[i] = 1 - smoothstep(abs(seam[i]) * 1e-4, .09, .16)) > 0) ids.push(i);
  const take = i => { if (slot[i] < 0) slot[i] = corners.push(i) - 1; return slot[i]; };
  for (let k = 0; k < index.length; k += 3) if (part[index[k]] || part[index[k + 1]] || part[index[k + 2]]) for (let j = k; j < k + 3; j++) faces.push(take(index[j]));
  for (const i of ids) take(i);
  const size = corners.length, f = Uint32Array.from(faces, k => 3 * k), to = Uint32Array.from(faces, k => 3 * max(slot[first[corners[k]]], 0)), posed = new Float32Array(3 * size), sums = new Float32Array(3 * size), m = new Float64Array(9 * size);
  for (let j = 0; j < to.length; j++) if (slot[first[corners[faces[j]]]] < 0) to[j] = f[j];

  // The cloth alone, one point for all that are sewn together.
  const places = new Map(), one = new Int32Array(size).fill(-1), beside = new Map(), cut = [];
  corners.forEach((i, c) => {
    if (i >= cloth) return;
    const key = [0, 1, 2].map(a => Math.round(1e6 * rest[3 * i + a])).join();
    if (!places.has(key)) places.set(key, c);
    one[c] = places.get(key);
  });
  for (let k = 0; k < faces.length; k += 3) {
    const [a, b, c] = [one[faces[k]], one[faces[k + 1]], one[faces[k + 2]]];
    if (a < 0 || b < 0 || c < 0 || a === b || b === c || c === a) continue;
    cut.push(a, b, c);
    for (const [u, v] of [[a, b], [b, c], [c, a]]) for (const [x, y] of [[u, v], [v, u]]) (beside.get(x) ?? beside.set(x, new Set()).get(x)).add(y);
  }
  const sheet = Uint32Array.from(cut), knots = Uint32Array.from(beside.keys()), next = Uint32Array.from([...beside.values()].flatMap(all => [...all])), starts = new Uint32Array(knots.length + 1);
  knots.forEach((c, n) => { starts[n + 1] = starts[n] + beside.get(c).size; });
  const reach = Float32Array.from(knots, c => 1 - smoothstep(abs(seam[corners[c]]) * 1e-4, crease.near, crease.far));
  const out = new Float32Array(3 * size), turned = new Float32Array(sheet.length), sharp = new Float32Array(size), loose = new Float32Array(size), last = new Float32Array(size), before = new Float32Array(3 * size), mean = new Float32Array(3 * knots.length);
  // How far the cloth beside each point turns away from the normal there.
  function bends(p) {
    out.fill(0);
    sharp.fill(0);
    for (let k = 0; k < sheet.length; k += 3) {
      const a = 3 * sheet[k], b = 3 * sheet[k + 1], c = 3 * sheet[k + 2], ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
      const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = 1 / (hypot(x, y, z) || 1);
      turned[k] = x * l; turned[k + 1] = y * l; turned[k + 2] = z * l;
      for (let j = k; j < k + 3; j++) { const q = 3 * sheet[j]; out[q] += x * l; out[q + 1] += y * l; out[q + 2] += z * l; }
    }
    for (const c of knots) { const q = 3 * c, l = 1 / (hypot(out[q], out[q + 1], out[q + 2]) || 1); out[q] *= l; out[q + 1] *= l; out[q + 2] *= l; }
    for (let k = 0; k < sheet.length; k += 3) for (let j = k; j < k + 3; j++) { const c = sheet[j], q = 3 * c, bend = 1 - out[q] * turned[k] - out[q + 1] * turned[k + 1] - out[q + 2] * turned[k + 2]; if (bend > sharp[c]) sharp[c] = bend; }
  }
  bends(Float32Array.from({ length: 3 * size }, (_, k) => rest[3 * corners[(k - k % 3) / 3] + k % 3]));
  const hung = sharp.slice();
  function smooth(share) {
    bends(posed);
    let any = false;
    loose.fill(0);
    for (let n = 0; n < knots.length; n++) { const c = knots[n]; if (loose[c] = share * reach[n] * smoothstep(sharp[c] - .6 * hung[c], crease.from, crease.to)) any = true; }
    if (!any) return false;
    for (let ring = 0; ring < crease.rings; ring++) {
      last.set(loose);
      for (let n = 0; n < knots.length; n++) {
        if (!reach[n]) continue;
        let most = 0;
        for (let e = starts[n]; e < starts[n + 1]; e++) if (last[next[e]] > most) most = last[next[e]];
        loose[knots[n]] = max(loose[knots[n]], .8 * reach[n] * most);
      }
    }
    const some = [];
    for (let n = 0; n < knots.length; n++) if (loose[knots[n]] > .001) some.push(n);
    for (let pass = 0; pass < crease.passes; pass++) {
      for (const n of some) {
        let x = 0, y = 0, z = 0;
        for (let e = starts[n]; e < starts[n + 1]; e++) { const q = 3 * next[e]; x += posed[q]; y += posed[q + 1]; z += posed[q + 2]; }
        const l = 1 / (starts[n + 1] - starts[n]);
        mean[3 * n] = x * l; mean[3 * n + 1] = y * l; mean[3 * n + 2] = z * l;
      }
      for (const n of some) { const q = 3 * knots[n], w = .6 * loose[knots[n]]; posed[q] += w * (mean[3 * n] - posed[q]); posed[q + 1] += w * (mean[3 * n + 1] - posed[q + 1]); posed[q + 2] += w * (mean[3 * n + 2] - posed[q + 2]); }
    }
    for (let c = 0; c < size; c++) if (one[c] >= 0 && one[c] !== c) for (let a = 0; a < 3; a++) posed[3 * c + a] = posed[3 * one[c] + a];
    return true;
  }

  // What is sewn on, with its place on the cloth: a face, the shares of its corners, and
  // how high it lies on it; a strip has two ends, each held by the point in the middle.
  const nearest = triangleGrid(geometry, rest, index.subarray(0, garment.parts[0].count), .02), p = new Vector3(), q = new Vector3(), shares = new Vector3(), middle = new Vector3(), across = new Vector3(), up = new Vector3(), on = [], ends = [];
  const foot = from => {
    const hit = nearest(from, .02), at = hit?.ids.map(i => one[slot[i]] ?? -1);
    if (!hit || at.some(c => !(c >= 0))) return null;
    hit.triangle.getBarycoord(hit.point, shares);
    const { x, y, z } = hit.triangle.getNormal(up);
    return [...at, ...shares.toArray(), abs((from.x - hit.point.x) * x + (from.y - hit.point.y) * y + (from.z - hit.point.z) * z)];
  };
  const laid = new Set();
  for (const { points: four } of strips(garment)) {
    if (!four.every(i => part[i])) continue;
    const pairs = [[four[0], four[1]], [four[3], four[2]]].map(pair => [pair, foot(p.fromArray(rest, 3 * pair[0]).add(q.fromArray(rest, 3 * pair[1])).multiplyScalar(.5)), foot(p.fromArray(rest, 3 * pair[0])), foot(p.fromArray(rest, 3 * pair[1]))]);
    if (pairs.some(([, ...feet]) => feet.includes(null))) continue;
    for (const [pair, ...feet] of pairs) ends.push({ pair: pair.map(i => slot[i]), feet, share: min(...four.map(i => part[i])), half: min(apart(rest, ...pair) / 2, thread.half) });
    for (const i of four) laid.add(i);
  }
  for (const i of ids) if (i >= cloth && !laid.has(i)) { const at = foot(p.fromArray(rest, 3 * i)); if (at) on.push([slot[i], at]); }
  const mix = (to, from, at) => {
    const a = 3 * at[0], b = 3 * at[1], c = 3 * at[2], u = at[3], v = at[4], w = at[5];
    return to.set(u * from[a] + v * from[b] + w * from[c], u * from[a + 1] + v * from[b + 1] + w * from[c + 1], u * from[a + 2] + v * from[b + 2] + w * from[c + 2]);
  };
  function sew(share, moved) {
    if (moved) for (const [c, at] of on) mix(p, posed, at).sub(mix(q, before, at)).add(q.fromArray(posed, 3 * c)).toArray(posed, 3 * c);
    bends(posed);
    for (const { pair: [a, b], feet: [mid, left, right], share: much, half } of ends) {
      mix(up, out, mid).normalize();
      mix(across, posed, right).sub(mix(p, posed, left));
      across.addScaledVector(up, -across.dot(up)).normalize();
      mix(middle, posed, mid).addScaledVector(up, max(thread.proud, mid[6]));
      for (const [c, side] of [[a, -half], [b, half]]) q.fromArray(posed, 3 * c).lerp(p.copy(middle).addScaledVector(across, side), share * much).toArray(posed, 3 * c);
    }
  }

  // The targets of the raised arm come on top of what is laid here.
  const targets = Object.values(RAISED), none = [], move = new Float32Array(3 * size), tilt = new Float32Array(3 * size);
  return (bones, share, shares) => {
    const { position: { array: p }, normal: { array: n }, skinIndex: { array: joints }, skinWeight: { array: weights } } = geometry.attributes, { position: shapes = none, normal: tilts = none } = geometry.morphAttributes, names = mesh.morphTargetDictionary;
    move.fill(0);
    tilt.fill(0);
    for (const [t, name] of targets.entries()) if (shares[t] && names?.[name] !== undefined) for (const [to, list] of [[move, shapes], [tilt, tilts]]) {
      const from = plain(list[names[name]]), much = shares[t];
      for (let c = 0; c < size; c++) { const k = 3 * corners[c]; to[3 * c] += much * from[k]; to[3 * c + 1] += much * from[k + 1]; to[3 * c + 2] += much * from[k + 2]; }
    }
    for (let c = 0; c < size; c++) {
      const i = corners[c], x = p[3 * i] + move[3 * c], y = p[3 * i + 1] + move[3 * c + 1], z = p[3 * i + 2] + move[3 * c + 2], o = 9 * c;
      let u = 0, v = 0, w = 0;
      m.fill(0, o, o + 9);
      for (let j = 4 * i; j < 4 * i + 4; j++) {
        const q = weights[j], b = 12 * joints[j];
        if (!q) continue;
        for (let k = 0; k < 9; k++) m[o + k] += q * bones[b + k];
        u += q * bones[b + 9]; v += q * bones[b + 10]; w += q * bones[b + 11];
      }
      posed[3 * c] = m[o] * x + m[o + 3] * y + m[o + 6] * z + u; posed[3 * c + 1] = m[o + 1] * x + m[o + 4] * y + m[o + 7] * z + v; posed[3 * c + 2] = m[o + 2] * x + m[o + 5] * y + m[o + 8] * z + w;
    }
    before.set(posed);
    sew(share, smooth(share));
    sums.fill(0);
    for (let k = 0; k < f.length; k += 3) {
      const a = f[k], b = f[k + 1], c = f[k + 2], ux = posed[b] - posed[a], uy = posed[b + 1] - posed[a + 1], uz = posed[b + 2] - posed[a + 2], vx = posed[c] - posed[a], vy = posed[c + 1] - posed[a + 1], vz = posed[c + 2] - posed[a + 2];
      const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
      for (let j = k; j < k + 3; j++) { const q = to[j]; sums[q] += x; sums[q + 1] += y; sums[q + 2] += z; }
    }
    // Thread is lit as the cloth it lies on.
    for (const { pair, feet: [mid] } of ends) for (const c of pair) mix(up, out, mid).toArray(sums, 3 * c);
    for (const i of ids) {
      const c = slot[i], g = max(slot[first[i]], -1), q = 3 * (g < 0 ? c : g), o = 9 * c, k = 3 * i, w = share * part[i], l = 1 / (hypot(sums[q], sums[q + 1], sums[q + 2]) || 1), x = sums[q] * l, y = sums[q + 1] * l, z = sums[q + 2] * l;
      const a = m[o + 4] * m[o + 8] - m[o + 7] * m[o + 5], b = m[o + 7] * m[o + 2] - m[o + 1] * m[o + 8], d = m[o + 1] * m[o + 5] - m[o + 4] * m[o + 2], det = m[o] * a + m[o + 3] * b + m[o + 6] * d, e = det / (det * det + 1e-4);
      const X = posed[3 * c] - before[3 * c], Y = posed[3 * c + 1] - before[3 * c + 1], Z = posed[3 * c + 2] - before[3 * c + 2];
      if (X || Y || Z) back(p, k, m, o, a, b, d, e, X, Y, Z);
      // Mixed as posed, so that a normal on its way round never vanishes.
      const u = tilt[3 * c], v = tilt[3 * c + 1], s = tilt[3 * c + 2], nx = n[k] + u, ny = n[k + 1] + v, nz = n[k + 2] + s;
      n[k] = -u; n[k + 1] = -v; n[k + 2] = -s;
      back(n, k, m, o, a, b, d, e, (1 - w) * (m[o] * nx + m[o + 3] * ny + m[o + 6] * nz) + w * x, (1 - w) * (m[o + 1] * nx + m[o + 4] * ny + m[o + 7] * nz) + w * y, (1 - w) * (m[o + 2] * nx + m[o + 5] * ny + m[o + 8] * nz) + w * z);
    }
  };
}
