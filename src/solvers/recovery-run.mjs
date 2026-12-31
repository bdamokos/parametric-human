// What a recovery reads of the walk or the run underneath it. A run is posed as a whole, so its frames are kept.
// Somebody who runs is in the air between two steps, where nothing holds the body, and the foot that
// stands then carries the weight of the whole beat. Method and sources: docs/recovery.md.
import { Quaternion } from 'three';
import { frameOfWalk, poseWalk } from './footstep-pose.mjs';
import { rigFor, sides } from './locomotion-rig.mjs';

const kept = new WeakMap(), STEP = 1 / 240;
const mix = (a, b, t) => a + (b - a) * t;

// The hips and both feet at one moment, as frameOfWalk() gives them.
export function frameOf(skeleton, route, t) {
  if (route.kind !== 'run') return frameOfWalk(skeleton, route, t);
  let frames = kept.get(route);
  if (!frames) kept.set(route, frames = new Map());
  const key = Math.round(t * 1e6);
  if (frames.has(key)) return frames.get(key);
  const { pelvis: center, feet, yaw } = poseWalk(skeleton, route, t, { arms: false }), { b, q } = rigFor(skeleton).pelvis;
  const frame = { p: { yaw }, center, orient: b.getWorldQuaternion(new Quaternion()).multiply(q.clone().invert()), feet: Object.fromEntries(sides.map(side => [side, { ...feet[side], hip: feet[side].hip.clone().sub(center) }])) };
  if (frames.size > 4000) frames.clear();
  frames.set(key, frame);
  return frame;
}

// The route as recovery-plan.mjs goes over it. `weight(t)` is the share of the body's weight that the ground carries.
export function readRun(skeleton, route) {
  const { steps, duration } = route, flat = v => ({ x: v.x, z: v.z }), at = of => {
    const list = [];
    return t => {
      const u = Math.min(duration, Math.max(0, t)) / STEP, i = Math.floor(u), get = k => list[k] ??= of(frameOf(skeleton, route, Math.min(duration, k * STEP))), a = get(i), b = get(i + 1);
      return Object.fromEntries(Object.keys(a).map(key => [key, mix(a[key], b[key], u - i)]));
    };
  };
  const foot = Object.fromEntries(sides.map(side => [side, at(({ feet }) => ({ ...flat(feet[side].ankle), y: feet[side].ankle.y, pitch: feet[side].pitch }))]));
  const contacts = steps.map((s, i) => { const next = steps[i + 1]?.land ?? duration, before = steps[i - 1]?.takeoff ?? s.land, flies = before < s.land && s.takeoff < next; return { from: s.land, till: Math.min(s.takeoff, duration), carries: flies ? ((s.land - before) / 2 + (next - s.takeoff) / 2 + s.takeoff - s.land) / (s.takeoff - s.land) : 1, flies }; });
  return { gravity: route.gravity, duration, runs: true,
    // A foot that leaves the floor before the other one has landed goes with the run until then.
    steps: steps.map((s, i) => { const lift = Math.max(s.lift, steps[i - 1]?.land ?? 0); return { side: s.side, kind: s.kind === 'close' ? 'close' : 'walk', off: s.lift, lift, land: s.land, early: lift - s.lift, leaps: Math.max(0, s.land - (steps[i - 1]?.takeoff ?? s.land)), to: flat(s.to.position), support: flat(s.support.position), yaw: route.yaw }; }),
    body: at(({ center }) => ({ ...flat(center), yaw: route.yaw })), foot: (side, t) => foot[side](t),
    weight(t) {
      let i = contacts.length - 1; while (i > 0 && contacts[i].from > t) i--;
      const c = contacts[i];
      if (!c.flies) return steps[i + 1] && t > c.till && t < steps[i + 1].land ? 0 : 1;
      return t >= c.till ? 0 : c.carries * Math.PI / 2 * Math.sin(Math.PI * (t - c.from) / (c.till - c.from));
    } };
}
