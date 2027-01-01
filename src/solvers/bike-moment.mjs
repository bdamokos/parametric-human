// Where a rider and a bicycle are at a moment of a ride, before anything is posed: read
// from the plan of bike-ride.mjs alone. The ways on and off a bicycle and beside it
// begin and end at such moments. Metres and seconds, radians.
import { Vector3 } from 'three';
import { barAngle, steered } from '../shared/bicycle.mjs';
import { barTurn, bicycleAt, tipped } from './bike-pose.mjs';
import { armOut, lookBack } from './bike-signal.mjs';
import { clamp, degree, sign } from './footstep-plan.mjs';
import { face, legGeometry, rotation, sides, X, Y, Z } from './locomotion-rig.mjs';
import { above } from './push-plan.mjs';
import { table } from './rolling.mjs';

const TAU = 2 * Math.PI, mix = (a, b, t) => a + (b - a) * t, v = (x, y, z) => new Vector3(x, y, z);
// Rises from 0 to 1 without a jerk at either end.
export const ease = u => { const x = clamp(u); return x * x * x * (10 + x * (6 * x - 15)); }, ramp = (t, a, b) => a === Infinity ? 0 : ease((t - a) / (b - a));
// Out of the saddle: the turn of the trunk, how far the bicycle swings under the
// rider and how far hips tip, shift and bob, in degrees and leg lengths.
export const STAND = { lean: 31, sway: 5.5, tip: 4, shift: .024, bob: .012, ahead: .035, up: .7, down: .9 };
// At a stop: the lean of the bicycle to the foot on the ground, and where the ball of
// that foot stands from the crank axle, in degrees and leg lengths. The elbows point out
// by metres, so that thick sleeves clear a belly: first the one over that foot, then the
// other, whose wrist bends too far beyond this.
export const STOP = { lean: 8, aside: .37, ahead: .17, heel: 13, trunk: 13, hip: .045, fore: .115, tip: 3, bar: 7, elbows: [.42, .25] };
// The pedal under the foot that stays: a little before the lowest point while the
// bicycle stands, and ready ahead of the top for the first push.
export const LOW = 165 * degree, READY = 58 * degree;
// The turn of a foot on its pedal through the stroke, in the saddle and out of it.
const seatedFoot = phase => (-15 - 3 * Math.cos(phase) + 10 * Math.sin(phase)) * degree;
export const standingFoot = phase => (-22 - 4 * Math.cos(phase) + 10 * Math.sin(phase)) * degree;
// The fists turn on the grips as the trunk comes up, so that the wrists stay straight:
// in the saddle, out of it, on the brakes and at a stop.
export const FIST = { ride: .55, stand: .3, brake: .32, stop: .12 };
export const phaseOf = (side, angle) => angle + (side === 'left' ? 0 : Math.PI);

// The ground below the crank axle, and the way the bicycle points.
export function groundAt({ read, ahead, lift }, t) {
  const yaw = read.turn(t);
  return { position: v(read.x(t) - Math.sin(yaw) * ahead, lift, read.z(t) + Math.cos(yaw) * ahead), quaternion: face(yaw) };
}
export const pedalOf = ({ bike }, side, angle) => { const phase = phaseOf(side, angle); return v(sign(side) * bike.pedalOffset, bike.crankLength * Math.cos(phase), bike.crankLength * Math.sin(phase)); };
export const ankleOn = (plan, side, angle, pitch) => pedalOf(plan, side, angle).sub(plan.soles[side].clone().applyAxisAngle(X, -pitch));
// The foot on the road rests on its ball, with the toes flat and the heel a little
// up. It rolls about the joint behind the toes.
export function groundFoot({ rig, soles }, { side, ball, yaw }, heel = STOP.heel) {
  const pitch = -heel * degree, joint = rig[side].ball;
  return { ankle: ball.clone().add(v(0, joint.y - soles[side].y, 0)).sub(joint.clone().applyAxisAngle(X, -pitch).applyQuaternion(face(yaw))), pitch, yaw, toeBend: -pitch };
}

// Bicycle, hips and trunk at a moment, before anything is posed.
function frameAt(plan, t) {
  const { bike, joints, read, L, axle, rig } = plan, { position, quaternion: heading } = groundAt(plan, t);
  const angle = read.crank(t), speed = read.speed(t), fall = plan.falling(t), up = plan.up(t);
  const rest = plan.rest.find((r, i) => t < (plan.rest[i + 1]?.brake ?? Infinity) && t >= r.brake), k = rest?.k ?? 1;
  const between = (a, b, c, d) => rest ? ramp(t, rest.at + a, rest.at + b) * (1 - ramp(t, rest.go + c, rest.go + d)) : 0;
  // Off the saddle to the front, then down; up again first and back.
  const fore = between(-1.35, -.45, .35, 1.5), down = between(-1, -.05, .1, 1), tilted = between(-.6, .05, -.15, .75), stopped = between(.1, .8, -.7, -.05);
  // The bicycle leans about the middle of its tyres.
  const slow = Math.exp(-speed / .9) * ramp(speed, 0, .5), sway = up * STAND.sway * degree * Math.sin(angle);
  const roll = fall + sway - k * STOP.lean * degree * tilted + .016 * slow * Math.sin(5.1 * t);
  const steer = barAngle(joints, Math.atan((bike.front.z - bike.rear.z) * read.curve(t)) - .05 * slow * Math.sin(5.1 * t + .9) + .16 * sway) - k * STOP.bar * degree * stopped;
  const cycle = bicycleAt(plan, { position, heading, roll, steer }), body = tipped(plan, position, heading, fall);
  // The hips on the saddle, above the pedals or over the top tube.
  const hip = plan.hip.clone().lerp(v(STAND.shift * L * Math.sin(angle), plan.high + STAND.bob * L * Math.cos(2 * angle) - axle, STAND.ahead * L), up);
  if (rest) { hip.z = mix(hip.z, STOP.fore * L, fore); hip.x = mix(hip.x, k * STOP.hip * L, tilted); hip.y = mix(hip.y, rest.high - axle, down) + .025 * L * fore * (1 - down) - (rest.low?.(t - rest.from) ?? 0); }
  const lean = mix(mix(plan.lean + .009 * Math.cos(2 * angle), STAND.lean * degree, up), STOP.trunk * degree, fore), list = STAND.tip * degree * Math.cos(angle) * up + .015 * Math.sin(angle) * (1 - up) * (1 - fore) - k * STOP.tip * degree * down;
  const turn = body.q.clone().multiply(rotation(Z, list)).multiply(rotation(X, mix(.7, .55, Math.max(up, fore)) * lean)), center = body.at(hip), middle = rig.left.offset.clone().lerp(rig.right.offset, .5);
  return { t, position, heading, angle, speed, fall, up, rest, k, fore, down, cycle, body, roll, steer, lean, list, turn, center, hips: side => rig[side].offset.clone().sub(middle).applyQuaternion(turn).add(center) };
}

// A foot on its pedal, with `up` from 0 in the saddle to 1 out of it.
export function pedalFoot(plan, { angle, cycle, roll, yaw, hip, knees, up = 0 }, side) {
  const leg = plan.rig[side], phase = phaseOf(side, angle), foot = { hip, yaw, toeBend: 0, lay: rotation(Z, roll), pitch: mix(seatedFoot(phase), standingFoot(phase), up) };
  // The heel comes up further where the ankle would fold too sharply.
  for (let pass = 0; pass < 5; pass++) {
    foot.ankle = cycle.at(ankleOn(plan, side, angle, foot.pitch));
    const { knee } = legGeometry(leg, foot, knees), bend = foot.ankle.clone().sub(knee).angleTo(leg.ball.clone().applyAxisAngle(X, -foot.pitch).applyQuaternion(cycle.q));
    if (bend <= 97 * degree) break;
    foot.pitch -= bend - 97 * degree;
  }
  return foot;
}
// How far the knees point out, in and out of the saddle.
export const KNEES = [.16, .27];

// One leg at that moment, with its foot on the pedal, on the ground or between them.
// `off` is 0 on the pedal and 1 on the ground.
function footAt(plan, { t, angle, up, down, rest, cycle, roll, heading, hips }, side) {
  const s = sign(side), yaw = plan.read.turn(t), knees = yaw - s * mix(mix(...KNEES, up), .3, down);
  const off = rest?.side === side ? ramp(t, rest.off, rest.on) * (1 - ramp(t, rest.leave, rest.back)) : 0, foot = pedalFoot(plan, { angle, cycle, roll, yaw, hip: hips(side), knees, up }, side);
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
export function lowering(plan, rest) {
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

// Everything that such a pose takes, worked out from the plan alone.
export function rideMoment(plan, seconds) {
  const { rig, bike, joints, read } = plan, t = clamp(seconds, 0, plan.duration), frame = frameAt(plan, t), { rest, k, angle, fall, up, fore, cycle, body, steer, lean, list, turn, center } = frame;
  // The chest stays over the hips, and the head level, looking where the way goes.
  const glance = rest && rest.go - rest.at > 2.6 ? Math.sin(TAU * ramp(t, rest.at + .5, Math.min(rest.go - .5, rest.at + 4))) * 24 * degree * -k : 0;
  const showing = plan.signals.find(s => t > s.from && t < s.time);
  const gaze = clamp(1.5 * fall, -.5, .5) + glance + (showing ? lookBack(t, showing) : 0);
  const chest = body.q.clone().multiply(rotation(Z, -.3 * list)).multiply(rotation(X, lean));
  const head = body.q.clone().multiply(rotation(Z, -.65 * fall)).multiply(rotation(Y, -gaze)).multiply(rotation(X, mix(.24 * lean, 0, fore)));
  const pedals = {}, feet = {}, fists = {}, pedalPitch = {};
  let down = 0;
  for (const side of sides) {
    const { foot, knees, off, pedal } = footAt(plan, frame, side), leg = rig[side];
    if (foot.hip.distanceTo(foot.ankle) > leg.a + leg.b) throw RangeError(off ? 'Ground beyond leg reach' : 'Pedal beyond leg reach');
    feet[side] = Object.assign(foot, { knees }); pedals[side] = pedalOf(plan, side, angle); pedalPitch[side] = pedal;
    if (off === 1) down = 1;
  }
  // On the brakes from the first slowing of the wheels to the first push.
  const braking = rest ? ramp(t, rest.brake, rest.brake + .55) * (1 - ramp(t, rest.go - .35, rest.go + .1)) : 0;
  let brake = 0;
  const bar = barTurn(plan, cycle.q, steer);
  for (const side of sides) {
    const grip = cycle.at(steered(joints, bike.grips[side], steer)), pole = grip.clone().add(v(sign(side) * mix(.17, STOP.elbows[rest?.side === side ? 0 : 1], fore), -.08, -.4).applyQuaternion(body.q));
    const { values, lever } = plan.brakes?.[side].at(braking, fore) ?? { values: plan.fits[side].values, lever: 0 };
    fists[side] = { center: grip, turn: bar.clone().multiply(rotation(X, mix(mix(mix(FIST.ride, FIST.stand, up), FIST.brake, braking), FIST.stop, fore))), pole, values };
    const out = showing?.side === side ? armOut(t, showing) : 0;
    if (out) fists[side].lift = shoulder => ({ ...plan.signal[side](out, fists[side], shoulder, body.q), contacts: [] });
    brake = lever;
  }
  return { time: t, cycle, steer, angle, wheelAngle: read.way(t) / bike.wheelRadius, lean: frame.roll, speed: frame.speed, brake, center, turn, chest, head, pedals, pedalPitch, feet, fists, down };
}
