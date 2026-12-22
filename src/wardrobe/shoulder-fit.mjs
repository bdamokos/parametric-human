import { MathUtils, Matrix4, Vector3 } from 'three';
import { solveArmClearance } from '../shared/arm-clearance.mjs';
import { poseGrid } from '../shared/pose-grid.mjs';
import { shoulderPose } from './shoulder-pose.mjs';

const { smoothstep, clamp } = MathUtils;
const { min, max, abs, floor, sign, hypot } = Math;

// Nearest of a set of points, by a grid no finer than the search radius.
function nearest(points, ids, reach) {
  const cells = new Map(), cell = v => floor(v / reach);
  for (const i of ids) {
    const key = cell(points[3 * i]) + ',' + cell(points[3 * i + 1]) + ',' + cell(points[3 * i + 2]);
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(i);
  }
  return (x, y, z) => {
    let best = -1, limit = reach * reach;
    for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (let c = -1; c < 2; c++) {
      for (const i of cells.get((cell(x) + a) + ',' + (cell(y) + b) + ',' + (cell(z) + c)) ?? []) {
        const d = (points[3 * i] - x) ** 2 + (points[3 * i + 1] - y) ** 2 + (points[3 * i + 2] - z) ** 2;
        if (d < limit) { limit = d; best = i; }
      }
    }
    return best;
  };
}

// Turns of the arm at which the cloth is solved, in degrees: its direction on
// the chart of shoulder-pose.mjs and its twist.
const steps = (from, to, by) => Array.from({ length: Math.round((to - from) / by) + 1 }, (_, i) => from + i * by);
const axes = [steps(-110, 110, 22), steps(-132, 110, 22), steps(0, 330, 30)];

// Skin points or directions of the pattern with a set of joint transforms.
// Joints without one stay with the chest.
function skinning({ skinIndex, skinWeight }) {
  const joints = skinIndex.array, weights = skinWeight.array, e = new Float64Array(12);
  function blend(frames, i) {
    e.fill(0);
    for (let j = 4 * i; j < 4 * i + 4; j++) {
      const w = weights[j], b = w && frames.get(joints[j]);
      if (!w) continue;
      if (b) for (let k = 0; k < 12; k++) e[k] += w * b[k];
      else { e[0] += w; e[4] += w; e[8] += w; }
    }
  }
  const carry = (V, i, out, k, move) => {
    const x = V[3 * i], y = V[3 * i + 1], z = V[3 * i + 2];
    out[k] = e[0] * x + e[3] * y + e[6] * z + move * e[9];
    out[k + 1] = e[1] * x + e[4] * y + e[7] * z + move * e[10];
    out[k + 2] = e[2] * x + e[5] * y + e[8] * z + move * e[11];
  };
  return { blend, point: (V, i, out, k) => carry(V, i, out, k, 1), turn: (V, i, out, k) => carry(V, i, out, k, 0) };
}

// Cloth shared by the chest and an arm turned right round vanishes in the
// blend between the two. Let the helper that takes half of the turn carry
// what they share. For a small turn it is the same as their average.
function ease({ skinIndex, skinWeight }, joints) {
  const near = joints.map(b => /^(spine|clavicle)_/.test(b.name)), sides = ['l', 'r'].map(side =>
    ['upperarm_', 'upperarm_half_'].map(name => joints.findIndex(b => b.name === name + side)));
  for (let i = 0; i < skinIndex.count; i++) for (const [arm, half] of sides) {
    const id = [0, 1, 2, 3].map(j => skinIndex.getComponent(i, j)), w = [0, 1, 2, 3].map(j => skinWeight.getComponent(i, j));
    const a = id.findIndex((b, j) => b === arm && w[j]);
    let h = id.findIndex((b, j) => b === half && w[j]);
    if (h < 0) h = w.indexOf(0);
    if (half < 0 || a < 0 || h < 0) continue;
    const held = w.reduce((sum, v, j) => sum + (near[id[j]] ? v : 0), 0), share = min(held, w[a]), given = share - share / (1 + share / .2);
    if (!given) continue;
    for (let j = 0; j < 4; j++) if (near[id[j]]) w[j] *= 1 - given / held;
    w[a] -= given;
    w[h] += 2 * given;
    skinIndex.setComponent(i, h, half);
    skinWeight.setXYZW(i, ...w);
  }
  skinIndex.needsUpdate = skinWeight.needsUpdate = true;
}

// Hang the cloth between the ribs and a raised arm. Skinning alone leaves
// the lowest point of the armhole on the ribs while the sleeve swings away,
// which doubles the cloth into a pocket. Start there and let the slack run
// out as a film between the two, resting on the skin below it.
//
// The film is solved at fixed turns of the shoulder and blended between them.
// The coarse shell carries the solve. The fine shell follows it and then
// settles between its own neighbours. Trims ride on the shell they are sewn to.
export function shoulderFit(figure, { mesh, skin, trim, fine }) {
  const { bones, skeleton } = figure;
  // A hanging arm rests against the clothes as cut. Let it read them first.
  solveArmClearance(skeleton, { left: 0, right: 0 });
  for (const part of new Set([mesh, fine.mesh, fine.trim, trim])) if (part) ease(part.geometry.attributes, skeleton.bones);
  // Patches are cut out when an arm is first raised. Measure the pattern
  // now, before any pose has moved it.
  const cuts = new Map([mesh, fine.mesh, fine.trim, trim].filter(Boolean).map(({ geometry: g }) =>
    [g, { cut: g.attributes.position.array.slice(), lit: g.attributes.normal.array.slice(), blend: skinning(g.attributes) }]));
  const bare = skinning(skin.attributes), poses = ['l', 'r'].map(side => shoulderPose(figure, side));
  const weight = ({ skinIndex, skinWeight }, i, name) => {
    let sum = 0;
    for (let j = 0; j < 4; j++) if (skeleton.bones[skinIndex.getComponent(i, j)].name.startsWith(name)) sum += skinWeight.getComponent(i, j);
    return sum;
  };

  // Where a change of colour splits the mesh, both sides are one cloth. Give
  // the first vertex of each place where the shading agrees.
  function weld({ cut, lit }) {
    const seen = new Map();
    return Uint32Array.from({ length: cut.length / 3 }, (_, i) => {
      const k = 3 * i, key = [0, 1, 2].map(c => Math.round(cut[k + c] * 1e5)).join();
      if (!seen.has(key)) seen.set(key, []);
      const same = seen.get(key), j = same.find(j => lit[k] * lit[3 * j] + lit[k + 1] * lit[3 * j + 1] + lit[k + 2] * lit[3 * j + 2] > -.5);
      if (j === undefined) same.push(i);
      return j ?? i;
    });
  }

  // A patch of cloth round one armhole. fade tells how far the film takes
  // over: not at its edge, over the cap, or near the first section that turns
  // with the forearm. Within reach of the joint, cloth that the pose crushes
  // is let go as well.
  function patch(mesh, { joint, pit, along }) {
    const { attributes, index: { array: index } } = mesh.geometry, source = cuts.get(mesh.geometry), { cut, lit, blend } = source;
    const first = source.first ??= weld(source), line = joint.clone().sub(pit), p = new Vector3(), q = new Vector3(), o = new Vector3();
    const ids = [], fade = [], reach = [], slot = new Map(), turning = new Set();
    for (let i = 0; i < cut.length / 3; i++) {
      if (first[i] !== i) continue;
      p.fromArray(cut, 3 * i);
      // The neckline stays with the collar sewn along it.
      const near = (1 - smoothstep(p.distanceTo(joint), .17, .24)) * smoothstep(p.x / joint.x, .6, 1), down = q.subVectors(p, joint).dot(along);
      p.sub(pit);
      const rise = p.dot(line) / line.lengthSq(), s = clamp(rise, 0, 1), free = 1 - smoothstep(down, .09, .15), low = 1 - smoothstep(down, .13, .19);
      const w = (1 - smoothstep(p.addScaledVector(line, -s).length(), .08, .18)) * free * (1 - smoothstep(rise, .6, 1.2));
      if (weight(attributes, i, 'lowerarm_')) turning.add(i);
      if (!w && !(near * low) || turning.has(i)) continue;
      slot.set(i, ids.push(i) - 1);
      fade.push(w);
      reach.push(near * low);
    }
    const inner = ids.length, edges = new Map(), faces = [];
    for (let k = 0; k < index.length; k += 3) {
      const ring = [first[index[k]], first[index[k + 1]], first[index[k + 2]]];
      if (!ring.some(i => slot.get(i) < inner)) continue;
      for (const i of ring) if (!slot.has(i)) { slot.set(i, ids.push(i) - 1); fade.push(0); reach.push(0); }
      faces.push(...ring.map(i => 3 * slot.get(i)));
      for (let j = 0; j < 3; j++) {
        const a = ring[j], b = ring[(j + 1) % 3];
        // The far side of the elbow must not tug on this patch.
        if (!(slot.get(a) < inner || slot.get(b) < inner) || turning.has(a) || turning.has(b)) continue;
        const key = min(a, b) * cut.length + max(a, b), edge = edges.get(key) ?? [slot.get(a), slot.get(b), 0];
        // Weigh each thread by the angles facing it in the cut, so that
        // smoothing moves the cloth off its plane and not along it.
        o.fromArray(cut, 3 * ring[(j + 2) % 3]);
        p.fromArray(cut, 3 * a).sub(o);
        q.fromArray(cut, 3 * b).sub(o);
        edge[2] += clamp(p.dot(q) / (o.crossVectors(p, q).length() + 1e-9), .05, 3);
        edges.set(key, edge);
      }
    }
    const all = Array.from(first, (_, i) => i).filter(i => slot.get(first[i]) < inner);
    const n = ids.length, pairs = [...edges.values()], count = new Float64Array(n);
    for (const [a, b, w] of pairs) { count[a] += w; count[b] += w; }
    const cloth = { mesh, cut, lit, blend, ids: Uint32Array.from(ids), inner, faces: Uint32Array.from(faces), all: Uint32Array.from(all), at: Uint32Array.from(all, i => 3 * slot.get(first[i])), reach: Float64Array.from(reach),
      pit: Float64Array.from(fade), fade: new Float64Array(n), free: new Float64Array(n), crushed: new Float64Array(n),
      count: count.map(c => c && 1 / c), hold: Float64Array.from(pairs, e => e[2]),
      A: Uint32Array.from(pairs, e => 3 * e[0]), B: Uint32Array.from(pairs, e => 3 * e[1]),
      C: new Float64Array(3 * n), P: new Float64Array(3 * n), S: new Float64Array(3 * n), F: new Float64Array(3 * n), Q: new Float64Array(3 * n), N: new Float64Array(3 * n) };
    for (let k = 0; k < 3 * n; k++) { cloth.P[k] = cut[3 * ids[floor(k / 3)] + k % 3]; cloth.N[k] = lit[3 * ids[floor(k / 3)] + k % 3]; }
    cloth.flat = spread(cloth, new Float64Array(n));
    return cloth;
  }
  // Twice the area of a face, as far as it still lies along its shading.
  function area({ faces, P, N }, f) {
    const a = faces[3 * f], b = faces[3 * f + 1], c = faces[3 * f + 2];
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const x = N[a] + N[b] + N[c], y = N[a + 1] + N[b + 1] + N[c + 1], z = N[a + 2] + N[b + 2] + N[c + 2];
    return ((uy * vz - uz * vy) * x + (uz * vx - ux * vz) * y + (ux * vy - uy * vx) * z) / (hypot(x, y, z) || 1);
  }

  // The cloth round each vertex.
  function spread(cloth, out) {
    const { faces } = cloth;
    out.fill(0);
    for (let f = 0; f < faces.length / 3; f++) {
      const size = area(cloth, f);
      for (let j = 0; j < 3; j++) out[faces[3 * f + j] / 3] += size;
    }
    return out;
  }

  // Tie each vertex of another layer to the cloth round it. A few points of
  // a fine cloth are enough, one in each few.
  function follow(mesh, cage, reach, only, each = 1) {
    const { cut } = cuts.get(mesh.geometry), on = [], to = [], w = [], starts = [0], cells = new Map();
    const cell = v => floor(v / reach), key = (x, y, z) => (x * 4096 + y) * 4096 + z;
    const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
    for (let m = 0; m < cage.inner; m += each) {
      for (let c = 0; c < 3; c++) {
        low[c] = min(low[c], cage.cut[3 * cage.ids[m] + c] - reach);
        high[c] = max(high[c], cage.cut[3 * cage.ids[m] + c] + reach);
      }
      const at = key(...cage.cut.subarray(3 * cage.ids[m], 3 * cage.ids[m] + 3).map(cell));
      if (!cells.has(at)) cells.set(at, []);
      cells.get(at).push(m);
    }
    for (let n = 0; n < (only?.length ?? cut.length / 3); n++) {
      const i = only ? only[n] : n, x = cut[3 * i], y = cut[3 * i + 1], z = cut[3 * i + 2], begin = to.length;
      if (!only && (x < low[0] || y < low[1] || z < low[2] || x > high[0] || y > high[1] || z > high[2])) continue;
      let total = 0;
      for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (let c = -1; c < 2; c++) {
        const ring = cells.get(key(cell(x) + a, cell(y) + b, cell(z) + c));
        if (ring) for (const m of ring) {
          const k = 3 * cage.ids[m], d = 1 - ((cage.cut[k] - x) ** 2 + (cage.cut[k + 1] - y) ** 2 + (cage.cut[k + 2] - z) ** 2) / reach ** 2;
          if (d <= 0) continue;
          to.push(3 * m);
          w.push(d ** 3);
          total += d ** 3;
        }
      }
      if (!total && !only) continue;
      for (let e = begin; e < w.length; e++) w[e] /= total;
      on.push(i);
      starts.push(to.length);
    }
    return { cage, on: Uint32Array.from(on), starts: Uint32Array.from(starts), to: Uint32Array.from(to), w: Float64Array.from(w) };
  }
  function shifted({ cage: { S }, on, starts, to, w }) {
    const out = new Float64Array(3 * on.length);
    for (let n = 0; n < on.length; n++) for (let e = starts[n]; e < starts[n + 1]; e++) {
      for (let c = 0; c < 3; c++) out[3 * n + c] += w[e] * S[to[e] + c];
    }
    return out;
  }

  function prepare({ joint, along }) {
    const { attributes } = mesh.geometry, { cut: down } = cuts.get(mesh.geometry), pit = new Vector3(0, Infinity, 0);
    // The bottom of the armhole is the lowest cloth shared by both.
    for (let i = 0; i < down.length / 3; i++) {
      if (sign(joint.x) * down[3 * i] < .4 * abs(joint.x) || down[3 * i + 1] > pit.y) continue;
      const p = new Vector3().fromArray(down, 3 * i), arm = weight(attributes, i, 'upperarm_');
      if (arm > .2 && arm < .8 && p.clone().sub(joint).dot(along) < .09) pit.copy(p);
    }
    const frame = { joint, along, pit }, cage = patch(mesh, frame), { ids, inner, cut } = cage;
    // Pair the cloth with the skin it was cut over.
    const body = [];
    for (let i = 0; i < skin.points.length / 3; i++) if (!weight(skin.attributes, i, 'lowerarm_')) body.push(i);
    const { points, normals } = skin, find = nearest(points, body, .05);
    const under = Int32Array.from({ length: inner }, (_, n) => find(...cut.subarray(3 * ids[n], 3 * ids[n] + 3)));
    const clear = Float64Array.from(under, (b, n) => {
      if (b < 0) return 0;
      let d = 0;
      for (let c = 0; c < 3; c++) d += (cut[3 * ids[n] + c] - points[3 * b + c]) * normals[3 * b + c];
      return clamp(.8 * d, .002, .03);
    });
    // Skin in the hollow of the armpit folds over itself. The web spans it.
    const trust = Float64Array.from(under, (_, n) => smoothstep(pit.distanceTo(new Vector3().fromArray(cut, 3 * ids[n])), .08, .14));
    const shell = patch(fine.mesh, frame), lead = follow(fine.mesh, cage, .032, shell.ids.subarray(0, shell.inner));
    const trims = [];
    if (fine.trim) trims.push([fine.trim, follow(fine.trim, shell, .028, null, 3)]);
    if (trim) trims.push([trim, follow(trim, cage, .032)]);
    return { cage, shell, lead, trims, under, clear, trust, H: new Float64Array(6 * inner) };
  }

  // The mean of the neighbours less the point itself.
  function curve({ A, B, hold, count }, V, out) {
    out.fill(0);
    for (let c = 0; c < A.length; c++) {
      const a = A[c], b = B[c], w = hold[c];
      out[a] += w * V[b]; out[a + 1] += w * V[b + 1]; out[a + 2] += w * V[b + 2];
      out[b] += w * V[a]; out[b + 1] += w * V[a + 1]; out[b + 2] += w * V[a + 2];
    }
    for (let n = 0, k = 0; n < count.length; n++, k += 3) {
      const w = count[n];
      out[k] = out[k] * w - V[k]; out[k + 1] = out[k + 1] * w - V[k + 1]; out[k + 2] = out[k + 2] * w - V[k + 2];
    }
  }
  function add({ inner, free, P }, V, amount) {
    for (let n = 0, k = 0; n < inner; n++, k += 3) {
      const w = amount * free[n];
      P[k] += w * V[k]; P[k + 1] += w * V[k + 1]; P[k + 2] += w * V[k + 2];
    }
  }
  function film(cloth, passes, contact) {
    for (let pass = 0; pass < passes; pass++) {
      curve(cloth, cloth.P, cloth.F);
      add(cloth, cloth.F, .7);
      if (pass % 2) contact?.();
    }
  }
  function pose(cloth, joints) {
    const { ids, inner, cut, lit, blend, P, S, N, flat, reach, pit, fade, free, crushed, A, B } = cloth;
    for (let n = 0; n < ids.length; n++) { blend.blend(joints, ids[n]); blend.point(cut, ids[n], P, 3 * n); blend.turn(lit, ids[n], N, 3 * n); }
    S.set(P);
    // Find where the pose crushes the cloth or turns it over, and let its surroundings go too.
    spread(cloth, crushed);
    for (let n = 0; n < ids.length; n++) crushed[n] = 1 - smoothstep(crushed[n] / flat[n], .4, .85);
    for (let pass = 0; pass < 3; pass++) for (let c = 0; c < A.length; c++) {
      const a = A[c] / 3, b = B[c] / 3;
      crushed[a] = max(crushed[a], .8 * crushed[b]);
      crushed[b] = max(crushed[b], .8 * crushed[a]);
    }
    for (let n = 0; n < inner; n++) {
      fade[n] = max(pit[n], reach[n] * crushed[n]);
      free[n] = smoothstep(fade[n], 0, .6);
    }
  }
  // The web keeps some slack. Cloth that the pose has doubled over goes on
  // until the fold has run out.
  function release(cloth, passes, contact) {
    const { inner, reach, crushed, free } = cloth;
    for (let n = 0; n < inner; n++) free[n] = smoothstep(reach[n] * crushed[n], 0, .6);
    film(cloth, passes, contact);
  }
  function drape({ cage, under, clear, trust, H }, joints) {
    const { P, F, C, inner, crushed } = cage;
    pose(cage, joints);
    const { points, normals } = skin;
    for (let n = 0; n < inner; n++) {
      const b = under[n], h = 6 * n;
      if (b < 0) continue;
      bare.blend(joints, b);
      bare.point(points, b, H, h);
      bare.turn(normals, b, H, h + 3);
      const l = 1 / (hypot(H[h + 3], H[h + 4], H[h + 5]) || 1);
      H[h + 3] *= l; H[h + 4] *= l; H[h + 5] *= l;
    }
    // Spread each push over its neighbours, so that the cloth lies on the
    // body as a sheet and does not print single points of the skin.
    function contact() {
      C.fill(0);
      for (let n = 0; n < inner; n++) {
        if (under[n] < 0) continue;
        const k = 3 * n, h = 6 * n;
        const d = clear[n] - (P[k] - H[h]) * H[h + 3] - (P[k + 1] - H[h + 1]) * H[h + 4] - (P[k + 2] - H[h + 2]) * H[h + 5];
        // The nearest skin only speaks for the cloth lying over it.
        if (d <= 0 || d >= .04) continue;
        const f = trust[n] * (1 - crushed[n]) * d * (1 - smoothstep(d, .012, .04));
        C[k] = f * H[h + 3]; C[k + 1] = f * H[h + 4]; C[k + 2] = f * H[h + 5];
      }
      for (let turn = 0; turn < 2; turn++) {
        curve(cage, C, F);
        for (let k = 0; k < C.length; k++) C[k] += .8 * F[k];
      }
      add(cage, C, .9);
    }
    film(cage, 8, contact);
    release(cage, 40, contact);
    take(cage, null);
  }
  // Turn a settled shape into displacements from the skinned one in S.
  function take({ P, S, inner, fade }, shift) {
    S.fill(0, 3 * inner);
    for (let k = 0; k < 3 * inner; k++) {
      const rest = S[k], by = shift ? shift[k] : 0;
      S[k] = by + fade[floor(k / 3)] * (P[k] - rest - by);
      P[k] = rest + S[k];
    }
  }
  // Settle the fine shell between its own neighbours, on top of the coarse one.
  function settle({ shell, lead }, joints) {
    const { P, inner } = shell;
    pose(shell, joints);
    const shift = shifted(lead);
    for (let k = 0; k < 3 * inner; k++) P[k] += shift[k];
    film(shell, 6);
    release(shell, 40);
    take(shell, shift);
  }
  // The direction in which the posed cloth faces at each vertex.
  function face({ faces, P, N }) {
    N.fill(0);
    for (let k = 0; k < faces.length; k += 3) {
      const a = faces[k], b = faces[k + 1], c = faces[k + 2];
      const ax = P[a] - P[b], ay = P[a + 1] - P[b + 1], az = P[a + 2] - P[b + 2], cx = P[c] - P[b], cy = P[c + 1] - P[b + 1], cz = P[c + 2] - P[b + 2];
      const x = cy * az - cz * ay, y = cz * ax - cx * az, z = cx * ay - cy * ax;
      for (let j = k; j < k + 3; j++) { const v = faces[j]; N[v] += x; N[v + 1] += y; N[v + 2] += z; }
    }
    for (let k = 0; k < N.length; k += 3) {
      const l = 1 / (hypot(N[k], N[k + 1], N[k + 2]) || 1);
      N[k] *= l; N[k + 1] *= l; N[k + 2] *= l;
    }
  }
  // The displacements of a cloth, with its shading turned as far as the film
  // has taken over.
  function shade(cloth, joints) {
    const { ids, inner, all, at, cut, lit, blend, P, S, N, fade } = cloth, to = [0, 0, 0], out = new Float32Array(6 * all.length);
    for (let n = 0; n < ids.length; n++) {
      blend.blend(joints, ids[n]);
      blend.point(cut, ids[n], P, 3 * n);
      if (n < inner) for (let c = 3 * n; c < 3 * n + 3; c++) P[c] += S[c];
    }
    face(cloth);
    for (let n = 0; n < all.length; n++) {
      blend.blend(joints, all[n]);
      blend.turn(lit, all[n], to, 0);
      const k = at[n], w = smoothstep(max(fade[k / 3], moved(S, k)), 0, .5);
      for (let c = 0; c < 3; c++) { out[6 * n + c] = S[k + c]; out[6 * n + 3 + c] = w * (N[k + c] - to[c]); }
    }
    return out;
  }

  const moved = (S, k) => hypot(S[k], S[k + 1], S[k + 2]) / .004;

  // What one arm moves: vertices of each mesh, and for every solved turn how
  // far each goes from its skinned place against the chest.
  function hold(side) {
    const source = poses[side], work = prepare(source);
    const cloths = [work.cage, work.shell];
    const parts = [...cloths.map(({ mesh, all }) => part(mesh, all, true, source)), ...work.trims.map(([mesh, rider]) => part(mesh, rider.on, false, source))];
    const solve = turn => {
      const joints = source.frames(turn);
      drape(work, joints);
      settle(work, joints);
      return [...cloths.map(cloth => shade(cloth, joints)), ...work.trims.map(([, rider]) => Float32Array.from(shifted(rider)))];
    }, grid = poseGrid(axes, solve, { period: [0, 0, 360], simplex: true });
    return {
      hang([x, y, twist, lift, closed], mesh) {
        const near = [];
        grid.around([x, y, twist], (shape, weight) => near.push([shape, lift * weight]));
        parts.forEach((part, i) => { if (!mesh || part.mesh === mesh) part.hang(near.map(([shape, weight]) => [shape[i], weight]), closed); });
      },
      release(mesh) { for (const part of parts) if (!mesh || part.mesh === mesh) part.release(); },
    };
  }

  // The turn of each joint against the chest in the present pose.
  const spins = new Float64Array(9 * skeleton.bones.length), fresh = new Uint8Array(skeleton.bones.length);
  const chest = skeleton.bones.indexOf(bones.spine_03), still = new Matrix4(), m = new Matrix4();
  function spin(b) {
    if (!fresh[b]) {
      fresh[b] = 1;
      const { elements: e } = m.multiplyMatrices(skeleton.bones[b].matrixWorld, skeleton.boneInverses[b]).premultiply(still);
      for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++) spins[9 * b + 3 * c + r] = e[4 * c + r];
    }
    return 9 * b;
  }
  // Hold a set of vertices, and store displacements against the chest in the
  // pattern by undoing the blend that will skin them. A shape lists for each
  // vertex how far it goes and, on a shaded part, how its normal changes.
  // On an arm closed at the elbow the forearm presses the side of the upper
  // sleeve that it lies on, and the cloth there gives way to it by half.
  function part(mesh, ids, shaded, { joint, along }) {
    const { geometry } = mesh;
    const { position, normal, skinIndex: { array: joints }, skinWeight: { array: weights } } = geometry.attributes;
    const saved = new Float32Array(3 * ids.length), light = shaded && new Float32Array(saved.length), row = shaded ? 6 : 3;
    // Four joints at most, and most of the cloth by the chest needs fewer.
    const starts = new Uint32Array(ids.length + 1), links = [], shares = [];
    ids.forEach((i, n) => {
      for (let j = 4 * i; j < 4 * i + 4; j++) if (weights[j]) { links.push(9 * joints[j]); shares.push(weights[j]); }
      starts[n + 1] = links.length;
    });
    const link = Uint16Array.from(links), share = Float64Array.from(shares), used = [...new Set(links)].map(b => b / 9);
    const D = new Float64Array(row * ids.length), at = new Vector3();
    const pressed = Float64Array.from(ids, i => {
      const down = at.fromArray(cuts.get(geometry).cut, 3 * i).sub(joint).dot(along);
      return smoothstep(down, 0, .05) * smoothstep(at.addScaledVector(along, -down).z, -.05, -.02);
    });
    function copy(from, to, back) {
      for (let n = 0, k = 0; n < ids.length; n++, k += 3) {
        const i = 3 * ids[n];
        if (back) { to[i] = from[k]; to[i + 1] = from[k + 1]; to[i + 2] = from[k + 2]; }
        else { to[k] = from[i]; to[k + 1] = from[i + 1]; to[k + 2] = from[i + 2]; }
      }
    }
    let hung = false;
    return {
      mesh,
      hang(near, closed) {
        const a = position.array, b = normal.array;
        hung = true;
        copy(a, saved);
        if (shaded) copy(b, light);
        D.fill(0);
        for (const [S, w] of near) for (let k = 0; k < D.length; k++) D[k] += w * S[k];
        for (const b of used) spin(b);
        for (let n = 0, k = 0; n < ids.length; n++, k += row) {
          const x = D[k], y = D[k + 1], z = D[k + 2], keep = 1 - closed * pressed[n];
          if (!keep || !x && !y && !z) continue;
          let c0 = 0, c1 = 0, c2 = 0, c3 = 0, c4 = 0, c5 = 0, c6 = 0, c7 = 0, c8 = 0;
          for (let j = starts[n]; j < starts[n + 1]; j++) {
            const w = share[j], s = link[j];
            c0 += w * spins[s]; c1 += w * spins[s + 1]; c2 += w * spins[s + 2];
            c3 += w * spins[s + 3]; c4 += w * spins[s + 4]; c5 += w * spins[s + 5];
            c6 += w * spins[s + 6]; c7 += w * spins[s + 7]; c8 += w * spins[s + 8];
          }
          const A = c4 * c8 - c5 * c7, B = c5 * c6 - c3 * c8, C = c3 * c7 - c4 * c6;
          const det = c0 * A + c1 * B + c2 * C, s = keep / (abs(det) < .004 ? .004 * (sign(det) || 1) : det);
          const E = c2 * c7 - c1 * c8, F = c0 * c8 - c2 * c6, G = c1 * c6 - c0 * c7;
          const H = c1 * c5 - c2 * c4, I = c2 * c3 - c0 * c5, J = c0 * c4 - c1 * c3, o = 3 * ids[n];
          a[o] += s * (A * x + B * y + C * z);
          a[o + 1] += s * (E * x + F * y + G * z);
          a[o + 2] += s * (H * x + I * y + J * z);
          if (!shaded) continue;
          const u = D[k + 3], v = D[k + 4], t = D[k + 5];
          b[o] += s * (A * u + B * v + C * t);
          b[o + 1] += s * (E * u + F * v + G * t);
          b[o + 2] += s * (H * u + I * v + J * t);
        }
        position.needsUpdate = true;
        if (shaded) normal.needsUpdate = true;
      },
      release() {
        if (!hung) return;
        hung = false;
        copy(saved, position.array, true);
        position.needsUpdate = true;
        if (!shaded) return;
        copy(light, normal.array, true);
        normal.needsUpdate = true;
      },
    };
  }

  const arms = [], up = new Vector3(), along = new Vector3(), fore = new Vector3(), origin = new Vector3();
  const point = (out, name) => out.setFromMatrixPosition(bones[name].matrixWorld);
  // How both arms are raised and turned, and how far each lies closed.
  function read() {
    point(up, 'neck_01').sub(point(origin, 'spine_01')).normalize();
    return ['l', 'r'].map((side, i) => {
      const rise = up.dot(point(along, 'lowerarm_' + side).sub(point(origin, 'upperarm_' + side)).normalize());
      const lift = smoothstep(rise, -.86, -.42);
      if (!lift) return [0, 0, 0, 0, 0];
      point(fore, 'hand_' + side).sub(point(origin, 'lowerarm_' + side)).normalize();
      return [...poses[i].read([]), lift, .5 * smoothstep(-fore.dot(along), .5, .85)];
    });
  }
  function hang(turns, mesh) {
    still.multiplyMatrices(skeleton.bones[chest].matrixWorld, skeleton.boneInverses[chest]).invert();
    fresh.fill(0);
    turns.forEach((turn, i) => { if (turn[3]) (arms[i] ??= hold(i)).hang(turn, mesh); });
  }
  function release(mesh) {
    for (const i of [1, 0]) arms[i]?.release(mesh);
  }
  let posed;
  return {
    release,
    hang() { hang(posed = read()); },
    // A driver of the skeleton can raise an arm without calling setPose.
    get turned() { return read().some((turn, i) => turn.some((v, k) => Math.abs(v - posed[i][k]) > (k < 3 ? .02 : 1e-4))); },
    // Lay one mesh anew for the present skeleton.
    press(mesh) {
      release(mesh);
      hang(read(), mesh);
    },
  };
}
