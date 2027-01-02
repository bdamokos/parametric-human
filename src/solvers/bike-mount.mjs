// Getting on a bicycle and off it again: from both feet beside it to one foot on a
// pedal, where a ride begins and ends. The leg goes over the rear wheel, or through a
// low frame. A function of time, joined to the ride. Metres and seconds, radians but
// degrees in the tables. Method: docs/activities.md.
import { Vector3 } from 'three';
import { draw, keyOf } from '../shared/seeded.mjs';
import { steered } from '../shared/bicycle.mjs';
import { expectNumbers, expectOptions } from '../shared/options.mjs';
import { checkTime, pair } from './activity-pose.mjs';
import { BESIDE, barTurn, bicycleAt, elbowPole, leaning, legAt, poseOnBike } from './bike-pose.mjs';
import { evaluateRoll, joinsAt, planRoll, planRollOff, rolledAt } from './bike-roll.mjs';
import { basis, ends, flip, lowering, standing, turns } from './bike-stance.mjs';
import { FIST, groundAt, groundFoot, rideMoment } from './bike-moment.mjs';
import { clamp, degree, other, sign } from './footstep-plan.mjs';
import { rotation, sides, X, Y, Z } from './locomotion-rig.mjs';
import { mix, track } from './motion-track.mjs';

const v = (x, y, z) => new Vector3(x, y, z);
const ease = u => { const x = clamp(u); return x * x * x * (10 + x * (6 * x - 15)); };
const ramp = (t, a, b) => ease((t - a) / (b - a));

// Everything in leg lengths and degrees for somebody who stands on the left of the bicycle,
// [aside, up, ahead], with aside towards them and turns [to the right, to the left side, forward].
// The foot that stays on the ground steps in to where it stands at a stop. The other one
// steps back, swings over the rear wheel and finds its pedal.
const OVER = {
  time: 3.6, point: 28, heel: [1.5, 1.95], step: [.1, .55, .42, -.26, -8], stand: [.6, 1.1], lift: 1.25, land: 2.95,
  lean: [[0, 5], [.7, 5], [1.45, 4], [1.75, 7.8], [2.07, 14], [2.5, 16], [3, 10], [3.6, 0]],
  steer: [[0, 0], [1.3, 3], [2.3, 4], [3.6, 0]],
  hips: [[0, [0, 0]], [.6, [.434, -.067]], [1.35, [.37, -.068]], [1.7, [.405, -.035]], [2.02, [.396, .13]], [2.45, [.28, .13]], [3, [.17, .125]], [3.6, [0, 0]]],
  pelvis: [[0, [0, 0, 0]], [.7, [4, 0, 8]], [1.45, [27, 4, 16]], [1.97, [31, 46, 56]], [2.5, [-4, 20, 36]], [3.6, [0, 0, 0]]],
  chest: [[0, [0, 0, 0]], [.7, [2, 0, 14]], [1.5, [6, -8, 17]], [1.85, [23, -7, 8]], [2.2, [14, 0, 27]], [2.7, [-14, 9, 39]], [3.6, [0, 0, 0]]],
  head: [[0, [0, 0, 0]], [.7, [8, 0, 24]], [1.6, [14, 0, 26]], [2.4, [10, 0, 20]], [3.6, [0, 0, 0]]],
  // The ankle in the plane of the leaning bicycle, up from the road, and where the knee points.
  swing: [[1.25, [.42, .11, -.26]], [1.57, [.44, .58, -.83]], [1.84, [.45, 1.34, -.92]], [2.18, [-.31, 1.22, -.5]], [2.33, [-.41, 1.11, -.42]], [2.5, [-.4, .7, -.32]], [2.95, [0, 0, 0]]],
  knee: [[1.25, [0, 0, 1]], [1.55, [.56, -1.5, -.51]], [1.86, [-.45, -.65, -.13]], [1.96, [-1.41, -.35, .88]], [2.18, [-1.5, .55, .34]], [2.49, [-1.32, .62, 1.5]], [2.95, [-.3, 0, 1]]],
  // How far the fists are turned forward on their grips, near and far, in radians.
  near: [[0, .15], [1.1, .55], [1.9, 1.55], [3, .1], [3.6, 0]], far: [[0, .45], [1.2, .14], [1.95, .12], [2.35, -.58], [2.7, -.6], [3.6, 0]],
  // Where the near elbow points from its grip, in metres.
  elbow: [[0, [0, 0, 0]], [.6, [.44, -.53, -.32]], [1.2, [.49, -.54, -.33]], [1.8, [.48, -.6, -.17]], [2.3, [.29, -.2, -.57]], [3.6, [.05, -.35, -.4]]],
};

// The same through a low frame, for people who cannot lift a leg over the saddle: the
// trunk stays up, and the knee rises between the saddle and the bar.
const THROUGH = {
  ...OVER, point: -12, heel: [2.7, 3.6], lift: 1.4, land: 2.95,
  lean: [[0, 5], [.7, 5], [1.7, 5], [2.3, 10], [2.6, 10], [3.6, 0]],
  hips: [[0, [0, 0]], [.6, [.441, -.034]], [1.2, [.407, -.041]], [1.9, [.363, -.006]], [2.2, [.348, .065]], [2.5, [.27, .085]], [3.1, [.14, .11]], [3.6, [0, 0]]],
  pelvis: [[0, [0, 0, 0]], [.7, [2, 0, 5]], [1.45, [-3, 4, -3]], [2.05, [4, 12, 0]], [2.6, [0, 8, 2]], [3.6, [0, 0, 0]]],
  chest: [[0, [0, 0, 0]], [.7, [-1, 3, 10]], [1.5, [1, 2, 15]], [2.1, [4, 4, 13]], [2.7, [-6, 3, 17]], [3.6, [0, 0, 0]]],
  head: [[0, [0, 0, 0]], [.7, [8, 0, 22]], [1.6, [10, 0, 30]], [2.4, [6, 0, 26]], [3.6, [0, 0, 0]]],
  swing: [[1.4, [.42, .11, -.26]], [1.65, [.43, .40, -.12]], [1.9, [.33, .69, .02]], [2.2, [.03, .75, .055]], [2.42, [-.18, .67, .045]], [2.95, [0, 0, 0]]],
  knee: [[1.4, [0, 0, 1]], [1.9, [.1, .5, 1]], [2.2, [-.15, .6, 1]], [2.95, [-.2, 0, 1]]],
  near: [[0, .15], [1.1, .31], [3, .33], [3.6, 0]], far: [[0, .45], [1.2, .26], [2.1, .18], [2.7, .54], [3.6, 0]],
  elbow: [[0, [0, 0, 0]], [1.4, [.6, -.47, -.41]], [2.6, [.43, -.47, -.32]], [3.6, [.05, -.35, -.4]]],
};

// How somebody of an age gets on when nobody says it. In the study named in the docs 30 %
// of the young riders and 80 % of the old ones pushed off with one foot on its pedal. A ride
// that is too short to roll into begins from a stand.
function usualStart({ off, age, seed = 0, leg, ride }) {
  if (age === undefined) return 'standing';
  expectNumbers({ age }, 'getting on');
  if (off || leg === 'through' || !leg && ride?.bike.stepThrough || !(ride?.rest[0] && ride.duration > joinsAt(ride.rest[0]))) return 'standing';
  return draw(keyOf('bicycle ' + seed), 0) < mix(.3, .8, clamp((age - 40) / 25)) ? 'rolling' : 'standing';
}

// `ride` is a plan of `planBikeRide` with a stop at its start to get on, or without an
// end to get off. The foot on the ground there tells the side.
export function planBikeMount(options) {
  expectOptions(options, ['ride', 'off', 'pace', 'leg', 'start', 'end', 'pushes', 'age', 'seed'], 'option for getting on a bicycle');
  const { ride, off = false, pace = 1, start: begin = usualStart(options), leg = options.ride?.bike.stepThrough ? 'through' : 'over' } = options, rest = off ? ride?.rest.at(-1) : ride?.rest[0];
  expectNumbers({ pace }, 'getting on');
  if (!(pace >= .5 && pace <= 1.6)) throw RangeError('Expected a pace from 0.5 to 1.6');
  if (!['over', 'through'].includes(leg)) throw RangeError('Expected leg over or through');
  if (leg === 'through' && !ride?.bike.stepThrough) throw RangeError('A leg passes through a low frame only: plan the ride with stepThrough: true');
  if (!rest || (off ? rest.go < Infinity || ride.duration < rest.at + .85 : rest.at >= 0)) throw RangeError(off ? 'Getting off follows a ride whose last stop has no `seconds` and lasts for 0.85 s' : 'Getting on needs a ride that begins with a stop at 0 s');
  if (!['standing', 'rolling'].includes(begin)) throw RangeError('Expected start standing or rolling');
  if (options.end !== undefined) {
    if (!['standing', 'rolling'].includes(options.end) || !off) throw RangeError('Expected end standing or rolling, with off: true');
    if (options.end === 'rolling') { if (leg === 'through') throw RangeError('Getting off while rolling takes the leg over the rear wheel'); return planRollOff({ ride, pace }); }
  }
  if (begin === 'rolling') {
    if (off || leg === 'through') throw RangeError('A rolling start is a way on, with the leg over the rear wheel');
    const { age, seed = 0, pushes = age === undefined ? 2 : 2 + (draw(keyOf('bicycle ' + seed), 1) < .5) } = options;
    if (![2, 3].includes(pushes)) throw RangeError('Expected 2 or 3 pushes');
    return planRoll({ ride, pace, pushes });
  }
  if (options.pushes !== undefined && options.age === undefined) throw RangeError('pushes are those of a rolling start: set start: \'rolling\'');
  const { rig, L } = ride, last = rideMoment(ride, off ? ride.duration : 0), keys = leg === 'over' ? OVER : THROUGH, yaw = ride.read.turn(off ? ride.duration : 0), { side, k } = rest, way = other(side);
  const { position, quaternion } = groundAt(ride, off ? ride.duration : 0), into = quaternion.clone().invert();
  const local = q => { const own = into.clone().multiply(q); return k > 0 ? own : flip(own); };
  const plan = { ride, rig, rest, keys, last, side, way, k, L, off, position, quaternion, yaw, joins: off ? ride.duration : 0, start: { position, yaw }, length: keys.time, duration: keys.time * Math.sqrt(L / .84) / pace };
  const place = p => { const own = p.clone().sub(position).applyQuaternion(into); return [k * own.x / L, own.y / L, own.z / L]; };
  // From beside the bicycle to the moment of the ride.
  const [x, y, z] = place(last.center), stand = standing(rig);
  plan.from = stand.center.y / L;
  Object.assign(plan, {
    lean: ends(keys.lean, BESIDE.lean, -k * last.lean / degree), steer: ends(keys.steer, 0, -k * last.steer / degree),
    hips: ends(keys.hips, [BESIDE.aside, BESIDE.ahead + stand.center.z / L], [x, z]), end: y,
    pelvis: turns(keys.pelvis, k > 0 ? stand.turn : flip(stand.turn), local(last.turn)), chest: turns(keys.chest, leaning(BESIDE.chest), local(last.chest)), head: turns(keys.head, leaning(BESIDE.head), local(last.head)),
    knee: track(keys.knee), elbow: ends(keys.elbow, BESIDE.elbow, keys.elbow.at(-1)[1]), near: ends(keys.near, BESIDE.near, FIST.stop), far: ends(keys.far, BESIDE.far, FIST.stop) });
  // The feet on the road, by the balls of the feet.
  const start = s => {
    const { ankle, yaw: out } = stand.feet[s], { ball } = rig[s], turn = rotation(Y, -yaw - out);
    return { side: s, ball: ankle.clone().add(v(k * BESIDE.aside * L, 0, BESIDE.ahead * L)).applyQuaternion(quaternion).add(position).add(ball.clone().applyQuaternion(turn)).sub(v(0, ball.y - ride.soles[s].y, 0)), yaw: yaw + out };
  };
  const [t0, t1, aside, ahead, out] = keys.step;
  plan.feet = { [side]: [start(side), { side, ball: rest.ball, yaw: rest.yaw }], [way]: [start(way), { side: way, ball: world(plan, aside, 0, ahead + rig[way].ball.z / L), yaw: yaw + k * out * degree }] };
  plan.steps = { [side]: keys.stand, [way]: [t0, t1] };
  // The foot in the air: from the road up, round the wheel, and down to its pedal.
  const cycle = frameAt(plan, keys.time).cycle, end = last.feet[way].ankle.clone().sub(cycle.at(v(0, -ride.axle, 0))).applyQuaternion(cycle.q.clone().invert());
  plan.swing = track(keys.swing.map(([t, p], i) => [t, i === keys.swing.length - 1 ? [k * end.x / L, end.y / L, end.z / L] : p]));
  const { yaw: heading, lay, pitch } = last.feet[way];
  plan.pedal = cycle.q.clone().invert().multiply(rotation(Y, -heading)).multiply(lay).multiply(rotation(X, -pitch));
  plan.low = lowering(plan.rig, plan.length, t => { const frame = frameAt(plan, t); return side => footAt(plan, frame, side); });
  return plan;
}

const world = ({ position, quaternion, k, L }, aside, up, ahead) => v(k * aside * L, up * L, ahead * L).applyQuaternion(quaternion).add(position);
const facing = ({ quaternion, k }, own) => quaternion.clone().multiply(k > 0 ? own : flip(own));

// How far the heel on the road is up, in degrees. It stays up for the ride.
const heelUp = ({ last, side, keys }, t) => last.feet[side].pitch / -degree * ramp(t, ...keys.heel);
function frameAt(plan, t) {
  const { ride, rig, k, L, position, quaternion } = plan;
  const roll = -k * plan.lean(t) * degree, steer = -k * plan.steer(t) * degree, cycle = bicycleAt(ride, { position, heading: quaternion, roll, steer });
  const [x, z] = plan.hips(t), turn = facing(plan, plan.pelvis(t)), tall = (rig.left.a + rig.left.b + rig.left.height) / L - .002;
  const center = world(plan, x, mix(mix(plan.from, tall, ramp(t, 0, .9)), plan.end, ramp(t, 2.4, plan.length)), z), middle = rig.left.offset.clone().lerp(rig.right.offset, .5);
  // A tipped pelvis takes the hip above the foot on the road down, and a heel that comes up lifts it.
  const ankle = heel => groundFoot(ride, { side: plan.side, ball: v(0, 0, 0), yaw: 0 }, heel).ankle.y;
  center.y += (Math.abs(middle.x - rig.left.offset.x) * Math.abs(X.clone().applyQuaternion(turn).y) + ankle(heelUp(plan, t)) - ankle(0)) * (1 - ramp(t, 2.4, plan.length)) - (plan.low?.(t) ?? 0) * ramp(t, 0, .25);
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
  if (side !== way) return { hip, ...stepping(plan, t, side, heelUp(plan, t)), knees: mix(plan.yaw, end.knees, ramp(t, 1, plan.length)) };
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
  foot.yaw = mix(foot.yaw, end.yaw, home);
  foot.sole = ground.slerp(shin.multiply(rotation(X, keys.point * degree)), ramp(t, lift, lift + .45)).slerp(pedal, home);
  foot.toeBend *= 1 - ramp(t, lift, lift + .3);
  return foot;
}
const timeOn = ({ duration, length, off }, seconds) => { const u = clamp(seconds, 0, duration) / duration * length; return off ? length - u : u; };
// Where the bicycle is, without a pose.
export const mountedAt = (plan, seconds) => plan.rolls ? rolledAt(plan, seconds) : frameAt(plan, timeOn(plan, seconds)).cycle;

export function evaluateBikeMount(skeleton, plan, seconds) {
  checkTime(skeleton, plan, seconds);
  if (plan.rolls) return evaluateRoll(plan, seconds);
  const { ride, last, k, side } = plan, time = clamp(seconds, 0, plan.duration), t = timeOn(plan, seconds);
  const frame = frameAt(plan, t), { cycle, steer, roll, turn, center } = frame;
  const feet = pair(s => footAt(plan, frame, s)), fore = ramp(t, 2.4, plan.length), braking = ramp(t, plan.length - .7, plan.length - .05), bar = barTurn(ride, cycle.q, steer);
  let brake = 0;
  const fists = pair(s => {
    const grip = cycle.at(steered(ride.joints, ride.bike.grips[s], steer)), { values, lever } = ride.brakes[s].at(braking, fore), end = last.fists[s];
    brake = lever;
    const pole = elbowPole(s === side, k, plan.elbow(t)).applyQuaternion(plan.quaternion).lerp(end.pole.clone().sub(end.center), fore).add(grip);
    return { center: grip, turn: bar.clone().multiply(rotation(X, plan[s === side ? 'near' : 'far'](t))), pole, values };
  });
  const { angle, wheelAngle, pedals, pedalPitch } = last;
  return poseOnBike(ride, { time, cycle, steer, angle, wheelAngle, lean: roll, speed: 0, brake, center, turn, chest: facing(plan, plan.chest(t)), head: facing(plan, plan.head(t)), pedals, pedalPitch, feet, fists, down: 1 });
}
