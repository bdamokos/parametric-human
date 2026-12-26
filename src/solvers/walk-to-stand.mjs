// From the last steps of a walk into the way a figure stands. The walk brings
// its feet to where the stance wants them. While the last one lands, hips,
// trunk and arms go over into the stance, which has begun by then: the weight
// goes to the leg that likes to carry and the hands go to what they do first.
import { Quaternion, Vector3 } from 'three';
import { createHelperDriver } from '../shared/helpers.mjs';
import { evaluateLocomotionPose } from './footstep-pose.mjs';
import { createIdleLife } from './idle-life.mjs';
import { poseLeg, rigFor, sides } from './locomotion-rig.mjs';
import { sampleStance } from './motor-variability.mjs';
import { shoulderGirdle } from '../shared/shoulder-girdle.mjs';

const ease = x => { const u = Math.min(1, Math.max(0, x)); return u * u * u * (10 + u * (6 * u - 15)); };
const legBones = /^(thigh|calf|foot|ball)_/;

// The clock of the idle motion, so that the hands start on their first use as
// the last foot lands, with the weight on the leg that likes to carry.
function clockOf({ ways, first, every, habit }, seed, lands) {
  const uses = ways.length - 1, side = Math.sign(habit) || 1;
  let best = 0, most = -Infinity;
  for (let k = 0; k < 24 * ways.length; k++) {
    if (uses && (first + k) % ways.length !== 1) continue;
    const from = (k - .5) * every;
    let load = Infinity;
    for (const after of [.5, 2, 4, 6, 8]) load = Math.min(load, side * sampleStance(from + after, { seed, restlessness: 1.2, habit }).load);
    if (load > most) [most, best] = [load, from];
    if (load > .5) break;
  }
  return best - lands;
}

// `route` comes from planFootsteps with a `standing` plan. `pose(seconds, state)`
// poses the figure at any moment from the start of the walk on. `state` is what
// createIdleLife's `sample` takes: a face, a pose for the parts that neither
// walk nor stand. It returns the same as that does.
export function createArrival(human, { route, seed = 0, ...options }) {
  const { standing, arrival, targetPos, targetYaw } = route;
  if (!standing || !arrival) throw new TypeError('Expected a route planned with `standing`');
  const { skeleton } = human, { mark } = standing, tempo = arrival.time;
  const place = { root: { x: targetPos.x, z: targetPos.z, yaw: -targetYaw }, surfaceY: mark?.surfaceY ?? 0 };
  const drive = createHelperDriver(human), girdle = shoulderGirdle(skeleton);
  // The hips begin to give as the braking foot has landed. The last one lands
  // on the way, and the stance is there about as long after it.
  const start = arrival.start, end = arrival.feet + 1.5 * tempo, shift = clockOf(standing, seed, arrival.feet - .25 * tempo);
  // Count any small steps from this arrival, independently of the clock
  // chosen for the hands.
  const waiting = standing.change ? { ...standing, change: { ...standing.change, at: standing.change.at + shift + end } } : standing;
  const idle = createIdleLife({ seed, standing: waiting, ...options });
  const upper = skeleton.bones.filter(b => !legBones.test(b.name) && b.name !== 'pelvis'), kept = upper.map(() => new Quaternion());
  const pelvis = skeleton.getBoneByName('pelvis'), hips = { p: new Vector3(), q: new Quaternion() }, p = new Vector3(), q = new Quaternion();

  // Where the ankles are in the pose as it stands, and which way the knees point.
  function legsOf() {
    const rig = rigFor(skeleton);
    return Object.fromEntries(sides.map(side => {
      const { hip, knee, foot, toe } = rig[side], at = foot.b.getWorldPosition(new Vector3()), top = hip.b.getWorldPosition(new Vector3());
      const axis = top.sub(at).normalize(), out = knee.b.getWorldPosition(new Vector3()).sub(at);
      out.addScaledVector(axis, -out.dot(axis));
      out.addScaledVector(axis, -out.y / axis.y);
      return [side, { at, facing: Math.atan2(-out.x, out.z), thigh: hip.b.getWorldQuaternion(new Quaternion()), calf: knee.b.getWorldQuaternion(new Quaternion()), foot: foot.b.getWorldQuaternion(new Quaternion()), toe: toe.b.getWorldQuaternion(new Quaternion()) }];
    }));
  }

  // The arms swing from shoulders at rest.
  function walk(seconds) {
    for (const control of Object.values(girdle.controls)) for (const name in control) control[name] = 0;
    return evaluateLocomotionPose(skeleton, route, seconds);
  }

  function pose(seconds, state = {}) {
    if (!Number.isFinite(seconds)) throw new TypeError('Expected time in seconds');
    const time = seconds + shift, walks = seconds <= start;
    const frame = idle.sample(time, { ...state, pose: { ...place, ...state.pose, root: place.root }, ...walks && { stance: false } });
    human.setPose(frame.pose);
    if (seconds >= end) return frame;
    if (walks) {
      walk(seconds);
      drive();
      return frame;
    }
    const share = ease((seconds - start) / (end - start)), stood = legsOf();
    pelvis.getWorldPosition(hips.p);
    pelvis.getWorldQuaternion(hips.q);
    upper.forEach((b, i) => kept[i].copy(b.quaternion));
    const { feet, yaw } = walk(seconds), rig = rigFor(skeleton);
    pelvis.getWorldPosition(p).lerp(hips.p, share);
    pelvis.getWorldQuaternion(q).slerp(hips.q, share);
    // The feet stay on their plants. What is left between the two, under a
    // millimetre, goes once both are down.
    const settled = ease((seconds - arrival.feet) / (end - arrival.feet));
    const legs = sides.map(side => {
      const leg = rig[side], foot = feet[side];
      return { leg, foot, side, hip: leg.offset.clone().applyQuaternion(q.clone().multiply(rig.pelvis.q.clone().invert())), ankle: foot.ankle.clone().lerp(stood[side].at, settled) };
    });
    // Hips on their way stay within reach of both feet, as in the walk.
    for (const { leg, hip, ankle } of legs) {
      const dx = p.x + hip.x - ankle.x, dz = p.z + hip.z - ankle.z, most = .9999 * (leg.a + leg.b);
      p.y = Math.min(p.y, ankle.y - hip.y + Math.sqrt(Math.max(0, most * most - dx * dx - dz * dz)));
    }
    pelvis.position.copy(pelvis.parent.worldToLocal(p.clone()));
    pelvis.quaternion.copy(pelvis.parent.getWorldQuaternion(new Quaternion()).invert().multiply(q));
    pelvis.updateWorldMatrix(true, false);
    for (const { leg, foot, side, hip, ankle } of legs) {
      // The knee turns to where the stance has it, and takes .55 from the foot.
      const own = yaw + .55 * (foot.yaw - yaw), faces = own + settled * Math.atan2(Math.sin(stood[side].facing - own), Math.cos(stood[side].facing - own));
      poseLeg(leg, { ...foot, hip: hip.add(p), ankle }, (faces - .55 * foot.yaw) / .45);
      const now = [leg.hip, leg.knee, leg.foot, leg.toe].map(({ b }) => ({ b, at: b.getWorldPosition(new Vector3()), turn: b.getWorldQuaternion(new Quaternion()) }));
      // Thigh and shank only roll about themselves, so that the ankle stays.
      for (const [i, bone] of [[0, 'thigh'], [1, 'calf']]) {
        const line = now[i + 1].at.clone().sub(now[i].at).normalize(), way = stood[side][bone].clone().multiply(now[i].turn.clone().invert());
        const roll = 2 * Math.atan2(way.x * line.x + way.y * line.y + way.z * line.z, way.w);
        now[i].turn.premultiply(new Quaternion().setFromAxisAngle(line, settled * Math.atan2(Math.sin(roll), Math.cos(roll))));
      }
      now[2].turn.slerp(stood[side].foot, settled);
      now[3].turn.slerp(stood[side].toe, settled);
      for (const { b, turn } of now) b.quaternion.copy(b.parent.getWorldQuaternion(new Quaternion()).invert().multiply(turn));
    }
    upper.forEach((b, i) => b.quaternion.slerp(kept[i], share));
    pelvis.updateWorldMatrix(true, true);
    drive();
    return frame;
  }
  return { pose, start, end, idle, standing };
}
