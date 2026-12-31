// Room for the arms beside a bag that is worn. An arm that would swing into the
// bag swings less, moves its swing ahead of the bag or behind it, or goes a
// little further out: whatever changes the walk least.
import { Vector3 } from 'three';
import { contactSurfaces } from '../shared/cloth.mjs';
import { unposed } from '../shared/own-geometry.mjs';
import { CARRIED, wornAs } from '../shared/worn.mjs';
import { sign } from './footstep-plan.mjs';
import { evaluateLocomotionPose } from './footstep-pose.mjs';

// Points of the bag lie so far apart, in metres, and so many poses make a stride.
const GRAIN = .018, POSES = 10;
// Half the thickness of the forearm at the elbow and the wrist and of the open hand.
const THICK = [.045, .034, .032], AIR = .008;
const SWINGS = [1, .85, .7, .55, .4], TURNS = [0, 3, 6, 9, 12, 15, 18], OUTS = [0, 3];
// The changes of a swing from the least to the most, in degrees.
const degree = Math.PI / 180, WAYS = SWINGS.flatMap(swing => TURNS.flatMap(size => (size ? [-size, size] : [0]).flatMap(turn => OUTS.map(out => ({ swing, turn, out, cost: 18 * (1 - swing) + size + 4 * out }))))).sort((a, b) => a.cost - b.cost);
// So much may be left, in metres: cloth and bag give way.
const LEFT = .003;
// Any bag that is worn, without its straps, which lie on the body.
const isBag = mesh => { const { layer, kind } = wornAs(mesh); return layer === CARRIED && kind !== 'strap'; };

// The surface of the bags as they hang now, in the figure as it was fitted, by the joint that they ride on.
function surfaceOf(rig) {
  const { skeleton } = rig.pelvis, grain = GRAIN / rig.scale, corners = [0, 1, 2].map(() => new Vector3()), found = new Map(), p = new Vector3();
  for (const mesh of contactSurfaces.get(skeleton) ?? []) {
    if (!isBag(mesh)) continue;
    const { index, attributes: { position, skinIndex } } = mesh.geometry, count = index?.count ?? position.count;
    for (let i = 0; i < count; i += 3) {
      const ids = [0, 1, 2].map(j => index ? index.getX(i + j) : i + j), joint = skinIndex.getX(ids[0]);
      ids.forEach((id, j) => unposed(mesh, id, corners[j]).applyMatrix4(mesh.bindMatrix));
      const [a, b, c] = corners, n = Math.max(1, Math.ceil(Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a)) / grain));
      if (!found.has(joint)) found.set(joint, new Map());
      const cells = found.get(joint);
      for (let u = 0; u <= n; u++) for (let v = 0; v <= n - u; v++) {
        p.copy(a).multiplyScalar(u / n).addScaledVector(b, v / n).addScaledVector(c, 1 - (u + v) / n);
        const cell = [p.x, p.y, p.z].map(x => Math.floor(x / grain)).join();
        if (!cells.has(cell)) cells.set(cell, p.clone());
      }
    }
  }
  return [...found].map(([joint, cells]) => ({ joint, points: [...cells.values()] }));
}

// How far the arm goes into the bag, in metres, when it is turned about the shoulder.
function depth({ shoulder, joints, points }, k, forward, out) {
  const [c, s, co, so] = [Math.cos(forward), Math.sin(forward), Math.cos(out), Math.sin(k * out)];
  const arm = joints.map(({ x, y, z }) => {
    const down = y * c + z * s, ahead = z * c - y * s;
    return [shoulder.x + x * co - down * so, shoulder.y + down * co + x * so, shoulder.z + ahead];
  });
  let most = 0;
  for (let i = 0; i < arm.length - 1; i++) {
    const [ax, ay, az] = arm[i], bx = arm[i + 1][0] - ax, by = arm[i + 1][1] - ay, bz = arm[i + 1][2] - az, long = bx * bx + by * by + bz * bz;
    for (const p of points) {
      const x = p.x - ax, y = p.y - ay, z = p.z - az, t = Math.max(0, Math.min(1, (x * bx + y * by + z * bz) / long));
      const own = THICK[i] + (THICK[i + 1] - THICK[i]) * t + AIR - Math.hypot(x - t * bx, y - t * by, z - t * bz);
      if (own > most) most = own;
    }
  }
  return most;
}

/**
 * How the arms of `walk` give way to the bags that `rig` wears: for each side of
 * `free` null, or `swing`, a share of the usual swing, with `back` and `out` in
 * radians. Poses the skeleton.
 */
export function roomForArms(rig, walk, free) {
  const { skeleton } = rig.pelvis, found = { left: null, right: null }, { scale } = rig;
  let surface = surfaceOf(rig);
  if (!surface.length) return found;
  const middle = Math.max(0, Math.min(walk.steps.length - 3, Math.floor(walk.steps.length / 2) - 1)), from = walk.steps[middle].start, until = walk.steps[Math.min(walk.steps.length - 1, middle + 2)].start;
  const poses = { left: [], right: [] };
  // In a walk with both arms free a bag hangs elsewhere than at rest.
  if (evaluateLocomotionPose(skeleton, walk, (from + until) / 2).striding) surface = surfaceOf(rig);
  for (let i = 0; i < POSES; i++) {
    evaluateLocomotionPose(skeleton, walk, from + (until - from) * i / POSES);
    for (const side of free) {
      const s = side[0], places = [rig[side].arm.b, rig[side].forearm.b, rig[side].hand.b, skeleton.getBoneByName('middle_01_' + s) ?? rig[side].hand.b].map(b => b.getWorldPosition(new Vector3()));
      for (const { joint, points } of surface) {
        // In the frame of the figure as it was fitted, in metres.
        const [shoulder, ...joints] = places.map(p => skeleton.bones[joint].worldToLocal(p.clone()).applyMatrix4(skeleton.boneInverses[joint].clone().invert()).multiplyScalar(scale));
        joints.forEach(p => p.sub(shoulder));
        poses[side].push({ shoulder, joints, at: Math.atan2(joints[1].z, -joints[1].y), points: points.map(p => p.clone().multiplyScalar(scale)) });
      }
    }
  }
  for (const side of free) {
    const own = poses[side], k = sign(side), mean = own.reduce((sum, { at }) => sum + at, 0) / own.length;
    // Only what the arm can touch at all.
    for (const pose of own) pose.points = pose.points.filter(p => k * p.x > 0 && p.distanceTo(pose.shoulder) < .95);
    const into = (swing, turn, out) => own.reduce((most, pose) => Math.max(most, depth(pose, k, (1 - swing) * (mean - pose.at) + turn, out)), 0);
    if (!into(1, 0, 0)) continue;
    let best = null;
    for (const way of WAYS) {
      const deep = into(way.swing, way.turn * degree, way.out * degree);
      if (!best || deep < best.deep) best = { ...way, deep };
      if (deep < LEFT) break;
    }
    if (best.cost) found[side] = { swing: best.swing, back: -best.turn * degree, out: best.out * degree };
  }
  return found;
}
