// A ride on a bicycle: in the saddle and out of it, through a bend, to a stop with
// one foot down and off again. A function of time. The road, the lean and the cranks
// are worked out once; every moment is read from them. Metres and seconds, radians
// but degrees in options. Method and sources: docs/activities.md.
import { Quaternion, Vector3 } from 'three';
import { barAngle, bikeJoints, steered } from '../shared/bicycle.mjs';
import { EARTH_GRAVITY } from '../shared/gravity.mjs';
import { expectNumbers, expectOptions } from '../shared/options.mjs';
import { checkTime, dimensions, hold, pair, setHips } from './activity-pose.mjs';
import { fitBrake } from './bike-brake.mjs';
import { armOut, fitSignal, lookBack, SIGNAL } from './bike-signal.mjs';
import { planCycling } from './cycling.mjs';
import { clamp, degree, other, sign } from './footstep-plan.mjs';
import { face, legGeometry, poseLeg, rotation, setWorld, sides, X, Y, Z } from './locomotion-rig.mjs';
import { giveBack } from './loan.mjs';
import { above } from './push-plan.mjs';
import { table } from './rolling.mjs';

const HZ = 120, TAU = 2 * Math.PI, RIDE = ['skeleton', 'position', 'yaw', 'cadence', 'phase', 'speed', 'lean', 'crankLength', 'gripWidth'];
const mix = (a, b, t) => a + (b - a) * t, v = (x, y, z) => new Vector3(x, y, z);
// Rises from 0 to 1 without a jerk at either end, and its second derivative.
const ease = u => { const x = clamp(u); return x * x * x * (10 + x * (6 * x - 15)); }, bow = u => u > 0 && u < 1 ? 60 * u * (1 + u * (2 * u - 3)) : 0;
const ramp = (t, a, b) => a === Infinity ? 0 : ease((t - a) / (b - a));
// How hard the rider sets off and brakes, in m/s².
const PULL = 1.25, BRAKE = 1.35;
// Out of the saddle: the turn of the trunk, how far the bicycle swings under the
// rider and how far hips tip, shift and bob, in degrees and leg lengths.
const STAND = { lean: 31, sway: 5.5, tip: 4, shift: .024, bob: .012, ahead: .035, up: .7, down: .9 };
// At a stop: the lean of the bicycle to the foot on the ground, and where the ball of
// that foot stands from the crank axle, in degrees and leg lengths.
const STOP = { lean: 8, aside: .37, ahead: .17, heel: 13, trunk: 13, hip: .045, fore: .115, tip: 3, bar: 7 };
// The pedal under the foot that stays: a little before the lowest point while the
// bicycle stands, and ready ahead of the top for the first push.
const LOW = 165 * degree, READY = 58 * degree;
// The turn of a foot on its pedal through the stroke, in the saddle and out of it.
const seatedFoot = phase => (-15 - 3 * Math.cos(phase) + 10 * Math.sin(phase)) * degree;
const standingFoot = phase => (-22 - 4 * Math.cos(phase) + 10 * Math.sin(phase)) * degree;
// The fists turn on the grips as the trunk comes up, so that the wrists stay straight:
// in the saddle, out of it, on the brakes and at a stop.
const FIST = { ride: .55, stand: .3, brake: .32, stop: .12 };
const phaseOf = (side, angle) => angle + (side === 'left' ? 0 : Math.PI);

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

// The ground below the crank axle, and the way the bicycle points.
function groundAt({ read, ahead, lift }, t) {
  const yaw = read.turn(t);
  return { position: v(read.x(t) - Math.sin(yaw) * ahead, lift, read.z(t) + Math.cos(yaw) * ahead), quaternion: face(yaw) };
}
const pedalOf = ({ bike }, side, angle) => { const phase = phaseOf(side, angle); return v(sign(side) * bike.pedalOffset, bike.crankLength * Math.cos(phase), bike.crankLength * Math.sin(phase)); };
const ankleOn = (plan, side, angle, pitch) => pedalOf(plan, side, angle).sub(plan.soles[side].clone().applyAxisAngle(X, -pitch));
// The foot on the road rests on its ball, with the toes flat and the heel a little
// up. It rolls about the joint behind the toes.
function groundFoot({ rig, soles }, { side, ball, yaw }, heel = STOP.heel) {
  const pitch = -heel * degree, joint = rig[side].ball;
  return { ankle: ball.clone().add(v(0, joint.y - soles[side].y, 0)).sub(joint.clone().applyAxisAngle(X, -pitch).applyQuaternion(face(yaw))), pitch, yaw, toeBend: -pitch };
}

// Bicycle, hips and trunk at a moment, before anything is posed.
function frameAt(plan, t) {
  const { bike, joints, read, L, axle, tyre, rig } = plan, { position, quaternion: heading } = groundAt(plan, t);
  const angle = read.crank(t), speed = read.speed(t), fall = plan.falling(t), up = plan.up(t);
  const rest = plan.rest.find((r, i) => t < (plan.rest[i + 1]?.brake ?? Infinity) && t >= r.brake), k = rest?.k ?? 1;
  const between = (a, b, c, d) => rest ? ramp(t, rest.at + a, rest.at + b) * (1 - ramp(t, rest.go + c, rest.go + d)) : 0;
  // Off the saddle to the front, then down; up again first and back.
  const fore = between(-1.35, -.45, .35, 1.5), down = between(-1, -.05, .1, 1), tilted = between(-.6, .05, -.15, .75), stopped = between(.1, .8, -.7, -.05);
  // The bicycle leans about the middle of its tyres.
  const slow = Math.exp(-speed / .9) * ramp(speed, 0, .5), sway = up * STAND.sway * degree * Math.sin(angle);
  const roll = fall + sway - k * STOP.lean * degree * tilted + .016 * slow * Math.sin(5.1 * t);
  const tip = turn => { const q = heading.clone().multiply(rotation(Z, turn)); return { q, at: local => local.clone().add(v(0, axle - tyre, 0)).applyQuaternion(q).add(position).add(v(0, tyre, 0)) }; };
  const cycle = tip(roll), body = tip(fall);
  const steer = barAngle(joints, Math.atan((bike.front.z - bike.rear.z) * read.curve(t)) - .05 * slow * Math.sin(5.1 * t + .9) + .16 * sway) - k * STOP.bar * degree * stopped;
  // A fork that slopes lifts the front wheel a little as it turns. The bicycle nods
  // about its rear axle until both wheels are on the road.
  const hub = cycle.at(steered(joints, bike.front, steer)), across = X.clone().applyAxisAngle(joints.axis, -steer).applyQuaternion(cycle.q), rear = cycle.at(bike.rear);
  const float = hub.y - position.y - tyre - (bike.wheelRadius - tyre) * Math.hypot(across.x, across.z);
  cycle.q.multiply(rotation(X, float / (bike.front.z - bike.rear.z)));
  cycle.at = local => local.clone().sub(bike.rear).applyQuaternion(cycle.q).add(rear);
  // The hips on the saddle, above the pedals or over the top tube.
  const hip = plan.hip.clone().lerp(v(STAND.shift * L * Math.sin(angle), plan.high + STAND.bob * L * Math.cos(2 * angle) - axle, STAND.ahead * L), up);
  if (rest) { hip.z = mix(hip.z, STOP.fore * L, fore); hip.x = mix(hip.x, k * STOP.hip * L, tilted); hip.y = mix(hip.y, rest.high - axle, down) + .025 * L * fore * (1 - down) - (rest.low?.(t - rest.from) ?? 0); }
  const lean = mix(mix(plan.lean + .009 * Math.cos(2 * angle), STAND.lean * degree, up), STOP.trunk * degree, fore), list = STAND.tip * degree * Math.cos(angle) * up + .015 * Math.sin(angle) * (1 - up) * (1 - fore) - k * STOP.tip * degree * down;
  const turn = body.q.clone().multiply(rotation(Z, list)).multiply(rotation(X, mix(.7, .55, Math.max(up, fore)) * lean)), center = body.at(hip), middle = rig.left.offset.clone().lerp(rig.right.offset, .5);
  return { t, position, heading, angle, speed, fall, up, rest, k, fore, down, cycle, body, roll, steer, lean, list, turn, center, hips: side => rig[side].offset.clone().sub(middle).applyQuaternion(turn).add(center) };
}

// One leg at that moment, with its foot on the pedal, on the ground or between them.
// `off` is 0 on the pedal and 1 on the ground.
function footAt(plan, { t, angle, up, down, rest, cycle, roll, heading, hips }, side) {
  const s = sign(side), leg = plan.rig[side], phase = phaseOf(side, angle), yaw = plan.read.turn(t), knees = yaw - s * mix(mix(.16, .27, up), .3, down);
  const off = rest?.side === side ? ramp(t, rest.off, rest.on) * (1 - ramp(t, rest.leave, rest.back)) : 0, foot = { hip: hips(side), yaw, toeBend: 0, lay: rotation(Z, roll) };
  foot.pitch = mix(seatedFoot(phase), standingFoot(phase), up);
  // The heel comes up further where the ankle would fold too sharply.
  for (let pass = 0; pass < 5; pass++) {
    foot.ankle = cycle.at(ankleOn(plan, side, angle, foot.pitch));
    const { knee } = legGeometry(leg, foot, knees), bend = foot.ankle.clone().sub(knee).angleTo(leg.ball.clone().applyAxisAngle(X, -foot.pitch).applyQuaternion(cycle.q));
    if (bend <= 97 * degree) break;
    foot.pitch -= bend - 97 * degree;
  }
  const pedal = mix(foot.pitch, 0, ease(3 * off));
  if (off) {
    const home = t > rest.go, arc = Math.sin(Math.PI * off) ** 2, ground = groundFoot(plan, rest, STOP.heel + 34 * ramp(t, rest.go - .05, rest.leave + .1));
    foot.ankle.lerp(ground.ankle, off).add(v(s * (home ? .05 : .075) * arc, (home ? .09 : .02) * arc, 0).applyQuaternion(heading));
    Object.assign(foot, { pitch: mix(foot.pitch, ground.pitch, off), toeBend: ground.toeBend * ease(3 * off - 2), yaw: mix(yaw, ground.yaw, off), lay: rotation(Z, roll * (1 - off)) });
  }
  return { foot, knees, off, pedal };
}

// How far the hips have to come down in a stop, so that both legs reach. Looked at
// ahead of time, or they would drop at the moment at which a leg is straight.
function lowering(plan, rest) {
  rest.from = rest.off - .3;
  const step = 1 / 60, list = [];
  for (let t = rest.from; t < Math.min(rest.back, plan.duration) + .3; t += step) {
    const frame = frameAt(plan, clamp(t, 0, plan.duration));
    list.push(Math.max(0, ...sides.map(side => {
      const { foot: { hip, ankle } } = footAt(plan, frame, side), leg = plan.rig[side];
      return hip.y - ankle.y - Math.sqrt(Math.max(.01, (.988 * (leg.a + leg.b)) ** 2 - (hip.x - ankle.x) ** 2 - (hip.z - ankle.z) ** 2));
    })));
  }
  return table(above(list, 3), step);
}

export function evaluateBikeRide(skeleton, plan, seconds) {
  checkTime(skeleton, plan, seconds);
  giveBack(skeleton);
  const { rig, bike, joints, read } = plan, t = clamp(seconds, 0, plan.duration), frame = frameAt(plan, t), { rest, k, angle, fall, up, fore, cycle, body, steer, lean, list, turn, center } = frame;
  const pelvis = setHips(rig, center, turn);
  // The chest stays over the hips, and the head level, looking where the way goes.
  const glance = rest && rest.go - rest.at > 2.6 ? Math.sin(TAU * ramp(t, rest.at + .5, Math.min(rest.go - .5, rest.at + 4))) * 24 * degree * -k : 0;
  const showing = plan.signals.find(s => t > s.from && t < s.time);
  setTrunk(rig, body.q, turn, { lean, look: mix(.24 * lean, 0, fore), roll: -.3 * list, gaze: clamp(1.5 * fall, -.5, .5) + glance + (showing ? lookBack(t, showing) : 0), level: -.65 * fall });
  const pedals = {}, feet = {}, hands = {}, pedalPitch = {};
  let down = 0;
  for (const side of sides) {
    const { foot, knees, off, pedal } = footAt(plan, frame, side), leg = rig[side];
    if (foot.hip.distanceTo(foot.ankle) > leg.a + leg.b) throw RangeError(off ? 'Ground beyond leg reach' : 'Pedal beyond leg reach');
    poseLeg(leg, foot, knees);
    feet[side] = foot; pedals[side] = pedalOf(plan, side, angle); pedalPitch[side] = pedal;
    if (off === 1) down = 1;
  }
  // On the brakes from the first slowing of the wheels to the first push.
  const braking = rest ? ramp(t, rest.brake, rest.brake + .55) * (1 - ramp(t, rest.go - .35, rest.go + .1)) : 0;
  let brake = 0;
  const bar = cycle.q.clone().multiply(new Quaternion().setFromAxisAngle(joints.axis, -steer));
  for (const side of sides) {
    const grip = cycle.at(steered(joints, bike.grips[side], steer)), pole = grip.clone().add(v(sign(side) * .17, -.08, -.4).applyQuaternion(body.q));
    const { values, lever } = plan.brakes?.[side].at(braking, fore) ?? { values: plan.fits[side].values, lever: 0 };
    const fist = { center: grip, turn: bar.clone().multiply(rotation(X, mix(mix(mix(FIST.ride, FIST.stand, up), FIST.brake, braking), FIST.stop, fore))), pole, values };
    const out = showing?.side === side ? armOut(t, showing) : 0;
    if (out) Object.assign(fist, plan.signal[side](out, fist, rig[side].arm.b.getWorldPosition(v()), body.q));
    hands[side] = hold(rig, side, { ...plan.fits[side], values: fist.values, contacts: out ? [] : plan.fits[side].contacts }, fist.center, fist.turn, fist.pole);
    brake = lever;
  }
  rig.pelvis.b.updateWorldMatrix(true, true);
  return { time: t, origin: cycle.at(v(0, 0, 0)), orientation: cycle.q, angle, wheelAngle: read.way(t) / bike.wheelRadius, steer, lean: frame.roll, speed: frame.speed, brake, pelvis, pedals, pedalPitch, feet, hands, down };
}

function setTrunk(rig, facing, pelvisTurn, { lean, look, roll, gaze, level }) {
  const chest = facing.clone().multiply(rotation(Z, roll)).multiply(rotation(X, lean));
  rig.spine.forEach((link, i) => setWorld(link, pelvisTurn.clone().slerp(chest, (i + 1) / rig.spine.length)));
  const head = facing.clone().multiply(rotation(Z, level)).multiply(rotation(Y, -gaze)).multiply(rotation(X, look));
  if (rig.neck) setWorld(rig.neck, chest.clone().slerp(head, .5));
  if (rig.head) setWorld(rig.head, head);
  rig.pelvis.b.updateWorldMatrix(true, true);
}
