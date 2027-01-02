// Pushing a bicycle on foot: beside it with both hands on the grips, straight on,
// round a bend and to a stand. The rear wheel leads the track and cannot slide sideways, the front
// wheel follows the bar, and the feet are those of the walking solver. A function of
// time that joins a ride and the ways on and off. Metres, seconds, radians.
import { Quaternion, Vector3 } from 'three';
import { barAngle, steered } from '../shared/bicycle.mjs';
import { expectNumbers, expectOptions } from '../shared/options.mjs';
import { checkTime, pair } from './activity-pose.mjs';
import { barTurn, bicycleAt, BESIDE, elbowPole, leaning, poseOnBike } from './bike-pose.mjs';
import { groundAt, rideMoment } from './bike-moment.mjs';
import { clamp, degree, smooth } from './footstep-plan.mjs';
import { evaluateLocomotionPose, planFootsteps, sampleHips } from './footstep-pose.mjs';
import { face, rotation, X, Y, Z } from './locomotion-rig.mjs';
import { blur } from './push-plan.mjs';
import { rollingRoute, table } from './rolling.mjs';
import { naturalSpeed } from './walker.mjs';

const HZ = 60, v = (x, y, z) => new Vector3(x, y, z);
// What follows a turn of the bar, in metres and radians for a radian. Where it turns away
// from them people step aside, clear of the back of the wheel, and the chest comes round.
// Where it turns towards them the near grip comes at the belly and the far one goes ahead:
// they step back and aside, both fists roll forward and the far elbow goes up.
// Under way they keep a little further aside and ahead, so that no hip sways into the saddle.
const FOLLOW = { clear: [.045, .015], chest: .8, turn: .05, room: .25, back: .06, aside: .11, far: 1.5, fists: [1.4, .1] };
// The part of an angle above zero, without a corner.
const over = a => (a + Math.hypot(a, .06) - .06) / 2;

// `ride` is a plan of `planBikeRide` that begins or ends on one foot. The walk ends where
// it begins, or with `after` begins where it ends. `route` lists the other points of the
// way, [x, z] of the ground below the crank axle. With the `mount` of a rolling start the
// walk ends where that begins, and with that of a rolling way off and `after` it begins where that ends.
export function planBikeWalk(options) {
  expectOptions(options, ['ride', 'mount', 'route', 'after', 'turnRadius', 'speed', 'seed', 'variability'], 'option for pushing a bicycle');
  const { mount, ride = mount?.ride, route: given, after = false, turnRadius = 2.2, seed = 0, variability = 1 } = options, rest = after ? ride?.rest.at(-1) : ride?.rest[0];
  if (!rest || (after ? rest.go < Infinity : rest.at >= 0)) throw new RangeError(after ? 'Expected a ride whose last stop has no `seconds`' : 'Expected a ride that begins with a stop at 0 s');
  if (!Array.isArray(given) || !given.length) throw new TypeError('Expected route as a list of points [x, z]');
  const { rig, L, bike } = ride, { skeleton } = rig.pelvis, { k } = rest, when = after ? ride.duration : 0, from = mount?.rolls && after === !!mount.off ? mount.start : null, last = from ?? rideMoment(ride, when);
  const { speed = .86 * naturalSpeed(L) } = options, { position } = from ?? groundAt(ride, when), yaw = from?.yaw ?? ride.read.turn(when);
  expectNumbers({ turnRadius, speed, seed, variability }, 'pushing a bicycle');
  if (!(turnRadius >= 2 && turnRadius <= 20) || !(speed >= .4 && speed <= 1.7)) throw new RangeError('Expected a turnRadius from 2 to 20 m and a speed from 0.4 to 1.7 m/s');
  const here = [position.x, position.z], points = after ? [here, ...given.map(flatPoint)] : [...given.map(flatPoint), here], back = -bike.rear.z, way = (a, b) => Math.atan2(a[0] - b[0], b[1] - a[1]);
  const joint = after ? way(points[0], points[1]) : way(points.at(-2), points.at(-1)), off = Math.atan2(Math.sin(joint - yaw), Math.cos(joint - yaw));
  if (!(Math.abs(off) < 3 * degree)) throw new RangeError(`The walk has to ${after ? 'leave' : 'arrive'} the way the bicycle points there, ${(yaw / degree).toFixed(0)}° to the right of +Z`);
  // The neighbour of that place on the very line of the bicycle.
  const i = after ? 1 : points.length - 2, gap = Math.hypot(points[i][0] - here[0], points[i][1] - here[1]) * (after ? 1 : -1);
  points[i] = [here[0] - Math.sin(yaw) * gap, here[1] + Math.cos(yaw) * gap];
  // The route of the rear wheel, a chain stay behind that of the crank axle.
  const ends = [way(points[0], points[1]), way(points.at(-2), points.at(-1))], shift = ([x, z], a) => [x + Math.sin(a) * back, z - Math.cos(a) * back];
  const goal = shift(points.at(-1), ends[1]), rolled = rollingRoute([shift(points[0], ends[0]), ...points.slice(1, -1), goal], { turnRadius }), { length: full } = rolled, short = rolled.at(full);
  // The rounding of its corners leaves some millimetres at the end. Spread them over the way.
  const route = { length: full, at(s) { const p = rolled.at(s), share = clamp(s / full); return { ...p, x: p.x + share * (goal[0] - short.x), z: p.z + share * (goal[1] - short.z) }; } };
  const bends = tabulate(route.length, .02, s => steering(bike, route.at(s).curvature)), bar = table(blur(bends.list, 6), bends.d);
  // The body goes along beside it, and a little round the bar as that turns.
  const beside = s => {
    const p = route.at(s), to = -k * bar(s), going = smooth(s / .6) * smooth((route.length - s) / .3), at = v(k * ((BESIDE.aside + FOLLOW.clear[0] * going) * L + FOLLOW.room * over(-to) + FOLLOW.aside * over(to)), 0, (BESIDE.ahead + FOLLOW.clear[1] * going) * L - FOLLOW.back * over(to) + back).applyQuaternion(face(p.yaw));
    return { x: p.x + at.x, z: p.z + at.z, yaw: p.yaw };
  };
  const { d, list } = tabulate(route.length, .02, beside), walked = [0];
  for (let i = 1; i < list.length; i++) walked.push(walked[i - 1] + Math.hypot(list[i].x - list[i - 1].x, list[i].z - list[i - 1].z));
  const length = walked.at(-1), along = q => {
    let a = 0, b = list.length - 1;
    while (b - a > 1) { const mid = a + b >> 1; if (walked[mid] <= q) a = mid; else b = mid; }
    return (a + clamp((q - walked[a]) / Math.max(1e-9, walked[b] - walked[a]))) * d;
  };
  // Beside a bicycle that turns people walk a little sideways.
  const aslant = q => { const s = along(q), a = beside(Math.max(0, s - .05)), b = beside(Math.min(route.length, s + .05)), turn = beside(s).yaw - way([a.x, a.z], [b.x, b.z]); return Math.atan2(Math.sin(turn), Math.cos(turn)); };
  const count = list.some(p => Math.abs(p.yaw - list[0].yaw) > 1e-6) ? Math.max(2, Math.round(length / .32)) : 1, marks = Array.from({ length: count + 1 }, (_, i) => beside(along(length * i / count)));
  const walk = planFootsteps({ skeleton, startPos: marks[0], startYaw: marks[0].yaw, targetPos: marks.at(-1), targetYaw: marks.at(-1).yaw, waypoints: marks.slice(1, -1), speed, seed, variability: .5 * variability, armSwing: false, ...position.y && { ground: () => position.y },
    load: q => { const sharp = Math.abs(route.at(along(q)).curvature); return { pace: 1 - .35 * smooth(sharp / .5), maxStep: Math.max(.3, .82 * L * (1 - .3 * smooth(sharp / .5))), turn: .55, face: .85 * aslant(q) }; } });
  // The bicycle goes with the hips, more evenly than they do, and never back.
  const frames = Math.ceil(walk.duration * HZ) + 1, hips = [];
  for (let i = 0, s = 0; i < frames; i++) {
    const { position: p } = sampleHips(skeleton, walk, Math.min(i / HZ, walk.duration));
    for (let n = 0; n < 5; n++) { const b = beside(s); s += (p.x - b.x) * -Math.sin(b.yaw) + (p.z - b.z) * Math.cos(b.yaw); }
    hips.push(s);
  }
  let far = 0;
  const even = blur(hips, Math.round(.14 * HZ)).map(s => far = clamp(s, far, route.length));
  even[0] = 0; even[frames - 1] = route.length;
  const place = s => { const p = route.at(s); return { position: v(p.x - Math.sin(p.yaw) * back, position.y, p.z + Math.cos(p.yaw) * back), yaw: p.yaw }; };
  return { ride, rig, k, L, side: rest.side, route, bar, place, walk, after, last, speed, duration: walk.duration, length: route.length, way: table(blur(even, 2), 1 / HZ), start: place(0), end: place(route.length) };
}
const flatPoint = p => {
  const point = Array.isArray(p) ? [p[0], p.at(-1)] : [p?.x, p?.z];
  if (!point.every(Number.isFinite)) throw new TypeError('Expected finite route points [x, z]');
  return point;
};
const steering = ({ front, rear }, curvature) => Math.atan((front.z - rear.z) * curvature);
function tabulate(length, step, f) {
  const n = Math.max(2, Math.ceil(length / step)), d = length / n;
  return { d, list: Array.from({ length: n + 1 }, (_, i) => f(i * d)) };
}

function rolledTo({ ride, k, duration, way, place, bar }, seconds) {
  const s = way(clamp(seconds, 0, duration)), { position, yaw } = place(s), heading = face(yaw), steer = barAngle(ride.joints, bar(s)), roll = -k * BESIDE.lean * degree;
  return { s, position, yaw, heading, steer, roll, cycle: bicycleAt(ride, { position, heading, roll, steer }) };
}
// Where the bicycle is, without a pose.
export const pushedAt = (plan, seconds) => rolledTo(plan, seconds).cycle;

export function evaluateBikeWalk(skeleton, plan, seconds) {
  checkTime(skeleton, plan, seconds);
  const { ride, rig, k, L, last, side } = plan, t = clamp(seconds, 0, plan.duration), body = evaluateLocomotionPose(skeleton, plan.walk, t), { s, position, yaw, heading, steer, roll, cycle } = rolledTo(plan, t);
  const { b, q } = rig.pelvis, turn = b.getWorldQuaternion(new Quaternion()).multiply(q.clone().invert());
  const center = b.getWorldPosition(v()).add(rig.left.offset.clone().lerp(rig.right.offset, .5).applyQuaternion(turn));
  // The shoulders stay beside the bicycle while the hips sway from foot to foot.
  const out = center.clone().sub(position).applyQuaternion(heading.clone().invert()).x - k * BESIDE.aside * L;
  // Under way the eyes are on the road ahead and go into a bend early.
  const going = smooth(t / .9) * smooth((plan.duration - t) / 1.1), ahead = clamp(plan.route.at(s + 1.6).yaw - yaw, -.7, .7);
  const towards = over(-k * steer), twist = -k * (FOLLOW.turn * towards - FOLLOW.chest * over(k * steer));
  const chest = heading.clone().multiply(rotation(Y, -twist - .4 * (body.chestYaw - body.yaw))).multiply(rotation(Z, .7 * Math.atan(out / (.6 * L)))).multiply(leaning(BESIDE.chest, k)), head = heading.clone().multiply(rotation(Y, -.75 * ahead)).multiply(leaning(BESIDE.head.map(a => a * (1 - .8 * going)), k));
  const bar = barTurn(ride, cycle.q, steer), level = heading.clone().multiply(face(twist));
  const fists = pair(s => {
    const center = cycle.at(steered(ride.joints, ride.bike.grips[s], steer)), near = s === side;
    return { center, turn: bar.clone().multiply(rotation(X, (near ? BESIDE.near : BESIDE.far) + FOLLOW.fists[near ? 0 : 1] * towards)), pole: elbowPole(near, k).add(v(0, near ? 0 : FOLLOW.far * towards, 0)).applyQuaternion(level).add(center), values: ride.fits[s].values };
  });
  const feet = pair(s => ({ ...body.feet[s], knees: body.yaw })), { angle, pedals, pedalPitch } = last, wheels = plan.after ? last.wheelAngle + s / ride.bike.wheelRadius : last.wheelAngle + (s - plan.length) / ride.bike.wheelRadius;
  const h = 1 / HZ, speed = (plan.way(Math.min(plan.duration, t + h)) - plan.way(Math.max(0, t - h))) / (2 * h);
  return poseOnBike(ride, { time: t, cycle, steer, angle, wheelAngle: wheels, lean: roll, speed, brake: 0, center, turn, chest, head, pedals, pedalPitch, feet, fists, down: 1 });
}
