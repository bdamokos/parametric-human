// A person sits in a thing that someone else moves. The chair's own motion
// sways the trunk, the head steadies against it and looks where the ride goes.
// Metres, seconds, degrees in pose entries. Method: docs/pushing.md.
import { Quaternion, Vector3 } from 'three';
import { clamp, degree, smooth } from './footstep-plan.mjs';
import { solveTwoHandTargets } from './hand-ik.mjs';
import { rigFor } from './locomotion-rig.mjs';
import { samplePushedThing } from './push.mjs';
import { table } from './rolling.mjs';

const sides = [['l', 'left', 1], ['r', 'right', -1]];
// Upright trunk on a seat: swings at about 0.75 Hz, well damped. The backrest
// takes over as soon as it leans back.
const SWAY = { rate: 2 * Math.PI * .75, damping: .55, length: .42, rest: 3.5 };
const at = (b, p = new Vector3()) => b.getWorldPosition(p);

// `motion(t)` gives the acceleration along and across the seat in m/s². Read
// it from a push plan, or pass your own, for a car or a tram. A seat that tips
// back presses the trunk into it just as speeding up does; people make up for
// about half of a tilt.
export function rideMotion(plan) {
  const e = .06;
  return t => {
    const [a, b] = [t - e, t + e].map(at => samplePushedThing(plan, at)), speed = (a.speed + b.speed) / 2;
    return { along: (b.speed - a.speed) / (2 * e) + 4.9 * Math.sin((a.pitch + b.pitch) / 2), across: speed * (b.yaw - a.yaw) / (2 * e) };
  };
}

export function planRide({ motion, duration, route, tilt = () => 0, brace = [] }) {
  if (!(duration > 0 && duration < 3600)) throw RangeError('Expected a duration in seconds');
  const hz = 60, n = Math.ceil(duration * hz) + 1, sub = 2, dt = 1 / (hz * sub);
  const lean = [], side = [], { rate: w, damping: z, length: l, rest } = SWAY;
  let a = 0, va = 0, b = 0, vb = 0;
  for (let i = 0; i < n; i++) {
    lean.push(a); side.push(b);
    for (let k = 0; k < sub; k++) {
      const m = motion(i / hz + k * dt), stiff = a < -rest * degree * .3 ? 7 : 1;
      va += dt * (-w * w * stiff * a - 2 * z * w * Math.sqrt(stiff) * va - m.along / l);
      // Positive curvature turns right and throws the trunk to the left.
      vb += dt * (-w * w * 1.4 * b - 2 * z * w * vb - m.across / l);
      a += va * dt; b += vb * dt;
    }
  }
  return { duration, lean: table(lean, 1 / hz), side: table(side, 1 / hz), route, tilt, brace };
}

// Fit a figure to the seat once. The result turns any later pose entry into a
// seated one in the frame of the thing.
export function fitRider(human, thing, { back = 8, hands = 'lap' } = {}) {
  const { seat } = thing;
  if (!seat) throw RangeError('This thing has no seat');
  const [, seatY, seatZ] = seat.position, turned = seat.facing ?? 0;
  const pose = { seat: true, surfaceY: seatY, root: { x: 0, y: 0, z: 0 }, joints: {
    spine: { lean: -back }, pelvis: { lean: -back - 4 },
    ...Object.fromEntries(sides.flatMap(([s]) => [['hip_' + s, { raise: 84, abduct: 3 }], ['knee_' + s, { flex: 78 }], ['ankle_' + s, { flex: 0 }],
      ['shoulder_' + s, { raise: 22, abduct: 7 }], ['elbow_' + s, { flex: 60 }]])) } };
  human.setPose(pose);
  const { bones } = human, scale = at(bones.neck_01).distanceTo(at(bones.pelvis)) / .5;
  // The back of the pelvis and its clothes against the backrest.
  const slope = Math.tan(5 * degree), depth = .118 * scale;
  const hip = at(bones.thigh_l).lerp(at(bones.thigh_r), .5);
  pose.root.z = seat.back[2] + slope * (seat.back[1] - hip.y) + depth - hip.z;
  const rest = seat.feet;
  for (let pass = 0; pass < 3; pass++) {
    human.setPose(pose);
    const rig = rigFor(human.skeleton);
    for (const [s, name] of sides) {
      const h = at(bones['thigh_' + s]), leg = rig[name], sole = leg.height;
      const y = (rest ? rest[1] : 0) + sole - h.y, z = (rest ? rest[2] - .055 * scale : h.z + leg.a * .98) - h.z;
      const d = Math.min(Math.hypot(y, z), .995 * (leg.a + leg.b));
      const raise = Math.atan2(z, -y) + Math.acos(clamp((leg.a ** 2 + d * d - leg.b ** 2) / (2 * leg.a * d), -1, 1));
      const flex = Math.acos(clamp((d * d - leg.a ** 2 - leg.b ** 2) / (2 * leg.a * leg.b), -1, 1));
      pose.joints['hip_' + s] = { raise: raise / degree, abduct: 0 };
      pose.joints['knee_' + s] = { flex: flex / degree };
      pose.joints['ankle_' + s] = { flex: (raise - flex) / degree };
    }
  }
  human.setPose(pose);
  // Hands rest on the thighs, as targets in the frame of the seat.
  const targets = {};
  if (hands === 'lap') for (const [s, name, k] of sides) {
    const h = at(bones['thigh_' + s]), knee = at(bones['calf_' + s]), along = knee.clone().sub(h).normalize();
    const up = new Vector3(0, 1, 0).projectOnPlane(along).normalize();
    targets[name] = { position: h.lerp(knee, .46).addScaledVector(up, .098 * scale).add(new Vector3(k * .012, 0, 0)),
      palmNormal: up.clone().negate().add(new Vector3(-.18 * k, 0, 0)), fingerDir: along.clone().add(new Vector3(-.22 * k, 0, 0)), grasp: 'relaxed' };
  }
  return { pose, targets, turned, scale };
}

const add = (a = {}, b) => { const out = { ...a }; for (const k in b) out[k] = (out[k] ?? 0) + b[k]; return out; };

// The seated pose entry at time t, before the thing carries it along. Pass it
// through an idle life if you like, then to `carryRider`.
export function ridePose(fit, ride, t) {
  const { pose } = fit, lean = ride.lean(t) / degree, side = ride.side(t) / degree;
  // People tense and lean in a little before a jolt they see coming.
  let ready = 0;
  for (const cue of ride.brace) ready = Math.max(ready, smooth((t - cue + 1) / .6) * (1 - smooth((t - cue - .5) / .9)));
  let yaw = 0;
  if (ride.route) yaw = clamp((ride.route(t + 1.3) - ride.route(t + .1)) / degree, -40, 40);
  const j = pose.joints;
  return { ...pose, joints: { ...j,
    spine: add(j.spine, { lean: lean + 5 * ready, side: -side, twist: -.12 * yaw }),
    pelvis: add(j.pelvis, { lean: .25 * lean + 1.5 * ready, side: -.2 * side }),
    // The head stays level: it gives back most of the sway.
    head: add(j.head, { pitch: -(j.spine.lean + .75 * lean + 4 * ready) * .9 + .6 * ride.tilt(t) / degree, tilt: .7 * side, yaw: -.7 * yaw }) } };
}

// Pose the figure on the seat and move it with the thing.
export function carryRider(human, fit, entry, object) {
  human.setPose(entry);
  const { left, right } = fit.targets;
  if (left) solveTwoHandTargets(human.skeleton, left, right, { spine: false });
  const { root } = human, turn = object.quaternion.clone().multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), fit.turned));
  root.position.applyQuaternion(turn).add(object.position);
  root.quaternion.premultiply(turn);
  root.updateMatrixWorld(true);
}

// All of it for a figure in a pushed chair.
export function rideAlong(plan, options = {}) {
  const look = t => samplePushedThing(plan, t);
  return planRide({ motion: rideMotion(plan), duration: plan.duration + 1.5, route: t => look(t).yaw, tilt: t => look(t).pitch, brace: plan.brace, ...options });
}

