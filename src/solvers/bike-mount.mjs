// Getting on a bicycle and off it again: from both feet beside it to one foot on a
// pedal, where a ride begins and ends. The leg goes over the rear wheel, or through a
// low frame. A function of time, joined to the ride. Metres and seconds, radians but
// degrees in the tables. Method: docs/activities.md.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { steered } from '../shared/bicycle.mjs';
import { expectNumbers, expectOptions } from '../shared/options.mjs';
import { checkTime, pair } from './activity-pose.mjs';
import { barTurn, bicycleAt, legAt, poseOnBike } from './bike-pose.mjs';
import { FIST, groundAt, groundFoot, rideMoment } from './bike-ride.mjs';
import { clamp, degree, other, sign } from './footstep-plan.mjs';
import { rotation, sides, X, Y, Z } from './locomotion-rig.mjs';
import { mix, track } from './motion-track.mjs';
import { above } from './push-plan.mjs';
import { table } from './rolling.mjs';

const v = (x, y, z) => new Vector3(x, y, z);
const ease = u => { const x = clamp(u); return x * x * x * (10 + x * (6 * x - 15)); };
const ramp = (t, a, b) => ease((t - a) / (b - a));
const turned = ([yaw, list, lean]) => rotation(Y, -yaw * degree).multiply(rotation(Z, -list * degree)).multiply(rotation(X, lean * degree));
const flip = q => new Quaternion(q.x, -q.y, -q.z, q.w);

// Beside the bicycle, with both hands on its grips: how far the middle between the feet
// is from the crank axle, in leg lengths, aside and ahead, and how the bicycle and the
// trunk lean. A walk beside it starts and ends like this.
export const BESIDE = { aside: .445, ahead: .15, lean: 5, chest: [-7, 4, 9], head: [6, 0, 8], stance: .125 };

// Everything in leg lengths and degrees for somebody who stands on the left of the bicycle,
// [aside, up, ahead], with aside towards them and turns [to the right, to the left side, forward].
// The foot that stays on the ground steps in to where it stands at a stop. The other one
// steps back, swings over the rear wheel and finds its pedal.
const OVER = {
  time: 3.6, step: [.1, .55, .42, -.26, -8], stand: [.6, 1.1], lift: 1.35, land: 2.95,
  lean: [[0, 5], [.6, 7], [1.45, 14], [2, 19], [2.5, 18], [3, 11], [3.6, 0]],
  steer: [[0, 0], [1.3, 3], [2.3, 4], [3.6, 0]],
  hips: [[0, [0, 0]], [.6, [.45, .04]], [1.35, [.425, -.03]], [1.95, [.41, -.02]], [2.5, [.26, .06]], [3, [.17, .1]], [3.6, [0, 0]]],
  pelvis: [[0, [0, 0, 0]], [.7, [4, 0, 8]], [1.45, [14, 8, 34]], [2, [12, 24, 40]], [2.5, [-4, 16, 34]], [3.6, [0, 0, 0]]],
  chest: [[0, [0, 0, 0]], [.7, [0, 4, 16]], [1.5, [2, 2, 37]], [2.1, [2, 6, 40]], [2.7, [-3, 0, 29]], [3.6, [0, 0, 0]]],
  head: [[0, [0, 0, 0]], [.7, [8, 0, 24]], [1.6, [14, 0, 26]], [2.4, [10, 0, 20]], [3.6, [0, 0, 0]]],
  // The ankle in the plane of the leaning bicycle, up from the road, and where the knee points.
  swing: [[1.35, [.42, .11, -.26]], [1.6, [.40, .54, -.66]], [1.87, [.27, 1.0, -.93]], [2.12, [-.11, 1.1, -.82]], [2.4, [-.36, .86, -.46]], [2.95, [0, 0, 0]]],
  knee: [[1.35, [0, 0, 1]], [1.8, [-.3, -.7, .6]], [2.1, [-.8, -.3, .5]], [2.45, [-.8, .2, .8]], [2.95, [-.3, 0, 1]]],
  // How far the fists are turned forward on their grips, near and far, in radians.
  near: [[0, .15], [1.1, -.05], [1.9, .15], [3, .15], [3.6, 0]], far: [[0, .45], [1.2, .15], [2.1, -.4], [2.7, -.35], [3.6, 0]],
};

// `ride` is a plan of `planBikeRide` with a stop at its start to get on, or without an
// end to get off. The foot on the ground there tells the side.
export function planBikeMount(options) {
  expectOptions(options, ['ride', 'off', 'pace'], 'option for getting on a bicycle');
  const { ride, off = false, pace = 1 } = options, rest = off ? ride?.rest.at(-1) : ride?.rest[0];
  expectNumbers({ pace }, 'getting on');
  if (!(pace >= .5 && pace <= 1.6)) throw RangeError('Expected a pace from 0.5 to 1.6');
  if (!rest || (off ? rest.go < Infinity || ride.duration < rest.at + .85 : rest.at >= 0)) throw RangeError(off ? 'Getting off follows a ride whose last stop has no `seconds` and lasts for 0.85 s' : 'Getting on needs a ride that begins with a stop at 0 s');
  const { rig, L } = ride, last = rideMoment(ride, off ? ride.duration : 0), keys = OVER, yaw = ride.read.turn(off ? ride.duration : 0), { side, k } = rest, way = other(side);
  const { position, quaternion } = groundAt(ride, off ? ride.duration : 0), into = quaternion.clone().invert();
  const local = q => { const own = into.clone().multiply(q); return k > 0 ? own : flip(own); };
  const plan = { ride, rig, rest, keys, last, side, way, k, L, off, position, quaternion, yaw, length: keys.time, duration: keys.time * Math.sqrt(L / .84) / pace };
  const place = p => { const own = p.clone().sub(position).applyQuaternion(into); return [k * own.x / L, own.y / L, own.z / L]; };
  // From beside the bicycle to the moment of the ride.
  const ends = (list, first, final) => track(list.map(([t, value], i) => [t, i ? i === list.length - 1 ? final : value : first]));
  const turns = (list, first, final) => { let before; const at = track(list.map(([t, value], i) => { const q = i === list.length - 1 && final ? final.clone() : turned(i ? value : first); if (before && q.dot(before) < 0) q.set(-q.x, -q.y, -q.z, -q.w); before = q; return [t, q.toArray()]; })); return t => new Quaternion(...at(t)).normalize(); };
  const [x, y, z] = place(last.center);
  Object.assign(plan, {
    lean: ends(keys.lean, BESIDE.lean, -k * last.lean / degree), steer: ends(keys.steer, 0, -k * last.steer / degree),
    hips: ends(keys.hips, [BESIDE.aside, BESIDE.ahead], [x, z]), end: y,
    pelvis: turns(keys.pelvis, [0, 0, 0], local(last.turn)), chest: turns(keys.chest, BESIDE.chest, local(last.chest)), head: turns(keys.head, BESIDE.head, local(last.head)),
    knee: track(keys.knee), near: ends(keys.near, keys.near[0][1], FIST.stop), far: ends(keys.far, keys.far[0][1], FIST.stop) });
  // The feet on the road, by the balls of the feet.
  const start = (s, aside) => ({ side: s, ball: world(plan, aside, 0, BESIDE.ahead + rig[s].ball.z / L), yaw });
  const [t0, t1, aside, ahead, out] = keys.step;
  plan.feet = { [side]: [start(side, BESIDE.aside + BESIDE.stance), { side, ball: rest.ball, yaw: rest.yaw }], [way]: [start(way, BESIDE.aside - BESIDE.stance), { side: way, ball: world(plan, aside, 0, ahead + rig[way].ball.z / L), yaw: start(way, 0).yaw + k * out * degree }] };
  plan.steps = { [side]: keys.stand, [way]: [t0, t1] };
  // The foot in the air: from the road up, round the wheel, and down to its pedal.
  const cycle = frameAt(plan, keys.time).cycle, end = last.feet[way].ankle.clone().sub(cycle.at(v(0, -ride.axle, 0))).applyQuaternion(cycle.q.clone().invert());
  plan.swing = track(keys.swing.map(([t, p], i) => [t, i === keys.swing.length - 1 ? [k * end.x / L, end.y / L, end.z / L] : p]));
  const { yaw: heading, lay, pitch } = last.feet[way];
  plan.pedal = cycle.q.clone().invert().multiply(rotation(Y, -heading)).multiply(lay).multiply(rotation(X, -pitch));
  plan.low = lowering(plan);
  return plan;
}

const world = ({ position, quaternion, k, L }, aside, up, ahead) => v(k * aside * L, up * L, ahead * L).applyQuaternion(quaternion).add(position);
const facing = ({ quaternion, k }, own) => quaternion.clone().multiply(k > 0 ? own : flip(own));

function frameAt(plan, t) {
  const { ride, rig, k, L, position, quaternion } = plan;
  const roll = -k * plan.lean(t) * degree, steer = -k * plan.steer(t) * degree, cycle = bicycleAt(ride, { position, heading: quaternion, roll, steer });
  const [x, z] = plan.hips(t), turn = facing(plan, plan.pelvis(t)), tall = (rig.left.a + rig.left.b + rig.left.height) / L - .002;
  const center = world(plan, x, mix(tall, plan.end, ramp(t, 2.4, plan.length)), z), middle = rig.left.offset.clone().lerp(rig.right.offset, .5);
  // A tipped pelvis takes the hip above the foot on the road down.
  center.y += Math.abs(middle.x - rig.left.offset.x) * Math.abs(X.clone().applyQuaternion(turn).y) * (1 - ramp(t, 2.4, plan.length)) - (plan.low?.(t) ?? 0);
  return { t, roll, steer, cycle, turn, center, hips: side => rig[side].offset.clone().sub(middle).applyQuaternion(turn).add(center) };
}

// A foot on the road or on its way from one print to the next.
function stepping({ ride, feet, steps, L }, t, side, heel = 0) {
  const [from, to] = feet[side], [a, b] = steps[side], s = ramp(t, a, b), u = clamp((t - a) / (b - a)), air = Math.sin(Math.PI * u) ** 2;
  const print = { side, ball: from.ball.clone().lerp(to.ball, s).add(v(0, .055 * L * air, 0)), yaw: mix(from.yaw, to.yaw, s) };
  return { ...groundFoot(ride, print, heel + 22 * Math.sin(Math.PI * clamp(1.25 * u)) ** 2 * (u < .8 ? 1 : 0)), planted: !(u > 0 && u < 1) };
}

function footAt(plan, frame, side) {
  const { ride, keys, last, k, way } = plan, { t, cycle, hips } = frame, hip = hips(side), end = last.feet[side];
  if (side !== way) return { hip, ...stepping(plan, t, side, end.pitch / -degree * ramp(t, 2.7, plan.length)), knees: mix(plan.yaw, end.knees, ramp(t, 1, plan.length)) };
  const { lift, land } = keys;
  const foot = { hip, ...stepping(plan, t, side, 30 * ramp(t, lift - .25, lift + .15)), knees: plan.yaw };
  if (t <= lift) return foot;
  // Off the road into the plane of the bicycle.
  const [x, y, z] = plan.swing(Math.min(t, land)), up = cycle.at(v(k * x * plan.L, y * plan.L - ride.axle, z * plan.L));
  foot.ankle.lerp(up, ramp(t, lift, lift + .4));
  const pole = v(...plan.knee(t)).setX(k * plan.knee(t)[0]).applyQuaternion(plan.quaternion), home = ramp(t, land - .55, land);
  Object.assign(foot, { pole, free: ramp(t, lift, lift + .4) * (1 - home), knees: mix(plan.yaw, end.knees, home), planted: false });
  // In the air the sole hangs from the shin with the toes a little down.
  const ground = rotation(Y, -foot.yaw).multiply(rotation(X, -foot.pitch)), leg = plan.rig[side];
  const { knee, out } = legAt(leg, { ...foot, facing: rotation(Y, -foot.knees) }), shin = basis(knee.clone().sub(foot.ankle).normalize(), out);
  const pedal = cycle.q.clone().multiply(plan.pedal);
  foot.sole = ground.slerp(shin.multiply(rotation(X, 28 * degree)), ramp(t, lift, lift + .45)).slerp(pedal, home);
  foot.toeBend *= 1 - ramp(t, lift, lift + .3);
  return foot;
}
function basis(up, front) {
  const z = front.clone().projectOnPlane(up).normalize(), x = up.clone().cross(z);
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, up, z));
}

// How far the hips come down so that both legs reach, looked at ahead of time.
function lowering(plan) {
  const step = 1 / 60, list = [];
  for (let t = 0; t < plan.length + step; t += step) {
    const frame = frameAt(plan, t);
    list.push(Math.max(0, ...sides.map(side => {
      const { ankle, hip } = footAt(plan, frame, side), leg = plan.rig[side];
      return hip.y - ankle.y - Math.sqrt(Math.max(.01, (.992 * (leg.a + leg.b)) ** 2 - (hip.x - ankle.x) ** 2 - (hip.z - ankle.z) ** 2));
    })));
  }
  return table(above(list, 3), step);
}

export function evaluateBikeMount(skeleton, plan, seconds) {
  checkTime(skeleton, plan, seconds);
  const { ride, last, k, side } = plan, time = clamp(seconds, 0, plan.duration), u = time / plan.duration * plan.length, t = plan.off ? plan.length - u : u;
  const frame = frameAt(plan, t), { cycle, steer, roll, turn, center } = frame;
  const feet = pair(s => footAt(plan, frame, s)), fore = ramp(t, 2.4, plan.length), braking = ramp(t, plan.length - .7, plan.length - .05), bar = barTurn(ride, cycle.q, steer);
  let brake = 0;
  const fists = pair(s => {
    const grip = cycle.at(steered(ride.joints, ride.bike.grips[s], steer)), { values, lever } = ride.brakes[s].at(braking, fore), end = last.fists[s];
    brake = lever;
    const pole = (s === side ? v(k * .05, -.35, -.4) : v(-k * .17, .1, -.4)).applyQuaternion(plan.quaternion).lerp(end.pole.clone().sub(end.center), fore).add(grip);
    return { center: grip, turn: bar.clone().multiply(rotation(X, plan[s === side ? 'near' : 'far'](t))), pole, values };
  });
  const { angle, wheelAngle, pedals, pedalPitch } = last;
  return poseOnBike(ride, { time, cycle, steer, angle, wheelAngle, lean: roll, speed: 0, brake, center, turn, chest: facing(plan, plan.chest(t)), head: facing(plan, plan.head(t)), pedals, pedalPitch, feet, fists, down: 1 });
}
