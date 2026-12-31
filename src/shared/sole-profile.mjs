// Sagittal section of a fitted sole. Distances are relative to the ankle.
// A skinned sample moves partly with the foot and partly about the MTP joint.
import { Vector3 } from 'three';
import { DEG } from '../math.mjs';
import { asCut, contactSurfaces } from './cloth.mjs';
import { unposed } from './own-geometry.mjs';

// Footwear supplies the current beds in world metres. The toe controller
// can refit its last request when footwear repositions a leg.
export const footbeds = new WeakMap();
export const footMotion = new WeakMap();

// How far the toes bend back under a lifting heel. Up to about twenty degrees
// they stay flat. Then they give less and less, and the foot rolls on over
// their tips, which raises the ankle further before it leaves the floor. The firm
// sole of a boot begins to roll at eight degrees: 22 at push-off instead of 30.
const FLAT = 18 * DEG, GIVE = 8 * DEG;
export const FIRM = 8 * DEG;
export function toesUnder(lift, flat = FLAT) {
  const x = Math.max(0, lift - flat);
  return lift - .85 * x * x / (x + GIVE);
}
// The other way round: how far the heel is up over toes that bend by `turn`.
export function heelOver(turn, flat = FLAT) {
  const even = Math.min(turn, flat), x = turn - even - GIVE;
  return even + (x + Math.sqrt(x * x + .6 * GIVE * (x + GIVE))) / .3;
}
const toeRate = (lift, flat) => {
  const x = Math.max(0, lift - flat);
  return .85 * x * (x + 2 * GIVE) / (x + GIVE) ** 2;
};

// Somebody who kneels or squats on the toes lets the weight press them flat. They
// give way much further than in a step, up to 58 degrees under a foot that stands
// nearly upright.
const PRESSED = 35 * DEG, STOP = 20 * DEG;
export function toesPressed(lift) {
  const x = Math.max(0, lift - PRESSED);
  return lift - .73 * x * x / (x + STOP);
}
const pressedRate = lift => {
  const x = Math.max(0, lift - PRESSED);
  return .73 * x * (x + 2 * STOP) / (x + STOP) ** 2;
};

export function soleProfile(skeleton, foot, toe, origin, ball, scale) {
  const vertices = [];
  let stiff = false, flat = FLAT;
  const p = new Vector3();
  const ankle = skeleton.bones.indexOf(foot), mtp = skeleton.bones.indexOf(toe);
  for (const mesh of contactSurfaces.get(skeleton) ?? []) {
    if (mesh.skeleton !== skeleton || mesh.userData.contact === false) continue;
    // A shoe that folds at one joint is only fit for the bend of a step.
    stiff ||= mesh.userData.stiff;
    if (mesh.userData.firm) flat = FIRM;
    // Shoes are measured straight, also under somebody who is on the toes when a solver asks first.
    const { index, attributes: { position, skinIndex, skinWeight } } = mesh.geometry, cut = mesh.material.name === 'Garment_feet' && asCut(mesh);
    const used = new Uint8Array(position.count);
    if (index) for (const i of index.array) used[i] = 1;
    for (let i = 0; i < position.count; i++) {
      if (index && !used[i]) continue;
      let w = 0, f = 0;
      for (let j = 0; j < 4; j++) {
        const joint = skinIndex.getComponent(i, j);
        if (joint === mtp) w += skinWeight.getComponent(i, j);
        if (joint === ankle) f += skinWeight.getComponent(i, j);
      }
      if (w + f < .975) continue;
      // Apply identity morphs without sampling the current animation.
      (cut ? p.fromArray(cut, 3 * i) : unposed(mesh, i, p)).applyMatrix4(mesh.bindMatrix).sub(origin).multiplyScalar(scale);
      if (p.y > 0) continue;
      const y = w * (p.y - ball.y), z = w * (p.z - ball.z);
      // A few sole vertices carry a trace of calf influence. The calf
      // also rotates around the ankle. Bound its downward projection by
      // the length of that residual vector, even in plantar flexion.
      const residual = Math.max(0, 1 - w - f);
      vertices.push({ x: p.x, y: p.y * (1 - residual) - y, z: p.z * (1 - residual) - z,
        toeY: y, toeZ: z, reserve: residual * p.length() });
    }
  }
  if (!vertices.length) return null;
  // A capsule or a forefoot-only proxy may have no sole behind the
  // ankle. Extend its support to the anatomical heel for initial contact.
  if (!vertices.some(v => v.z < 0 && v.y + v.toeY < ball.y)) {
    const y = vertices.reduce((low, v) => Math.min(low, v.y + v.toeY), Infinity);
    for (const x of [-.02, .02]) vertices.push({ x, y, z: -.48 * ball.z, toeY: 0, toeZ: 0, reserve: 0 });
  }

  // A vertex's rotating part has height h and longitudinal velocity -h per
  // radian of pitch, and the toes turn at their own rate. Integrate the opposite
  // velocity of whichever vertex touches the ground, once at calibration.
  // This lets the contact migrate along a rounded heel without skating.
  const toes = lift => toesUnder(lift, flat);
  const increment = DEG / 2;
  const zero = 180, travel = new Float64Array(zero + 61);
  function tabulate(travel, dir, count, under = toes, rateOf = toeRate) {
    for (let i = 1; i <= count; i++) {
      const t = dir * (i - .5) * increment, c = Math.cos(t), s = Math.sin(t);
      const turn = t < 0 ? t + under(-t) : 0, rate = t < 0 ? rateOf(-t, flat) : 0, ct = Math.cos(turn), st = Math.sin(turn);
      let low = Infinity, velocity = 0;
      for (const v of vertices) {
        const y = c * v.y + s * v.z;
        const toe = t < 0 ? ct * v.toeY + st * v.toeZ : v.toeY;
        if (y + toe - v.reserve < low) {
          low = y + toe - v.reserve;
          velocity = y + rate * toe;
        }
      }
      travel[zero + dir * i] = travel[zero + dir * (i - 1)] + dir * increment * velocity;
    }
  }
  tabulate(travel, -1, zero);
  tabulate(travel, 1, 60);
  let pressed = stiff ? travel : null;
  // The heel up by `lift`, with the toes pressed flat.
  function resting(lift) {
    if (!pressed) tabulate(pressed = new Float64Array(zero + 1), -1, zero, toesPressed, pressedRate);
    const bend = (stiff ? toes : toesPressed)(lift), u = zero - lift / increment, i = Math.min(Math.floor(u), zero - 1);
    return { height: profile(-lift, bend).height, forward: pressed[i] + (u - i) * (pressed[i + 1] - pressed[i]), bend };
  }
  function profile(pitch, bend) {
    const c = Math.cos(pitch), s = Math.sin(pitch);
    const ct = Math.cos(pitch + bend), st = Math.sin(pitch + bend);
    let low = Infinity;
    for (const v of vertices)
      low = Math.min(low, c * v.y + s * v.z + ct * v.toeY + st * v.toeZ - v.reserve);
    const u = zero + pitch / increment, i = Math.floor(u);
    return { height: -low + 1e-6 * scale, forward: travel[i] + (u - i) * (travel[i + 1] - travel[i]) };
  }
  return Object.assign(profile, solePoints(vertices, ball.z, toes), { resting, toes });
}

// The lowest vertex in each cell of a 1 cm grid, and across the toe cap those
// the foot rolls over as it leaves. `r` is the height above a level floor.
// Enough to lay the sole on uneven ground.
export function solePoints(vertices, ball, toes) {
  let floor = Infinity, back = Infinity, front = -Infinity;
  for (const v of vertices) floor = Math.min(floor, v.y + v.toeY);
  const cells = new Map(), tips = [45, 60, 75].map(lift => lift * DEG);
  for (const v of vertices) {
    const r = v.y + v.toeY - floor, z = v.z + v.toeZ, across = Math.round(v.x / .010);
    const q = { x: v.x, z, r, y: v.y, along: v.z, toeY: v.toeY, toeZ: v.toeZ };
    const keep = (key, low) => { if (!(cells.get(key)?.low <= low)) cells.set(key, { q, low }); };
    if (r <= .035) keep(across + ',' + Math.round(z / .010), r);
    for (const lift of tips) keep(across + ' tip ' + lift, rollPoint(q, -lift, toes(lift))[1]);
  }
  const points = [...new Set([...cells.values()].map(cell => cell.q))], rows = new Map();
  // `behind` is the number of the next point towards the heel, if one is near.
  for (const i of [...points.keys()].sort((a, b) => points[a].z - points[b].z)) {
    const q = points[i], across = Math.round(q.x / .010), last = rows.get(across);
    if (q.z - points[last]?.z < .025) q.behind = last;
    rows.set(across, i);
  }
  for (const { z } of points) { back = Math.min(back, z); front = Math.max(front, z); }
  return { points, back, front, ball };
}

// A point of the sole in the frame of the ankle, with the foot pitched and
// the toes bent back against it.
export function rollPoint(q, pitch, bend) {
  const c = Math.cos(pitch), s = Math.sin(pitch), ct = Math.cos(pitch + bend), st = Math.sin(pitch + bend);
  return [q.x, c * q.y + s * q.along + ct * q.toeY + st * q.toeZ, c * q.along - s * q.y + ct * q.toeZ - st * q.toeY];
}
