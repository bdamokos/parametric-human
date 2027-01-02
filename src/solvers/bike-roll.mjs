// Getting on a bicycle that rolls: the outside foot stands on its pedal, the other one
// pushes off from the road, and the leg goes over the rear wheel on the way. From both
// feet beside the bicycle to a rider in the saddle, some seconds into a ride.
// Metres and seconds, radians but degrees in the tables. Method: docs/activities.md.
import { Quaternion, Vector3 } from 'three';
import { steered } from '../shared/bicycle.mjs';
import { pair } from './activity-pose.mjs';
import { FIST, groundAt, groundFoot, KNEES, pedalFoot, pedalOf, phaseOf, rideMoment } from './bike-moment.mjs';
import { BESIDE, barTurn, bicycleAt, elbowPole, leaning, legAt, poseOnBike } from './bike-pose.mjs';
import { basis, ends, flip, lowering, standing, turns } from './bike-stance.mjs';
import { clamp, degree, other } from './footstep-plan.mjs';
import { face, rotation, sides, X, Y } from './locomotion-rig.mjs';
import { mix, track } from './motion-track.mjs';
import { table } from './rolling.mjs';

const HZ = 120, TAU = 2 * Math.PI, v = (x, y, z) => new Vector3(x, y, z);
const ease = u => { const x = clamp(u); return x * x * x * (10 + x * (6 * x - 15)); };
const ramp = (t, a, b) => ease((t - a) / (b - a));

// Leg lengths and degrees for somebody on the left of the bicycle, [aside, up, ahead],
// with aside towards them and turns [to the right, to the left side, forward].
const ROLL = {
  // The foot that pushes steps back, and the other one goes onto its pedal, low down.
  step: [.1, .55], board: [.55, 1.15], low: 183, round: .12, aside: .34,
  // Each push: how long the foot stays on the road at most, how far the bicycle
  // goes by, how long the foot is in the air, and where it lands.
  first: 1.2, push: [.9, .42], reach: [.32, .4], air: .42, lands: [-.1, -.06],
  // From the last push: over the rear wheel, onto the pedal and into the saddle.
  over: 1.6, point: 24,
  // The body, the near fist and its elbow before the last push, as below.
  rise: [.3, 1.1], hips: [[.55, [.339, -.004]], [1.2, [.165, .03]]], pelvis: [[.55, [2, -11, 3]], [1.2, [6, 12, -11]]], chest: [[.55, [29, -3, 15]], [1.2, [12, -23, 1]]],
  near: [[.55, -.52], [1.2, -.27]], elbow: [[.55, [.79, -.44, -.53]], [1.2, [.76, -.51, -.08]]],
};
// These keys are seconds from the last push. Those before it are in `track` below.
const OVER = {
  lean: [[0, -8], [.6, -8], [.85, -5], [1.25, -2]],
  hips: [[0, [.26, -.17]], [.2, [.175, -.018]], [.43, [.079, -.016]], [.79, [.029, .099]], [1.25, [.102, .054]]],
  pelvis: [[0, [2, 0, 18]], [.55, [-11, 21, 15]], [.82, [-9, 58, -8]], [1.2, [-2, 14, 34]]],
  chest: [[0, [32, -32, 5]], [.55, [50, -5, 30]], [.85, [40, -12, 3]], [1.25, [0, -11, 4]]],
  head: [[0, [0, 0, 8]], [.6, [0, 0, 12]], [1.25, [0, 0, 8]]],
  swing: [[0, [.33, .44, -.42]], [.22, [.72, .78, -.71]], [.64, [.52, 1.31, -.77]], [.98, [-.34, 1.26, -.52]], [1.06, [-.4, 1.18, -.4]], [1.25, [-.33, .86, -.16]], [1.6, [0, 0, 0]]],
  // How far the near fist is turned forward on its grip, in radians, and where its elbow
  // points from there, in metres.
  near: [[0, -.32], [.35, .21], [.75, 1.14], [1.2, 1.75]],
  elbow: [[0, [.32, .04, -.29]], [.35, [.8, .01, -.7]], [.75, [.77, -.32, -.4]], [1.2, [.8, -.56, .3]]],
  knee: [[0, [0, 0, 1]], [.2, [1.47, -.75, .72]], [.95, [-1.5, -.9, -.59]], [1.05, [-1.43, -1.23, .43]], [1.6, [-.3, 0, 1]]],
};

// `ride` is a plan of `planBikeRide` with a stop at its start. The rider joins it at the
// second `joins`, when both feet are on the pedals and the bicycle rolls.
export const joinsAt = rest => Math.max(rest.go + 1.5, rest.back) + .05;
export function planRoll({ ride, pace, pushes = 2 }) {
  const { rig, L, bike } = ride, rest = ride.rest[0], { side, k } = rest, way = other(side), joins = joinsAt(rest);
  if (!(ride.duration > joins)) throw RangeError(`A rolling start joins the ride at ${joins.toFixed(1)} s: plan a longer one`);
  const last = rideMoment(ride, joins), { position: end, quaternion } = groundAt(ride, joins), yaw = ride.read.turn(joins), into = quaternion.clone().invert();
  const local = q => { const own = into.clone().multiply(q); return k > 0 ? own : flip(own); }, clock = pace / Math.sqrt(L / .84);
  const plan = { ride, rig, rest, side, way, k, L, last, joins, quaternion, yaw, end, rolls: true, into, local, board: ROLL.board };
  // The outside pedal waits at the bottom. The cranks turn as soon as the other foot is on its pedal.
  const low = ROLL.low * degree - phaseOf(side, 0); let turn = (last.angle - low) % TAU; while (turn < 1) turn += TAU;
  // The faster the bicycle goes by, the shorter the foot can stay where it is.
  const goal = last.speed / clock, drag = .05, rolling = .8 * goal, stance = []; let t = ROLL.first;
  for (let i = 0; i < pushes; i++) {
    const n = Math.min(i, 1), stay = Math.min(ROLL.push[n], ROLL.reach[n] * L * pushes / ((i + .5) * (rolling + 3 * drag)));
    stance.push([t, t + stay]); t += stay + ROLL.air;
  }
  const pushed = stance.at(-1)[1], land = pushed + ROLL.over, gear = ride.read.speed(joins) / (ride.read.crank(joins) - ride.read.crank(joins - .01)) * .01;
  // Every push adds its share of the speed, the wheels lose a little between them, and
  // the first stroke of the pedals brings the rest.
  const share = (rolling + drag * (land - stance[0][1])) / pushes, engage = land - .12;
  const speedAt = (s, length) => stance.reduce((sum, [a, b]) => sum + share * ramp(s, a, b), 0) - drag * Math.max(0, Math.min(s, land) - stance[0][1]) + (goal - rolling) * ramp(s, land - .1, length);
  const crankTo = length => { let sum = 0; for (let s = engage; s < length; s += 1 / HZ) sum += speedAt(s, length) * ramp(s, engage, engage + .4) / gear / HZ; return sum; };
  let a = engage + .3, b = engage + 6;
  for (let i = 0; i < 40; i++) { const mid = (a + b) / 2; if (crankTo(mid) < turn) a = mid; else b = mid; }
  const length = b, n = Math.ceil(length * HZ) + 1, d = length / (n - 1), rolled = [0], cranks = [0];
  for (let i = 1; i < n; i++) { const s = (i - .5) * d, speed = speedAt(s, length); rolled.push(rolled[i - 1] + speed * d); cranks.push(cranks[i - 1] + speed * ramp(s, engage, engage + .4) / gear * d); }
  const total = rolled.at(-1), wind = turn / cranks.at(-1);
  const forward = v(0, 0, 1).applyQuaternion(quaternion);
  Object.assign(plan, { length, duration: length / clock, clock, pushed, land, stance, engage, speedAt: s => clock * speedAt(s, length), rolled: table(rolled, d), cranks: table(cranks.map(c => last.angle - turn + wind * c), d), total });
  plan.place = s => end.clone().addScaledVector(forward, plan.rolled(s) - total);
  return posed(plan);
}

// Getting off while the bicycle rolls is looked at backwards in time, as the way on: `s` is
// the seconds left until both feet are on the road. The brakes take the speed away while the
// leg comes over, one foot steps down ahead of the hips and takes the rest of it.
// Everyday riders put the foot down behind the one on the pedal and close to the wheel, and
// the pedal foot walks on ahead. Racers take it through ahead of the other leg instead.
const OFF = {
  // The speed at which the foot takes the road, when the wheels stand still, and the swing.
  walking: .65, halt: 1.05, over: 1.6, away: .4, calm: .88,
  // That foot: on the road, where its ball lands, and the step up beside the other one.
  stay: [1.35, 1.82], aside: .22, lands: [-.2], heel: .5, tip: 55, step: [.5, 1.35],
  // The pedal foot on its way to the road, and the hips.
  board: [1.38, 1.84], rise: [.65, 1.85], hips: [[.55, [.38, 0]], [1.2, [.35, -.1]], [1.82, [.25, -.15]]],
};
// The last second before the brakes at which the near pedal is on its way down, so that the
// cranks run out with it at the bottom. Both feet are on the pedals by then, and no bend
// and no stretch out of the saddle comes after it.
function leavesAt(ride, rest, low) {
  const { read } = ride, before = ride.rest.at(-2), first = before ? joinsAt(before) : .1, last = rest.brake - .05, rate = t => (read.crank(t) - read.crank(t - .05)) / .05, left = t => ((low - read.crank(t)) % TAU + TAU) % TAU;
  for (let t = last; t > first && !ride.up(t) && !ride.falling(t); t -= 1 / HZ) if (rate(t) > 1 && left(t) > 2.4 && left(t) < 2.7) return { leaves: t, rate: rate(t), far: left(t) };
  throw RangeError(`Getting off while rolling needs a full turn of the cranks at full speed, straight on and in the saddle, before the brakes of the last stop at ${rest.brake.toFixed(1)} s`);
}
export function planRollOff({ ride, pace }) {
  const { rig, L, bike } = ride, rest = ride.rest.at(-1), { side, k } = rest, way = other(side), low = ROLL.low * degree - phaseOf(side, 0);
  const { leaves, rate, far } = leavesAt(ride, rest, low), last = rideMoment(ride, leaves), { position: begin, quaternion } = groundAt(ride, leaves), yaw = ride.read.turn(leaves), into = quaternion.clone().invert();
  const local = q => { const own = into.clone().multiply(q); return k > 0 ? own : flip(own); }, clock = OFF.calm * pace / Math.sqrt(L / .84);
  const plan = { ride, rig, rest, side, way, k, L, last, joins: leaves, leaves, quaternion, yaw, rolls: true, off: true, into, local, board: OFF.board };
  const goal = last.speed / clock, walking = Math.min(OFF.walking, goal), stance = [OFF.stay], pushed = stance[0][1], land = pushed + OFF.over, runs = 2 * far / (rate / clock), length = land + Math.max(.9, runs);
  const speedAt = s => walking * ramp(s, OFF.halt, pushed + .1) + (goal - walking) * ramp(s, pushed + .1, length);
  const n = Math.ceil(length * HZ) + 1, d = length / (n - 1), rolled = [0], cranks = Array.from({ length: n }, (_, i) => last.angle + far * (1 - clamp(1 - (length - i * d) / runs) ** 2));
  for (let i = 1; i < n; i++) rolled.push(rolled[i - 1] + speedAt((i - .5) * d) * d);
  const total = rolled.at(-1), forward = v(0, 0, 1).applyQuaternion(quaternion);
  Object.assign(plan, { length, duration: length / clock, clock, pushed, land, stance, speedAt: s => clock * speedAt(s), rolled: table(rolled, d), cranks: table(cranks, d), total });
  plan.place = s => begin.clone().addScaledVector(forward, total - plan.rolled(s));
  plan.end = begin;
  return posed(plan);
}

// What both ways share: the tables of the body and the feet.
function posed(plan) {
  const { ride, rig, side, way, k, L, last, quaternion, yaw, end, into, local, length, pushed, land, stance, total } = plan, { bike } = ride;
  // Where the bicycle stands without its rider, and how, for a walk that arrives or sets off there.
  plan.start = { position: plan.place(0), yaw, angle: plan.cranks(0), wheelAngle: last.wheelAngle + (plan.off ? total : -total) / bike.wheelRadius, pedals: pair(x => pedalOf(ride, x, plan.cranks(0))), pedalPitch: { left: 0, right: 0 } };
  const own = last.center.clone().sub(end).applyQuaternion(into), stand = standing(rig), keys = plan.off ? OFF : ROLL, late = list => list.map(([s, value]) => [s + pushed, value]), begin = stance[0][0];
  const seat = [k * own.x / L, own.z / L];
  plan.from = stand.center.y; plan.sits = own.y;
  Object.assign(plan, {
    lean: ends([[0, 0], [.55, 4], [begin, -7], ...late(OVER.lean), [length, 0]], BESIDE.lean, -k * last.lean / degree),
    steer: ends([[0, 0], [length, 0]], 0, -k * last.steer / degree),
    hips: ends([[0, 0], ...keys.hips, ...late(plan.off ? OVER.hips.slice(1) : OVER.hips), [length, 0]], [BESIDE.aside, BESIDE.ahead + stand.center.z / L], seat),
    pelvis: turns([[0, 0], ...ROLL.pelvis, ...late(OVER.pelvis), [length, 0]], k > 0 ? stand.turn : flip(stand.turn), local(last.turn)),
    chest: turns([[0, 0], ...ROLL.chest, ...late(OVER.chest), [length, 0]], leaning(BESIDE.chest), local(last.chest)),
    head: turns([[0, 0], [.55, [4, 0, 18]], [begin, [0, 0, 10]], ...late(OVER.head), [length, 0]], leaning(BESIDE.head), local(last.head)),
    near: track([[0, BESIDE.near], ...ROLL.near, ...late(OVER.near), [length, FIST.ride]]), elbow: track([[0, BESIDE.elbow], ...ROLL.elbow, ...late(OVER.elbow), [length, OVER.elbow.at(-1)[1]]]), far: track([[0, BESIDE.far], [begin, .3], [pushed, .2], ...(plan.off ? [[length - .55, FIST.brake]] : []), [length, FIST.ride]]),
    knee: track(late(OVER.knee)) });
  // Prints of the foot that pushes, by its ball, and where both feet begin.
  const start = s => {
    const { ankle, yaw: out } = stand.feet[s], { ball } = rig[s];
    return { side: s, ball: ankle.clone().add(v(k * BESIDE.aside * L, 0, BESIDE.ahead * L)).applyQuaternion(quaternion).add(plan.start.position).add(ball.clone().applyQuaternion(face(yaw + out))).sub(v(0, ball.y - ride.soles[s].y, 0)), yaw: yaw + out };
  };
  plan.outside = start(side);
  plan.prints = [start(way), ...stance.map(([from, to], i) => ({ side: way, ball: v(k * keys.aside * L, 0, keys.lands[Math.min(i, 1)] * L).applyQuaternion(quaternion).add(plan.place(plan.off ? to : from)), yaw: yaw - k * 2 * degree }))];
  plan.moves = [keys.step, ...stance.slice(1).map(([a]) => [a - keys.air, a])];
  const cycle = frameAt(plan, land).cycle, pedal = footOn(plan, frameAt(plan, land), way);
  const at = pedal.ankle.clone().sub(cycle.at(v(0, -ride.axle, 0))).applyQuaternion(cycle.q.clone().invert());
  plan.swing = track(late(OVER.swing).map(([s, p], i, { length: m }) => [s, i === m - 1 ? [k * at.x / L, at.y / L, at.z / L] : p]));
  plan.low = lowering(rig, length, s => { const frame = frameAt(plan, s); return x => footAt(plan, frame, x); }, 9);
  return plan;
}

function frameAt(plan, t) {
  const { ride, rig, k, L, quaternion, last, land, length } = plan, position = plan.place(t), roll = -k * plan.lean(t) * degree, steer = -k * plan.steer(t) * degree, cycle = bicycleAt(ride, { position, heading: quaternion, roll, steer });
  const own = plan.pelvis(t), turn = quaternion.clone().multiply(k > 0 ? own : flip(own)), angle = plan.cranks(t), [x, z] = plan.hips(t), leg = rig[plan.side], middle = rig.left.offset.clone().lerp(rig.right.offset, .5);
  // The hips are as high as the leg on the low pedal carries them. A tipped pelvis lifts its middle.
  const pedal = cycle.at(pedalOf(ride, plan.side, plan.cranks(0))).y + leg.height, tip = Math.abs(middle.x - leg.offset.x) * Math.abs(X.clone().applyQuaternion(turn).y);
  const tall = pedal - position.y + .955 * (leg.a + leg.b) + tip, center = v(k * x * L, mix(mix(plan.from, tall, ramp(t, ...(plan.off ? OFF : ROLL).rise)), plan.sits, ramp(t, land - .55, length - .1)) + .03 * L * ramp(t, land - .6, land + .1) * (1 - ramp(t, land + .3, length)), z * L).applyQuaternion(quaternion).add(position);
  center.y -= (plan.low?.(t) ?? 0) * ramp(t, 0, .25) * (1 - ramp(t, length - .3, length));
  return { t, position, roll, steer, cycle, turn, angle, center, yaw: plan.yaw, last, hips: side => rig[side].offset.clone().sub(middle).applyQuaternion(turn).add(center) };
}

const footOn = (plan, { t, angle, cycle, roll, yaw, hips }, side) => {
  const knees = yaw - (side === 'left' ? 1 : -1) * KNEES[0];
  return Object.assign(pedalFoot(plan.ride, { angle, cycle, roll, yaw, hip: hips(side), knees }, side), { knees, planted: false });
};

// The foot that pushes, on the road or on its way from one print to the next.
function pushing({ ride, prints, moves, stance, yaw, L, k, quaternion, off }, t) {
  const i = moves.findLastIndex(([a]) => t >= a), [a, b] = moves[Math.max(0, i)], from = prints[Math.max(0, i)], to = prints[i + 1] ?? from, s = i < 0 ? 0 : ramp(t, a, b), u = i < 0 ? 0 : clamp((t - a) / (b - a)), first = i <= 0;
  const print = { side: to.side, ball: from.ball.clone().lerp(to.ball, s).add(v(first ? 0 : k * ROLL.round * L, first ? .05 * L : .085 * L, 0).applyQuaternion(quaternion).multiplyScalar(Math.sin(Math.PI * u) ** 2)), yaw: mix(from.yaw, to.yaw, s) };
  // The heel comes up as the body goes ahead of the foot.
  const heel = stance.reduce((sum, [from, to], n) => sum + 45 * (off ? OFF.heel : 1) * ramp(t, from + .3 * (to - from), to + .06) * (1 - (n < stance.length - 1 ? ramp(t, to + .06, to + ROLL.air) : 0)), 0);
  return { ...groundFoot(ride, print, heel + (first ? 20 * Math.sin(Math.PI * u) ** 2 + (off ? OFF.tip : 9) * s * (1 - ramp(t, ...stance[0])) : 0)), knees: yaw, planted: u === 0 || u === 1 };
}

function footAt(plan, frame, side) {
  const { ride, k, L, way, pushed, land, quaternion } = plan, { t, cycle, hips } = frame, hip = hips(side);
  if (side !== way) {
    const [a, b] = plan.board, on = footOn(plan, frame, side), s = ramp(t, a, b);
    if (s === 1) return on;
    // Up, and round the front of the other foot onto the pedal.
    const from = groundFoot(ride, plan.outside, 24 * Math.sin(Math.PI * clamp(1.2 * (t - a) / (b - a) + .1)) ** 2 * (t > a - .06 ? ramp(t, a - .06, a + .1) : 0)), arc = Math.sin(Math.PI * s) ** 2;
    const pitch = mix(from.pitch, on.pitch, s);
    return { hip, ankle: from.ankle.clone().lerp(on.ankle, s).add(v(0, .10 * L * arc, .13 * L * arc).applyQuaternion(quaternion)), yaw: mix(from.yaw, on.yaw, s), pitch, toeBend: from.toeBend * (1 - s), lay: rotation(v(0, 0, 1), s * frame.roll), knees: mix(plan.yaw, on.knees, s), planted: s === 0 };
  }
  if (t >= land) return footOn(plan, frame, side);
  const foot = { hip, ...pushing(plan, t) };
  if (t <= pushed) return foot;
  // A foot that comes down ahead of the hips has further to go.
  const away = plan.off ? OFF.away : .32;
  const [x, y, z] = plan.swing(t), up = cycle.at(v(k * x * L, y * L - ride.axle, z * L)), home = ramp(t, land - .5, land);
  foot.ankle.lerp(up, ramp(t, pushed, pushed + away));
  const on = footOn(plan, { ...frame }, side), [px, py, pz] = plan.knee(t);
  Object.assign(foot, { pole: v(k * px, py, pz).applyQuaternion(quaternion), free: ramp(t, pushed, pushed + .4) * (1 - home), knees: mix(plan.yaw, on.knees, home), planted: false });
  // In the air the sole hangs from the shin with the toes a little down.
  const ground = rotation(Y, -foot.yaw).multiply(rotation(X, -foot.pitch)), { knee, out } = legAt(plan.rig[side], { ...foot, facing: face(foot.knees) }), shin = basis(knee.clone().sub(foot.ankle).normalize(), out);
  const pedal = face(on.yaw).multiply(on.lay).multiply(rotation(X, -on.pitch));
  foot.sole = ground.slerp(shin.multiply(rotation(X, ROLL.point * degree)), ramp(t, pushed, pushed + .45)).slerp(pedal, home);
  foot.toeBend *= 1 - ramp(t, pushed, pushed + .3);
  foot.yaw = mix(foot.yaw, on.yaw, home);
  return foot;
}

// Where the bicycle is, without a pose.
const timeOn = ({ duration, length, clock, off }, seconds) => { const t = clamp(seconds, 0, duration) * clock; return off ? length - t : t; };
export const rolledAt = (plan, seconds) => frameAt(plan, timeOn(plan, seconds)).cycle;

export function evaluateRoll(plan, seconds) {
  const { ride, last, k, side, way, length, pushed, land, quaternion } = plan, time = clamp(seconds, 0, plan.duration), t = timeOn(plan, seconds), frame = frameAt(plan, t), { cycle, steer, roll, turn, center, angle } = frame;
  const feet = pair(s => footAt(plan, frame, s)), apart = ramp(t, .4, 1.4), fore = ramp(t, pushed + .9, length - .1), bar = barTurn(ride, cycle.q, steer), own = q => quaternion.clone().multiply(k > 0 ? q : flip(q));
  // The far hand brakes until the wheels stand still. The near one turns on its grip.
  const braking = plan.off ? ramp(t, OFF.halt - .5, OFF.halt - .1) * (1 - ramp(t, length - .6, length - .05)) : 0, brake = { left: 0, right: 0 };
  const fists = pair(s => {
    const grip = cycle.at(steered(ride.joints, ride.bike.grips[s], steer)), end = last.fists[s], near = s === side;
    const { values, lever } = ride.brakes[s].at(near ? 0 : braking, clamp((FIST.brake - plan.far(t)) / (FIST.brake - FIST.stop))); brake[s] = lever;
    return { center: grip, turn: bar.clone().multiply(rotation(X, plan[near ? 'near' : 'far'](t))), pole: elbowPole(near, k, plan.elbow(t)).applyQuaternion(quaternion).lerp(end.pole.clone().sub(end.center), near ? fore : apart).add(grip), values };
  });
  // A pedal hangs level until a foot is on it.
  const taken = { [side]: ramp(t, plan.board[1] - .2, plan.board[1]), [way]: ramp(t, land - .2, land) };
  const pedalPitch = pair(s => taken[s] ? taken[s] * footOn(plan, frame, s).pitch : 0), pedals = pair(s => pedalOf(ride, s, angle));
  return poseOnBike(ride, { time, cycle, steer, angle, wheelAngle: last.wheelAngle + (plan.off ? plan.total - plan.rolled(t) : plan.rolled(t) - plan.total) / ride.bike.wheelRadius, lean: roll, speed: plan.speedAt(t), brake: plan.off ? brake : 0, center, turn, chest: own(plan.chest(t)), head: own(plan.head(t)), pedals, pedalPitch, feet, fists, down: +feet[way].planted });
}
