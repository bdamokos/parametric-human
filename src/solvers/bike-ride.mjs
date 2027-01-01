// A ride on a bicycle: in the saddle and out of it, through a bend, to a stop with
// one foot down and off again. A function of time. The road, the lean and the cranks
// are worked out once; every moment is read from them. Metres and seconds, radians
// but degrees in options. Method and sources: docs/activities.md.
import { Vector3 } from 'three';
import { bikeJoints } from '../shared/bicycle.mjs';
import { EARTH_GRAVITY } from '../shared/gravity.mjs';
import { expectNumbers, expectOptions } from '../shared/options.mjs';
import { checkTime, dimensions, pair } from './activity-pose.mjs';
import { fitBrake } from './bike-brake.mjs';
import { ankleOn, ease, FIST, groundAt, groundFoot, LOW, lowering, phaseOf, ramp, READY, rideMoment, STAND, standingFoot, STOP } from './bike-moment.mjs';
import { poseOnBike } from './bike-pose.mjs';
import { fitSignal, SIGNAL } from './bike-signal.mjs';
import { planCycling } from './cycling.mjs';
import { clamp, degree, other, sign } from './footstep-plan.mjs';
import { sides, Z } from './locomotion-rig.mjs';
import { table } from './rolling.mjs';

const HZ = 120, TAU = 2 * Math.PI, RIDE = ['skeleton', 'position', 'yaw', 'cadence', 'phase', 'speed', 'lean', 'crankLength', 'gripWidth', 'stepThrough'];
const v = (x, y, z) => new Vector3(x, y, z);
// The second derivative of `ease`.
const bow = u => u > 0 && u < 1 ? 60 * u * (1 + u * (2 * u - 3)) : 0;
// How hard the rider sets off and brakes, in m/s².
const PULL = 1.25, BRAKE = 1.35;

// `standing` { time, seconds } out of the saddle, `turns` { time, seconds, radius, signal }
// with a positive radius to the right and an arm held out before it, `stops` { time, seconds, side }: the moment at
// which the wheels stand still, for how long, and the foot that goes down. A stop at
// time 0 begins on one foot, and one without `seconds` ends the ride.
export function planBikeRide(options) {
  expectOptions(options, [...RIDE, 'duration', 'standing', 'turns', 'stops', 'gravity'], 'option for a bicycle ride');
  const { duration = 10, standing = [], turns = [], stops = [], gravity = EARTH_GRAVITY, ...own } = options, { speed = 4 } = own;
  expectNumbers({ duration, speed, gravity }, 'the ride');
  if (!(duration > 0 && duration <= 600) || !(speed >= 1.5 && speed <= 12) || !(gravity > 0)) throw RangeError('Expected a duration of up to 600 s, a speed from 1.5 to 12 m/s and gravity');
  const base = planCycling({ ...own, speed }), { rig, bike } = base, { length: L } = dimensions(options.skeleton), joints = bikeJoints(bike);
  const plan = { ...base, joints, L, duration, rest: [], tyre: .058 * bike.wheelRadius, axle: bike.wheelRadius - bike.rear.y };
  // How far the wheels go for one radian of the cranks.
  const gear = speed * base.duration / TAU, slow = Math.max(2.4, speed / BRAKE);
  for (const { time, seconds = Infinity, side = 'left', ...rest } of [...stops].sort((a, b) => a.time - b.time)) {
    if (Object.keys(rest).length) throw TypeError('Unknown option for a stop: ' + Object.keys(rest)[0]);
    if (!sides.includes(side)) throw RangeError('Expected left or right as the foot that goes down');
    if (!(time === 0 || time >= slow) || !(seconds >= 1.8)) throw RangeError(`A stop needs ${slow.toFixed(1)} s of braking before it and lasts at least 1.8 s`);
    const last = plan.rest.at(-1), at = time || -3;
    if (last && !(at - slow >= last.go + speed / PULL + 1)) throw RangeError(`Leave ${(speed / PULL + 1 + slow).toFixed(1)} s to ride between two stops`);
    plan.rest.push({ at, go: time + seconds, brake: at - slow, side, k: sign(side), stay: other(side), angle: LOW - phaseOf(other(side), 0) });
  }
  // The lean into a bend comes first. Which way the front wheel has to point for it
  // follows from the balance of the rider, a little the other way at the start.
  const high = 1.12 * L, bends = turns.map(({ time, seconds = 2, radius, signal = false }) => {
    expectNumbers({ time, seconds, radius }, 'a turn');
    const fall = Math.atan(speed ** 2 / (gravity * radius)), into = Math.max(1, Math.sqrt(5.8 * Math.abs(fall) * high / (.09 * speed ** 2)));
    if (!(Math.abs(radius) >= 2.5) || Math.abs(fall) > 24 * degree) throw RangeError('This bend is too tight for this speed: expected a radius of at least 2.5 m and a lean of up to 24°');
    if (!(seconds >= into)) throw RangeError(`This bend needs at least ${into.toFixed(1)} s`);
    if (signal && time < SIGNAL) throw RangeError(`A signal needs ${SIGNAL} s before the bend`);
    // The pedal on the inside comes up where it could touch the road.
    return { time, seconds, into, fall, signal, side: fall > 0 ? 'right' : 'left', from: signal ? time - SIGNAL : time, coast: Math.abs(fall) > 9 * degree, low: fall > 0 ? Math.PI : 0 };
  });
  const falling = t => bends.reduce((sum, { time, seconds, into, fall }) => sum + fall * (ease((t - time) / into) - ease((t - time - seconds) / into)), 0);
  const pushing = t => bends.reduce((sum, { time, seconds, into, fall }) => sum + fall / into ** 2 * (bow((t - time) / into) - bow((t - time - seconds) / into)), 0);
  const busy = (from, to, what) => { for (const { brake, go } of plan.rest) if (from < go + speed / PULL + .5 && to > brake) throw RangeError(`${what} cannot fall into a stop or the way out of one. Possible: ` + [brake > 0 && `an end by ${brake.toFixed(1)} s`, go < Infinity && `a start after ${(go + speed / PULL + .5).toFixed(1)} s`].filter(Boolean).join(' or ')); };
  for (const { from, time, seconds, into } of bends) busy(from, time + seconds + into, 'A bend');
  for (const { time, seconds = 4 } of standing) { expectNumbers({ time, seconds }, 'riding out of the saddle'); if (!(seconds >= 1)) throw RangeError('Expected at least 1 s out of the saddle'); busy(time, time + seconds + STAND.down, 'Riding out of the saddle'); }
  plan.up = t => standing.reduce((sum, { time, seconds = 4 }) => sum + ramp(t, time, time + STAND.up) * (1 - ramp(t, time + seconds, time + seconds + STAND.down)), 0);
  if (standing.length) for (let t = 0; t < duration; t += .05) if (plan.up(t) > 1.001) throw RangeError('Two stretches out of the saddle overlap');

  // One hand holds the bar while the other one shows the way: only in the saddle and upright.
  plan.signals = bends.filter(b => b.signal);
  for (const { from, time } of plan.signals) if (standing.some(s => s.time < time && s.time + (s.seconds ?? 4) + STAND.down > from) || bends.some(b => b.time < time && b.time + b.seconds + b.into > from)) throw RangeError(`A signal takes the ${SIGNAL} s before its bend, in the saddle and upright`);

  // Where the cranks stop, and until when: through a bend, and while the bicycle stands.
  const coasts = [...bends.filter(b => b.coast).map(({ time, seconds, into, low }) => ({ from: Math.max(0, time - .8), by: time + into, to: time + seconds + .4 * into, low })),
    ...plan.rest.filter(r => r.at > 0).map(r => ({ from: r.brake, by: r.at - 1, to: Infinity, low: r.angle, rest: r }))].sort((a, b) => a.from - b.from);
  const n = Math.ceil(duration * HZ) + 1, dt = 1 / HZ, read = { speed: [], way: [], x: [], z: [], turn: [], curve: [], crank: [] };
  let now = plan.rest[0]?.at < 0 ? 0 : speed, gone = 0, { x = 0, z = 0 } = options.position ?? {}, turn = base.yaw;
  let crank = now ? base.phase : plan.rest[0].angle, coast = null, next = 0;
  // The rear wheel leads the track. It rolls where it points.
  const ahead = -bike.rear.z, lift = options.position?.y ?? 0;
  x += Math.sin(turn) * ahead; z -= Math.cos(turn) * ahead;
  for (let i = 0; i < n; i++) {
    const t = i * dt, rest = plan.rest.find(r => t >= r.brake && t < r.go), off = plan.rest.findLast(r => t >= r.go);
    if (rest) now = rest.at < 0 ? 0 : speed * (1 - ((u) => u * u * (3 - 2 * u))(clamp((t - rest.brake) / slow)));
    else if (off) now += Math.min(PULL * ramp(t, off.go, off.go + .35), 1.6 * (speed - now)) * dt;
    if (coast && t >= coast.to) coast = null;
    if (!coast && coasts[next] && t >= coasts[next].from) {
      // From the pace of the legs to a halt at the right place, over the next turn or so.
      coast = { ...coasts[next++], start: t, was: crank, rate: now / gear };
      const least = .2 * coast.rate; let far = (coast.low - crank) % TAU;
      while (far < least) far += TAU;
      coast.far = far; coast.span = Math.min(coast.by - t, 2 * far / Math.max(1e-6, coast.rate));
    }
    if (rest && t >= rest.at) {
      // On one foot the other one draws its pedal back up, ahead of the top.
      const from = Math.max(rest.at + .5, rest.go - 1.7), to = rest.go - .4;
      rest.held ??= crank;
      crank = rest.held - (LOW - READY) * (Number.isFinite(rest.go) ? ease((t - from) / (to - from)) : 0);
      coast = null;
    } else if (coast) {
      const u = clamp((t - coast.start) / coast.span);
      crank = coast.was + coast.rate * coast.span * u * (1 + u * u * (-6 + u * (8 - 3 * u))) + coast.far * ease(u);
    } else {
      const free = coasts.slice(0, next).findLast(c => !c.rest && t >= c.to);
      crank += now / gear * dt * (free ? ramp(t, free.to, free.to + .5) : 1);
    }
    const fall = falling(t), curve = (gravity * Math.tan(fall) - high * pushing(t) / Math.cos(fall)) / speed ** 2;
    for (const [key, value] of Object.entries({ speed: now, way: gone, x, z, turn, curve, crank })) read[key].push(value);
    const way = now * dt;
    turn += curve * way / 2; x -= Math.sin(turn) * way; z += Math.cos(turn) * way; turn += curve * way / 2; gone += way;
  }
  plan.read = Object.fromEntries(Object.entries(read).map(([key, list]) => [key, table(list, dt)]));
  Object.assign(plan, { falling, ahead, lift });
  // The foot comes down as the wheels stop, and finds its pedal near the top again.
  for (const r of plan.rest) {
    r.off = r.at - .95; r.on = r.at - .12; r.leave = r.go + .28;
    r.back = r.leave + .5;
    if (r.go < duration) { const start = plan.read.crank(r.go); while (r.back < duration + 1 && plan.read.crank(r.back) - start < 1.95) r.back += dt; }
    const { position, quaternion } = groundAt(plan, Math.max(0, r.at));
    r.ball = v(r.k * STOP.aside * L, 0, STOP.ahead * L).applyQuaternion(quaternion).add(position);
    r.yaw = plan.read.turn(Math.max(0, r.at)) - r.k * 9 * degree;
    // As high as a leg that is nearly straight carries the hips.
    const foot = groundFoot(plan, r), leg = rig[r.side];
    const joint = v(r.k * STOP.hip * L, 0, STOP.fore * L).add(leg.offset.clone().setY(0)), to = foot.ankle.clone().sub(position).applyQuaternion(quaternion.clone().invert());
    r.high = to.y + Math.sqrt(Math.max(.01, (.985 * (leg.a + leg.b)) ** 2 - (to.x - joint.x) ** 2 - (to.z - joint.z) ** 2)) + Math.abs(leg.offset.x) * Math.sin(STOP.tip * degree);
  }
  // Out of the saddle the hips are as high as the leg on the lower pedal reaches.
  plan.high = Infinity;
  for (let i = 0; i < 48; i++) for (const side of sides) {
    const angle = TAU * i / 48, phase = phaseOf(side, angle), leg = rig[side], sway = STAND.sway * degree * Math.sin(angle);
    const ankle = ankleOn(plan, side, angle, standingFoot(phase)).add(v(0, plan.axle, 0)).applyAxisAngle(Z, sway);
    const hip = leg.offset.clone().sub(rig.left.offset.clone().lerp(rig.right.offset, .5)).applyAxisAngle(Z, STAND.tip * degree * Math.cos(angle)).add(v(STAND.shift * L * Math.sin(angle), 0, STAND.ahead * L));
    const free = (.985 * (leg.a + leg.b)) ** 2 - (ankle.x - hip.x) ** 2 - (ankle.z - hip.z) ** 2;
    plan.high = Math.min(plan.high, ankle.y + Math.sqrt(free) - hip.y - STAND.bob * L * Math.cos(2 * angle));
  }
  for (const r of plan.rest) r.low = lowering(plan, r);
  if (plan.rest.length) plan.brakes = pair(side => fitBrake(rig, side, base.fits[side], [FIST.brake, FIST.stop]));
  plan.signal = pair(side => plan.signals.some(s => s.side === side) && fitSignal(rig, side, base.fits[side]));
  return plan;
}

// Where the bicycle is, without a pose.
export const riddenAt = (plan, seconds) => rideMoment(plan, seconds).cycle;

export const evaluateBikeRide = (skeleton, plan, seconds) => {
  checkTime(skeleton, plan, seconds);
  return poseOnBike(plan, rideMoment(plan, seconds));
};
