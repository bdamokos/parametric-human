// A case on four casters beside somebody who queues. It stands upright with a
// hand on its handle and rolls on with every short advance.
import { Quaternion, Vector3 } from 'three';
import { restShoulders } from './push.mjs';
import { measureArms } from './push-plan.mjs';
import { solveHandChain } from './hand-ik.mjs';
import { rigFor } from './locomotion-rig.mjs';
import { withThings } from './outline.mjs';
import { placeAt } from './track.mjs';

const { atan2, ceil, cos, floor, hypot, max, min, sin } = Math;
const wrap = a => atan2(sin(a), cos(a)), up = new Vector3(0, 1, 0);
// Air between the leg and the case, and how far ahead of the hips its middle is.
const BESIDE = .02, AHEAD = .19;
// The arm evens out how the hips sway and sets the case off a moment before
// them: seconds from now, and their share.
const EVEN = [[-.24, .08], [-.12, .2], [0, .3], [.12, .24], [.24, .13], [.34, .05]];

/** What a person takes on by rolling the case `record` along beside one `hand`. */
export function besideHand(outline, record, hand = 'right') {
  const { size: [w, h, d], pull } = record, k = hand === 'left' ? 1 : -1, { leg, foot } = outline;
  const across = k * (leg.x + max(.8 * leg.r, foot.r + .02) + BESIDE + w / 2), body = [[-w / 2, 0, -d / 2], [w / 2, h + .06, d / 2]], rods = [[-pull.half - .02, h, pull.z - .03], [pull.half + .02, pull.length + .03, pull.z + .03]];
  return { hand, rolls: { record, at: [across, AHEAD] }, place: caseAt, outline: withThings(outline, { boxes: [body, rods], loose: AHEAD, wide: Math.abs(across) + w / 2 }) };
}

/** Where the case of a track stands at a second: { x, z, yaw }. */
export function caseAt(track, t) {
  const { rolls: { at: [a, b] } } = track.person, now = placeAt(track, t), sum = { x: 0, z: 0, yaw: 0 };
  for (const [off, share] of EVEN) {
    const { x, z, yaw } = placeAt(track, t + off);
    sum.x += share * x;
    sum.z += share * z;
    sum.yaw += share * wrap(yaw - now.yaw);
  }
  const yaw = now.yaw + sum.yaw, { aside = 0, ahead = 0, turn = 0 } = track.shove?.(t) ?? {}, c = cos(yaw), s = sin(yaw), x = a + aside, z = b + ahead;
  return { x: sum.x + x * c - z * s, z: sum.z + x * s + z * c, yaw: yaw + turn };
}

// How far each caster has rolled and turned, from the first second on, so that
// any moment can be asked for in any order.
const HZ = 30, SIDES = [['left', 1], ['right', -1]], ENDS = [['caster', 1], ['rear', -1]];
export function rollCasters(track) {
  const { wheels: { casters: { x, z, r, trail } } } = track.person.rolls.record, from = max(0, track.from), last = track.walks.at(-1);
  const until = max(from, min(track.until, max(last.start === -Infinity ? 0 : last.start + last.plan.duration + (last.late?.(Infinity) ?? 0), track.calm ?? 0) + 1)), n = ceil((until - from) * HZ) + 1;
  const list = [{ ...caseAt(track, from), wheels: ENDS.map(() => SIDES.map(() => [0, 0])) }];
  for (let i = 1; i <= n; i++) {
    const a = list[i - 1], b = caseAt(track, from + i / HZ), turn = wrap(b.yaw - a.yaw), c = cos(a.yaw + turn / 2), s = sin(a.yaw + turn / 2), dx = (b.x - a.x) * c + (b.z - a.z) * s, dz = (b.z - a.z) * c - (b.x - a.x) * s;
    // The wheel swings behind its pin until it rolls the way the pin goes.
    list.push({ ...b, wheels: ENDS.map(([, end], e) => SIDES.map(([, side], k) => {
      let [way, angle] = a.wheels[e][k];
      const u = dx - turn * end * z, v = dz + turn * side * x, parts = ceil(hypot(u, v) / .004);
      for (let m = 0; m < parts; m++) {
        way += (v * cos(angle) - u * sin(angle)) / parts;
        angle -= ((v * sin(angle) + u * cos(angle)) / trail + turn) / parts;
      }
      return [way, angle];
    })) });
  }
  return t => {
    const at = max(0, min(n - .001, (t - from) * HZ)), i = floor(at), u = at - i, wheels = {};
    ENDS.forEach(([name], e) => SIDES.forEach(([side], k) => {
      const [p, q] = [list[i], list[i + 1]].map(({ wheels }) => wheels[e][k]);
      wheels[`${name}_${side}`] = { spin: (p[0] + (q[0] - p[0]) * u) / r, steer: p[1] + (q[1] - p[1]) * u };
    }));
    return wheels;
  };
}

/** The case for `moveAid`. */
export function caseThing(track, t, casters) {
  const { x, z, yaw } = caseAt(track, t);
  return { position: new Vector3(x, 0, z), quaternion: new Quaternion().setFromAxisAngle(up, -yaw), yaw, wheels: casters(t) };
}

/** Lay the hand on the handle from above, at rest and on the way. */
export function holdHandle(human, { hand, rolls: { record: { pull } } }, thing, bodyYaw) {
  const { skeleton } = human, { palm } = measureArms(skeleton, rigFor(skeleton)), k = hand === 'left' ? 1 : -1, turned = v => v.applyAxisAngle(up, -bodyYaw);
  restShoulders(skeleton);
  const grip = new Vector3(0, pull.length, pull.z).applyQuaternion(thing.quaternion).add(thing.position), shoulder = human.bones['upperarm_' + hand[0]].getWorldPosition(new Vector3());
  // The forearm comes from the elbow behind the ribs, and the fingers go on the
  // way it points: outwards, ahead and down, over the bar.
  const fingerDir = new Vector3(.25 * k, -.72, .65).normalize(), palmNormal = new Vector3(0, -.86, -.5);
  palmNormal.addScaledVector(fingerDir, -palmNormal.dot(fingerDir)).normalize();
  turned(fingerDir);
  turned(palmNormal);
  const position = grip.addScaledVector(fingerDir, -.86 * palm).addScaledVector(palmNormal, -(pull.radius + .017));
  return solveHandChain(skeleton, hand, { position, palmNormal, fingerDir, grasp: { type: 'cylinder', radius: pull.radius }, elbowPole: shoulder.add(turned(new Vector3(.15 * k, -.4, -.4))), elbowFixed: true }, { spine: false });
}
