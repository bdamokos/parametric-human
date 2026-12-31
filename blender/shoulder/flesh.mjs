// Bones and muscles of the left shoulder, and the skin of a pose over them.
//
// Every skin point keeps the depth of flesh it has at rest over the smooth union
// of all strands (implicit skinning, Vaillant et al. 2013). In a pose the strands
// follow their bones, run round the head of the humerus and swell as they shorten.
// Lengths are metres in the bind pose, x to the body's left, y up, z ahead.
import { MathUtils, Matrix4, Vector3 } from 'three';

const { hypot, max, min, exp, log, sqrt, sin, PI } = Math, { clamp } = MathUtils;
const BLEND = .008, COVER = .004, BEADS = 9, SWELL = [.72, 1.4], MM = 1e-3;
const BONES = ['spine_03', 'neck_01', 'clavicle_l', 'scapula_l', 'upperarm_l'];

/** Transforms from the bind pose to the present one, seen from the chest. */
export function moves({ root, skeleton: { bones, boneInverses } }) {
  root.updateMatrixWorld(true);
  const of = name => { const k = bones.findIndex(b => b.name === name); return bones[k].matrixWorld.clone().multiply(boneInverses[k]); };
  const chest = of('spine_03').invert();
  return Object.fromEntries(BONES.map(name => [name, chest.clone().multiply(of(name))]));
}
export const REST = Object.fromEntries(BONES.map(name => [name, new Matrix4()]));

/** Strands for one body. `joint(name)` is a resting joint, `arm` lists the points that only the arm moves. */
export function anatomy(joint, points, arm) {
  const S = joint('upperarm_l'), E = joint('lowerarm_l'), tip = joint('scapula_l'), inner = joint('clavicle_l'), neck = joint('neck_01');
  const scale = S.x / .169, L = S.distanceTo(E), axis = E.clone().sub(S).normalize();
  const ahead = new Vector3(0, 0, 1).addScaledVector(axis, -axis.z).normalize(), out = new Vector3().crossVectors(ahead, axis).normalize();
  if (out.x < 0) out.negate();
  const mm = (origin, x, y, z) => origin.clone().add(new Vector3(x, y, z).multiplyScalar(MM * scale));
  const by = (x, y, z) => mm(S, x, y, z), collar = (share, ...at) => mm(inner.clone().lerp(tip, share), ...at);
  const shaft = (share, o, a) => S.clone().addScaledVector(axis, share * L).addScaledVector(out, o * MM * scale).addScaledVector(ahead, a * MM * scale);
  // Name, where it starts, where it ends, its radius at both ends and in the middle, and whether it runs round the humerus.
  const middle = shaft(.45, 12, 2), strands = [];
  const strand = (name, from, a, to, b, r0, r1, r2, round = true) => strands.push({ name, from, a, to, b, r: [r0, r1, r2].map(v => v * MM * scale), round });
  strand('deltoid, front', 'clavicle_l', collar(.68, 0, -4, 4), 'upperarm_l', middle, 8, 17, 9);
  strand('deltoid, front side', 'clavicle_l', collar(.93, 2, -6, 8), 'upperarm_l', middle, 9, 18, 9);
  strand('deltoid, side', 'scapula_l', tip.clone().add(new Vector3(.010, -.008, -.004)), 'upperarm_l', middle, 9, 18, 9);
  strand('deltoid, back side', 'scapula_l', by(-14, 16, -22), 'upperarm_l', middle, 9, 18, 9);
  strand('deltoid, back', 'scapula_l', by(-42, 10, -44), 'upperarm_l', middle, 7, 16, 9);
  strand('pectoralis, collarbone', 'clavicle_l', collar(.45, 0, -10, 2), 'upperarm_l', shaft(.22, 6, 14), 9, 13, 7);
  strand('pectoralis, breastbone', 'spine_03', by(-105, -62, 62), 'upperarm_l', shaft(.18, 4, 14), 10, 14, 7);
  strand('pectoralis, ribs', 'spine_03', by(-85, -100, 72), 'upperarm_l', shaft(.14, 2, 14), 10, 13, 7);
  strand('teres major', 'scapula_l', by(-85, -130, -70), 'upperarm_l', shaft(.20, -6, -4), 11, 17, 7);
  strand('latissimus', 'spine_03', by(-55, -185, -55), 'upperarm_l', shaft(.17, -8, 2), 11, 13, 6);
  strand('triceps', 'scapula_l', by(-10, -24, -12), 'upperarm_l', shaft(.5, -4, -18), 9, 17, 18);
  strand('infraspinatus', 'scapula_l', by(-90, -70, -72), 'scapula_l', by(-6, -6, -22), 14, 15, 12, false);
  strand('teres minor', 'scapula_l', by(-90, -120, -72), 'scapula_l', by(-22, -30, -30), 14, 15, 14, false);
  strand('supraspinatus', 'scapula_l', by(-95, 2, -58), 'scapula_l', by(-10, 14, -12), 14, 14, 9, false);
  strand('trapezius, neck', 'neck_01', neck.clone().add(new Vector3(.022 * scale, .05, -.01)), 'scapula_l', by(-14, 24, -4), 18, 15, 7, false);
  strand('trapezius, back', 'spine_03', by(-140, 30, -50), 'scapula_l', by(-30, 18, -28), 16, 14, 8, false);
  // The humerus, and below the deltoid the whole arm as thick as it is.
  const head = .023 * scale, core = [[S.clone(), head], [S.clone().addScaledVector(axis, .12 * L), .019 * scale]];
  for (let share = .3; share <= .96; share += .11) {
    const centre = S.clone().addScaledVector(axis, share * L), ring = [];
    for (const i of arm) {
      const q = new Vector3().fromArray(points, 3 * i).sub(centre), along = q.dot(axis);
      if (Math.abs(along) < .012) ring.push(q.addScaledVector(axis, -along));
    }
    if (ring.length < 6) continue;
    const mean = ring.reduce((sum, q) => sum.add(q), new Vector3()).divideScalar(ring.length);
    core.push([centre.add(mean), max(.02, ring.reduce((sum, q) => sum + q.distanceTo(mean), 0) / ring.length - .007)]);
  }
  const cage = { centre: new Vector3(0, S.y - .20 * scale, S.z + .022 * scale), radius: new Vector3(.128, .255, .083).multiplyScalar(scale) };
  const body = { S, head, strands, core, cage };
  // Each strand is as thick as leaves an even layer of skin and fat over it.
  const near = [];
  for (let k = 0; k < points.length; k += 3) if (points[k] > .03 && hypot(points[k] - S.x, points[k + 1] - S.y, points[k + 2] - S.z) < .17) near.push(k);
  for (let pass = 0; pass < 4; pass++) {
    const flesh = union(body, REST), slope = [0, 0, 0], over = {};
    for (const k of near) { const p = [points[k], points[k + 1], points[k + 2]]; (over[flesh.nearest(...p)] ??= []).push(flesh(...p, slope)); }
    for (const s of strands) {
      const depths = over[s.name]?.sort((a, b) => a - b);
      if (depths?.length >= 5) { const off = .7 * clamp(depths[Math.floor(.4 * depths.length)] - COVER, -.006, .006); s.r = s.r.map(r => max(.004, r + off)); }
    }
  }
  return body;
}

// A strand as a row of beads, taut from end to end round the head of the humerus.
function lay({ a, b, from, to, r, round }, by, { S, head }) {
  const start = a.clone().applyMatrix4(by[from]), end = b.clone().applyMatrix4(by[to]), centre = S.clone().applyMatrix4(by.upperarm_l);
  const beads = Array.from({ length: BEADS }, (_, k) => start.clone().lerp(end, k / (BEADS - 1))), clear = head + .55 * r[1];
  if (round) for (let pass = 0; pass < 60; pass++) {
    for (let k = 1; k < BEADS - 1; k++) beads[k].lerp(beads[k - 1].clone().add(beads[k + 1]).multiplyScalar(.5), .6);
    for (let k = 1; k < BEADS - 1; k++) { const q = beads[k].clone().sub(centre), d = q.length(); if (d < clear) beads[k].addScaledVector(q, (clear - d) / max(d, 1e-6)); }
  }
  return beads;
}

/** Signed distance to the smooth union of all strands in a pose. Its slope goes to the last argument. */
export function union({ S, head, strands, core, cage }, by, restLengths) {
  const parts = [], names = [];
  const add = (a, b, r0, r1, name) => { const u = b.clone().sub(a); parts.push(a.x, a.y, a.z, u.x, u.y, u.z, max(1e-9, u.lengthSq()), r0, r1); names.push(name); };
  const lengths = strands.map((s, n) => {
    const beads = lay(s, by, { S, head }), length = beads.slice(1).reduce((sum, q, k) => sum + q.distanceTo(beads[k]), 0);
    const swell = restLengths ? clamp(sqrt(restLengths[n] / length), ...SWELL) : 1, [r0, r1, r2] = s.r;
    const radius = t => swell * (r0 + (r2 - r0) * t + (r1 - (r0 + r2) / 2) * sin(PI * t));
    for (let k = 0; k < BEADS - 1; k++) add(beads[k], beads[k + 1], radius(k / (BEADS - 1)), radius((k + 1) / (BEADS - 1)), s.name);
    return length;
  });
  const shaft = core.map(([q, r]) => [q.clone().applyMatrix4(by.upperarm_l), r]);
  for (let k = 0; k + 1 < shaft.length; k++) add(shaft[k][0], shaft[k + 1][0], shaft[k][1], shaft[k + 1][1], 'arm');
  const flat = Float64Array.from(parts), { centre: o, radius: R } = cage, q = [0, 0, 0];
  const part = (k, x, y, z) => { // distance to one tapered part, and the way from its axis in q
    const dx = x - flat[k], dy = y - flat[k + 1], dz = z - flat[k + 2], t = clamp((dx * flat[k + 3] + dy * flat[k + 4] + dz * flat[k + 5]) / flat[k + 6], 0, 1);
    q[0] = dx - t * flat[k + 3]; q[1] = dy - t * flat[k + 4]; q[2] = dz - t * flat[k + 5];
    const l = hypot(...q) || 1e-9;
    for (let c = 0; c < 3; c++) q[c] /= l;
    return l - flat[k + 7] - t * (flat[k + 8] - flat[k + 7]);
  };
  const distance = (x, y, z, slope) => {
    let sum = 0, gx = 0, gy = 0, gz = 0;
    const put = (d, a, b, c) => { const w = exp(-d / BLEND); sum += w; gx += w * a; gy += w * b; gz += w * c; };
    for (let k = 0; k < flat.length; k += 9) { const d = part(k, x, y, z); put(d, ...q); }
    // The ribs, as a rounded cage.
    const ax = (x - o.x) / R.x, ay = (y - o.y) / R.y, az = (z - o.z) / R.z, l = hypot(ax, ay, az) || 1e-9, n = [ax / R.x, ay / R.y, az / R.z], g = hypot(...n) || 1e-9;
    put(l * (l - 1) / g, ...n.map(v => v / g));
    slope[0] = gx / sum; slope[1] = gy / sum; slope[2] = gz / sum;
    return -BLEND * log(sum);
  };
  distance.nearest = (x, y, z) => { let best = Infinity, name; for (let k = 0; k < names.length; k++) { const d = part(9 * k, x, y, z); if (d < best) [best, name] = [d, names[k]]; } return name; };
  distance.lengths = lengths;
  return distance;
}

/** Points that are no neighbours at rest and may meet in a pose, pair after pair. */
export function strangers(rest, share) {
  const out = [];
  for (let i = 0; i < share.length; i++) for (let j = 0; j < i; j++) {
    if (max(share[i], share[j]) > .05 && hypot(rest[3 * i] - rest[3 * j], rest[3 * i + 1] - rest[3 * j + 1], rest[3 * i + 2] - rest[3 * j + 2]) > APART) out.push(i, j);
  }
  return Int32Array.from(out);
}

const SLIP = .8, EVEN = .12, STAY = .35, STEP = .008, APART = .025, TOUCH = .02, SKIN = .0015;
/**
 * Moves points `x` to their depth in the flesh and evens the skin out along itself.
 * `facing` lists the points that may meet. `joints` is where the joints put them, which counts where `share` is below 1.
 */
export function settle(x, { joints, flesh, depth, share, near, normals, passes, facing }) {
  const y = x.slice(), slope = [0, 0, 0], u = [0, 0, 0];
  for (let pass = 0; pass < passes; pass++) {
    for (let i = 0; i < depth.length; i++) if (share[i] >= 1e-3) {
      const o = 3 * i, d = flesh(x[o], x[o + 1], x[o + 2], slope), step = .8 * share[i] * clamp((d - depth[i]) / max(.2, slope[0] ** 2 + slope[1] ** 2 + slope[2] ** 2), -STEP, STEP);
      for (let c = 0; c < 3; c++) x[o + c] -= step * slope[c];
    }
    const n = normals(x), rate = passes - pass < 6 ? .4 : 1;
    y.set(x);
    // Skin that meets other skin across a fold stays on its own side of it.
    if (pass % 3 === 0) for (let k = 0; k < facing.length; k += 2) {
      const i = facing[k], j = facing[k + 1], a = 3 * i, b = 3 * j, dx = x[a] - x[b], dy = x[a + 1] - x[b + 1], dz = x[a + 2] - x[b + 2];
      if (dx * dx + dy * dy + dz * dz > TOUCH * TOUCH || n[a] * n[b] + n[a + 1] * n[b + 1] + n[a + 2] * n[b + 2] > 0) continue;
      const nx = n[b] - n[a], ny = n[b + 1] - n[a + 1], nz = n[b + 2] - n[a + 2], l = hypot(nx, ny, nz) || 1, lack = SKIN - (dx * nx + dy * ny + dz * nz) / l;
      if (lack <= 0) continue;
      const push = .5 * min(lack, .004) / l / (share[i] + share[j]), p = push * share[i], q = push * share[j];
      y[a] += p * nx; y[a + 1] += p * ny; y[a + 2] += p * nz;
      y[b] -= q * nx; y[b + 1] -= q * ny; y[b + 2] -= q * nz;
    }
    for (let i = 0; i < depth.length; i++) if (share[i] >= 1e-3 && near[i].length) {
      const o = 3 * i;
      for (let c = 0; c < 3; c++) u[c] = near[i].reduce((sum, [j, w]) => sum + w * x[3 * j + c], -x[o + c]);
      const off = u[0] * n[o] + u[1] * n[o + 1] + u[2] * n[o + 2];
      for (let c = 0; c < 3; c++) y[o + c] += share[i] * rate * (SLIP * (u[c] - off * n[o + c]) + EVEN * off * n[o + c]);
    }
    for (let k = 0; k < x.length; k++) x[k] = y[k] + (1 - share[Math.floor(k / 3)]) * STAY * (joints[k] - y[k]);
  }
  return x;
}
