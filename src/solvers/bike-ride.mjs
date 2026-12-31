// A ride on a bicycle: in the saddle and out of it, through a bend, to a stop with
// one foot down and off again. A function of time. The road, the lean and the cranks
// are worked out once; every moment is read from them. Metres and seconds, radians
// but degrees in options. Method and sources: docs/activities.md.
import { Quaternion, Vector3 } from 'three';
import { barAngle, bikeJoints, steered } from '../shared/bicycle.mjs';
import { EARTH_GRAVITY } from '../shared/gravity.mjs';
import { expectNumbers, expectOptions } from '../shared/options.mjs';
import { checkTime, dimensions, hold, setHips } from './activity-pose.mjs';
import { planCycling } from './cycling.mjs';
import { clamp, degree, other, sign } from './footstep-plan.mjs';
import { face, poseLeg, rotation, setWorld, sides, X, Y, Z } from './locomotion-rig.mjs';
import { giveBack } from './loan.mjs';
import { table } from './rolling.mjs';

const HZ = 120, TAU = 2 * Math.PI, RIDE = ['skeleton', 'position', 'yaw', 'cadence', 'phase', 'speed', 'lean', 'crankLength', 'gripWidth'];
const mix = (a, b, t) => a + (b - a) * t, v = (x, y, z) => new Vector3(x, y, z);
// Rises from 0 to 1 without a jerk at either end, and its second derivative.
const ease = u => { const x = clamp(u); return x * x * x * (10 + x * (6 * x - 15)); }, bow = u => u > 0 && u < 1 ? 60 * u * (1 + u * (2 * u - 3)) : 0;
const ramp = (t, a, b) => ease((t - a) / (b - a));
// How hard the rider sets off and brakes, in m/s².
const PULL = 1.25, BRAKE = 1.35;
// Out of the saddle: the turn of the trunk, how far the bicycle swings under the
// rider and how far hips tip, shift and bob, in degrees and leg lengths.
const STAND = { lean: 31, sway: 5.5, tip: 4, shift: .024, bob: .012, ahead: .02, up: .7, down: .9 };
// At a stop: the lean of the bicycle to the foot on the ground, and where the ball of
// that foot stands from the crank axle, in degrees and leg lengths.
const STOP = { lean: 8, aside: .37, ahead: .17, heel: 13, trunk: 13, hip: .045, fore: .09, tip: 3, bar: 7 };
// The pedal under the foot that stays: a little before the lowest point while the
// bicycle stands, and ready ahead of the top for the first push.
const LOW = 165 * degree, READY = 58 * degree;
// The turn of a foot on its pedal through the stroke, in the saddle and out of it.
const seatedFoot = phase => (-15 - 3 * Math.cos(phase) + 10 * Math.sin(phase)) * degree;
const standingFoot = phase => (-22 - 4 * Math.cos(phase) + 10 * Math.sin(phase)) * degree;
const phaseOf = (side, angle) => angle + (side === 'left' ? 0 : Math.PI);

// `standing` { time, seconds } out of the saddle, `turns` { time, seconds, radius }
// with a positive radius to the right, `stops` { time, seconds, side }: the moment at
// which the wheels stand still, for how long, and the foot that goes down. A stop at
// time 0 begins on one foot, and one without `seconds` ends the ride.
export function planBikeRide(options) {
  expectOptions(options, [...RIDE, 'duration', 'standing', 'turns', 'stops', 'gravity'], 'option for a bicycle ride');
  const { duration = 10, standing = [], turns = [], stops = [], gravity = EARTH_GRAVITY, ...own } = options, { speed = 4 } = own;
  expectNumbers({ duration, speed, gravity }, 'the ride');
  if (!(duration > 0 && duration <= 600) || !(speed >= 1.5 && speed <= 12) || !(gravity > 0)) throw RangeError('Expected a duration of up to 600 s, a speed from 1.5 to 12 m/s and gravity');
  const base = planCycling({ ...own, speed }), { rig, bike } = base, { length: L, trunk } = dimensions(options.skeleton), joints = bikeJoints(bike);
  const plan = { ...base, joints, L, trunk, duration, rest: [], tyre: .058 * bike.wheelRadius, axle: bike.wheelRadius - bike.rear.y };
  // How far the wheels go for one radian of the cranks.
  const gear = speed * base.duration / TAU, slow = Math.max(2.4, speed / BRAKE);
  for (const { time, seconds = Infinity, side = 'left', ...rest } of [...stops].sort((a, b) => a.time - b.time)) {
    if (Object.keys(rest).length) throw TypeError('Unknown option for a stop: ' + Object.keys(rest)[0]);
    if (!sides.includes(side)) throw RangeError('Expected left or right as the foot that goes down');
    if (!(time === 0 || time >= slow) || !(seconds >= 1.8)) throw RangeError(`A stop needs ${slow.toFixed(1)} s of braking before it and lasts at least 1.8 s`);
    const last = plan.rest.at(-1), at = time || -3;
    if (last && !(at - slow >= last.go + speed / PULL + 1)) throw RangeError(`Leave ${(speed / PULL + 1 + slow).toFixed(1)} s to ride between two stops`);
    plan.rest.push({ at, go: time + seconds, brake: at - slow, side, k: sign(side), stay: other(side), low: LOW - phaseOf(other(side), 0) });
  }
  // The lean into a bend comes first. Which way the front wheel has to point for it
  // follows from the balance of the rider, a little the other way at the start.
  const high = 1.12 * L, bends = turns.map(({ time, seconds = 2, radius }) => {
    expectNumbers({ time, seconds, radius }, 'a turn');
    const fall = Math.atan(speed ** 2 / (gravity * radius)), into = Math.max(1, Math.sqrt(5.8 * Math.abs(fall) * high / (.09 * speed ** 2)));
    if (!(Math.abs(radius) >= 2.5) || Math.abs(fall) > 24 * degree) throw RangeError('This bend is too tight for this speed: expected a radius of at least 2.5 m and a lean of up to 24°');
    if (!(seconds >= into)) throw RangeError(`This bend needs at least ${into.toFixed(1)} s`);
    // The pedal on the inside comes up where it could touch the road.
    return { time, seconds, into, fall, coast: Math.abs(fall) > 9 * degree, low: fall > 0 ? Math.PI : 0 };
  });
  const falling = t => bends.reduce((sum, { time, seconds, into, fall }) => sum + fall * (ease((t - time) / into) - ease((t - time - seconds) / into)), 0);
  const pushing = t => bends.reduce((sum, { time, seconds, into, fall }) => sum + fall / into ** 2 * (bow((t - time) / into) - bow((t - time - seconds) / into)), 0);
  const busy = (from, to, what) => { for (const { brake, go } of plan.rest) if (from < go + speed / PULL + .5 && to > brake) throw RangeError(`${what} cannot fall into a stop or the way out of one`); };
  for (const { time, seconds, into } of bends) busy(time, time + seconds + into, 'A bend');
  for (const { time, seconds = 4 } of standing) { expectNumbers({ time, seconds }, 'riding out of the saddle'); if (!(seconds >= 1)) throw RangeError('Expected at least 1 s out of the saddle'); busy(time, time + seconds + STAND.down, 'Riding out of the saddle'); }
  plan.up = t => standing.reduce((sum, { time, seconds = 4 }) => sum + ramp(t, time, time + STAND.up) * (1 - ramp(t, time + seconds, time + seconds + STAND.down)), 0);
  if (standing.length) for (let t = 0; t < duration; t += .05) if (plan.up(t) > 1.001) throw RangeError('Two stretches out of the saddle overlap');

  // Where the cranks stop, and until when: through a bend, and while the bicycle stands.
  const coasts = [...bends.filter(b => b.coast).map(({ time, seconds, into, low }) => ({ from: Math.max(0, time - .8), by: time + into, to: time + seconds + .4 * into, low })),
    ...plan.rest.filter(r => r.at > 0).map(r => ({ from: r.brake, by: r.at - 1, to: Infinity, low: r.low, rest: r }))].sort((a, b) => a.from - b.from);
  const n = Math.ceil(duration * HZ) + 1, dt = 1 / HZ, read = { speed: [], way: [], x: [], z: [], turn: [], curve: [], crank: [] };
  let now = plan.rest[0]?.at < 0 ? 0 : speed, gone = 0, { x = 0, z = 0 } = options.position ?? {}, turn = base.yaw;
  let crank = now ? base.phase : plan.rest[0].low, coast = null, next = 0;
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
  return plan;
}

// The ground below the crank axle, and the way the bicycle points.
function groundAt({ read, ahead, lift }, t) {
  const yaw = read.turn(t);
  return { position: v(read.x(t) - Math.sin(yaw) * ahead, lift, read.z(t) + Math.cos(yaw) * ahead), quaternion: face(yaw) };
}
const pedalOf = ({ bike }, side, angle) => { const phase = phaseOf(side, angle); return v(sign(side) * bike.pedalOffset, bike.crankLength * Math.cos(phase), bike.crankLength * Math.sin(phase)); };
const ankleOn = (plan, side, angle, pitch) => pedalOf(plan, side, angle).sub(plan.soles[side].clone().applyAxisAngle(X, -pitch));
// The foot on the road rests on its ball, with the heel a little up.
function groundFoot({ soles }, { side, ball, yaw }, heel = STOP.heel) {
  const pitch = -heel * degree;
  return { ankle: ball.clone().sub(soles[side].clone().applyAxisAngle(X, -pitch).applyQuaternion(face(yaw))), pitch, yaw, toeBend: -pitch };
}

export function evaluateBikeRide(skeleton, plan, seconds) {
  checkTime(skeleton, plan, seconds);
  giveBack(skeleton);
  const { rig, bike, joints, read, L, trunk, axle, tyre } = plan, t = clamp(seconds, 0, plan.duration);
  const { position, quaternion: heading } = groundAt(plan, t), angle = read.crank(t), speed = read.speed(t), fall = plan.falling(t), up = plan.up(t);
  const rest = plan.rest.find((r, i) => t < (plan.rest[i + 1]?.brake ?? Infinity) && t >= r.brake), k = rest?.k ?? 1;
  const between = (a, b, c, d) => rest ? ramp(t, rest.at + a, rest.at + b) * (1 - ramp(t, rest.go + c, rest.go + d)) : 0;
  // Off the saddle to the front, then down; up again first and back.
  const fore = between(-1.35, -.45, .35, 1.5), down = between(-1, -.05, .1, 1), tilted = between(-.6, .05, -.15, .75), stopped = between(.1, .8, -.7, -.05);
  // The bicycle leans about the middle of its tyres.
  const slow = Math.exp(-speed / .9) * ramp(speed, 0, .5), sway = up * STAND.sway * degree * Math.sin(angle);
  const roll = fall + sway - k * STOP.lean * degree * tilted + .016 * slow * Math.sin(5.1 * t);
  const tip = turn => { const q = heading.clone().multiply(rotation(Z, turn)); return { q, at: local => local.clone().add(v(0, axle - tyre, 0)).applyQuaternion(q).add(position).add(v(0, tyre, 0)) }; };
  const cycle = tip(roll), body = tip(fall), origin = cycle.at(v(0, 0, 0));
  const steer = barAngle(joints, Math.atan((bike.front.z - bike.rear.z) * read.curve(t)) - .05 * slow * Math.sin(5.1 * t + .9) + .16 * sway) - k * STOP.bar * degree * stopped;
  // The hips on the saddle, above the pedals or over the top tube.
  const seat = plan.hip, bob = STAND.bob * L * Math.cos(2 * angle), hip = seat.clone();
  hip.lerp(v(STAND.shift * L * Math.sin(angle), plan.high + bob - axle, STAND.ahead * L), up);
  if (rest) { hip.z = mix(hip.z, STOP.fore * L, fore); hip.x = mix(hip.x, k * STOP.hip * L, tilted); hip.y = mix(hip.y, rest.high - axle, down) + .1 * .25 * L * fore * (1 - down); }
  const lean = mix(mix(plan.lean + .009 * Math.cos(2 * angle), STAND.lean * degree, up), STOP.trunk * degree, fore), list = STAND.tip * degree * Math.cos(angle) * up + .015 * Math.sin(angle) * (1 - up) * (1 - fore) - k * STOP.tip * degree * down;
  const turn = body.q.clone().multiply(rotation(Z, list)).multiply(rotation(X, mix(.7, .55, Math.max(up, fore)) * lean)), pelvis = setHips(rig, body.at(hip), turn);
  // The chest stays over the hips, and the head level, looking where the way goes.
  const glance = rest && rest.go - rest.at > 2.6 ? Math.sin(TAU * ramp(t, rest.at + .5, Math.min(rest.go - .5, rest.at + 4))) * 24 * degree * -k : 0;
  const look = mix(.24 * lean, 0, fore), gaze = clamp(1.5 * fall, -.5, .5) + glance;
  setTrunk(rig, body.q, turn, { lean, look, roll: -.3 * list, gaze, level: -.65 * fall });
  const pedals = {}, feet = {}, hands = {}, pedalPitch = {}, free = {};
  for (const side of sides) {
    const s = sign(side), leg = rig[side], phase = phaseOf(side, angle), own = rest?.side === side;
    pedals[side] = pedalOf(plan, side, angle);
    // Away from the pedal: 0 on it, 1 on the ground.
    const off = own ? ramp(t, rest.off, rest.on) * (1 - ramp(t, rest.leave, rest.back)) : 0;
    free[side] = off;
    const hip = leg.offset.clone().applyQuaternion(turn).add(pelvis), foot = feet[side] = { hip, yaw: read.turn(t), toeBend: 0, lay: rotation(Z, roll) };
    const knees = read.turn(t) - s * mix(.16, .19, up);
    let pitch = mix(seatedFoot(phase), standingFoot(phase), up);
    for (let pass = 0; pass < 5; pass++) {
      foot.ankle = cycle.at(ankleOn(plan, side, angle, pitch)); foot.pitch = pitch;
      if (hip.distanceTo(foot.ankle) > leg.a + leg.b && !off) throw RangeError('Pedal beyond leg reach');
      poseLeg(leg, foot, knees);
      const forefoot = leg.ball.clone().applyAxisAngle(X, -pitch).applyQuaternion(cycle.q), bend = foot.ankle.clone().sub(foot.knee).angleTo(forefoot);
      if (bend <= 97 * degree) break;
      pitch -= bend - 97 * degree;
    }
    pedalPitch[side] = mix(foot.pitch, 0, ease(3 * off));
    if (!off) continue;
    const home = t > rest.go, arc = Math.sin(Math.PI * off) ** 2, ground = groundFoot(plan, rest, STOP.heel + 34 * ramp(t, rest.go - .05, rest.leave + .1));
    foot.ankle.lerp(ground.ankle, off).add(v(s * (home ? .05 : .075) * arc, (home ? .09 : .02) * arc, 0).applyQuaternion(heading));
    Object.assign(foot, { pitch: mix(foot.pitch, ground.pitch, off), toeBend: ground.toeBend * ease(3 * off - 2), yaw: mix(foot.yaw, ground.yaw, off), lay: rotation(Z, roll * (1 - off)) });
    if (hip.distanceTo(foot.ankle) > leg.a + leg.b) throw RangeError('Ground beyond leg reach');
    poseLeg(leg, foot, knees);
  }
  const bar = cycle.q.clone().multiply(new Quaternion().setFromAxisAngle(joints.axis, -steer));
  for (const side of sides) {
    const grip = cycle.at(steered(joints, bike.grips[side], steer)), pole = grip.clone().add(v(sign(side) * mix(.17, .24, up), -.08, -.4).applyQuaternion(body.q));
    hands[side] = hold(rig, side, plan.fits[side], grip, bar.clone().multiply(rotation(X, mix(.55, .75, Math.max(up, fore)))), pole);
  }
  rig.pelvis.b.updateWorldMatrix(true, true);
  return { time: t, origin, orientation: cycle.q, angle, wheelAngle: read.way(t) / bike.wheelRadius, steer, lean: roll, speed, pelvis, pedals, pedalPitch, feet, hands, down: free[rest?.side] === 1 ? 1 : 0 };
}

function setTrunk(rig, facing, pelvisTurn, { lean, look, roll, gaze, level }) {
  const chest = facing.clone().multiply(rotation(Z, roll)).multiply(rotation(X, lean));
  rig.spine.forEach((link, i) => setWorld(link, pelvisTurn.clone().slerp(chest, (i + 1) / rig.spine.length)));
  const head = facing.clone().multiply(rotation(Z, level)).multiply(rotation(Y, -gaze)).multiply(rotation(X, look));
  if (rig.neck) setWorld(rig.neck, chest.clone().slerp(head, .5));
  if (rig.head) setWorld(rig.head, head);
  rig.pelvis.b.updateWorldMatrix(true, true);
}
