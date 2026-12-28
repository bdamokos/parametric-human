// Takes a thing on wheels up a kerb: roll up to it, tip the casters clear, walk
// on, let them down and bring the big wheels up. A heavy thing takes a foot on
// the lever to tip it, a light one only the hands.
// Metres, newtons, seconds, radians. Method and sources: docs/pushing.md.
import { Vector3 } from 'three';
import { readAid } from '../shared/aids.mjs';
import { clamp, degree, smooth } from './footstep-plan.mjs';
import { measureLegLength } from './footstep-pose.mjs';
import { poseLeg, rigFor, sides } from './locomotion-rig.mjs';
import { EARTH_GRAVITY, floorGravity, resolveGravity } from './gravity.mjs';
import { centreOfMass, readPusher } from './push-force.mjs';
import { planPush, takeHold } from './push-plan.mjs';

const FOOT = { lift: .15, on: .8, press: .85, tipped: 1.75, off: 1.95, down: 2.55, end: 2.7 };
// The 23 kg that the NIOSH lifting equation allows in the best posture.
const LIFT = 23 * EARTH_GRAVITY;

// Forces in the two moments that decide it: tipping, and lifting the big
// wheels up with the casters already on the kerb. Quasi-static, so a run-up
// makes it easier. Margins as in `assessPush`.
export function assessKerb({ thing: given, load, height = .1, legLength = .82, pusher: person, gravity, yaw = 0 }) {
  const { vector } = resolveGravity(gravity), down = floorGravity(vector), along = vector.z * Math.cos(yaw) - vector.x * Math.sin(yaw);
  const thing = readAid(given, 'handles', 'lever'), pusher = readPusher(legLength, person, down), { handles, lever, wheels: { fixed, casters } } = thing;
  if (!casters) throw RangeError(thing.label + ' has no casters to lift over a kerb');
  if (!(height > 0 && height < .9 * fixed.r)) throw RangeError('Expected a kerb lower than the axle');
  load ??= thing.payload;
  const mass = thing.mass + load, weight = mass * down, com = centreOfMass(thing, load), base = casters.z - fixed.z;
  const moment = Math.max(0, weight * (com[2] - fixed.z) + mass * along * (com[1] - fixed.r)), arm = Math.hypot(handles.y - fixed.r, handles.z - fixed.z), step = fixed.z - lever.z;
  // A light thing tips by the hands alone. For more, the foot can put about
  // half the body weight on the lever.
  const foot = moment / arm < .15 * pusher.weight * pusher.strength ? 0 : Math.min(.5 * pusher.weight, moment / step), pull = Math.max(0, moment - foot * step) / arm;
  const front = casters.z - casters.trail, lift = weight * (front - com[2]) / (front - handles.z);
  return { tip: Math.asin(clamp((height + .03) / base, 0, .5)) / degree, moment, foot, pull, lift,
    margins: { pull: pusher.weight ? 1 - pull / (.35 * pusher.weight * pusher.strength) : pull ? -Infinity : 1, lift: 1 - lift / (LIFT * pusher.strength) } };
}

// How much closer than usual someone has to stand for the foot to reach the
// lever and stay on it while the weight goes back, as far as the toes allow.
function tooFar(common, apart) {
  const { thing, stand, L } = takeHold(common), { lever, wheels: { fixed }, solid } = thing, { left: leg } = rigFor(common.skeleton);
  const rise = L + leg.height - lever.y - leg.height - .014, far = Math.sqrt(Math.max(.01, (.94 * (leg.a + leg.b)) ** 2 - rise * rise)) + leg.ball.z - .09;
  const toes = Math.max(0, ...solid.filter(([a]) => a[1] < .25).map(([a]) => fixed.z - a[2])) + .2 * L / .82;
  return Math.max(0, Math.min(stand.behind + apart - (fixed.z - lever.z) - far, stand.behind + apart - toes));
}

const at = (list, d) => ({ x: list[0][0] + d * list.dir[0], z: list[0][1] + d * list.dir[1] });

// `kerb` is { height, distance }: how high, and how far from the start of the
// fixed axle along a straight route. Reads like any other push plan.
export function planKerb({ skeleton, thing: given, load, start = [0, 0], yaw = 0, kerb: { height = .1, distance = 2.5 } = {}, beyond = 2.5,
  foot = 'right', pusher, hands, gravity, ...rest }) {
  const thing = readAid(given, 'handles', 'lever'), { seat, contacts, wheels: { fixed, casters } } = thing, need = assessKerb({ thing, load, height, legLength: measureLegLength(skeleton), pusher, gravity, yaw });
  if (hands && hands !== 'both') throw RangeError('Tipping up a kerb takes both hands');
  if (!sides.includes(foot)) throw RangeError('Expected foot left or right');
  const route = Object.assign([start], { dir: [-Math.sin(yaw), Math.cos(yaw)] });
  const ground = (x, z) => (x - start[0]) * route.dir[0] + (z - start[1]) * route.dir[1] >= distance ? height : 0;
  // Stop with the casters, or the feet of the passenger, just short of it.
  const nose = Math.max(casters.z - casters.trail + casters.r, seat && !seat.facing && load > 0 && contacts.feet?.left[1] < height + .03 ? contacts.feet.left[2] + .17 : 0);
  const stop = distance - (nose - fixed.z) - .05, hold = need.tip * degree;
  if (!(stop > .6)) throw RangeError('Start further from the kerb: the thing needs ' + (distance - stop + .6).toFixed(2) + ' m');
  // Casters come down once they are over the top.
  const over = distance - (casters.z - casters.trail - fixed.z) + .05 - stop;
  const tip = s => hold * (1 - smooth((s - over) / .16)), common = { skeleton, thing, load, pusher, gravity, ground, ...rest };
  const point = d => { const p = at(route, d); return [p.x, p.z]; };
  const up = distance - stop, room = seat && load > 0 ? 1 : 0, gap = .07 * room - (need.foot ? tooFar(common, .07 * room) : 0),
    approach = planPush({ ...common, route: [point(0), point(stop)], apart: s => gap * smooth((s - stop + .7) / .6) });
  // It rolls on from where it really came to rest.
  const begin = approach.duration + .3, again = begin + FOOT.end, halt = approach.read.position(begin);
  const climb = planPush({ ...common, route: [point(halt), point(distance + beyond)], tip, carry: .1,
    slow: s => s < up + .05 ? .34 : Infinity, apart: s => .07 * room + (gap - .07 * room + halt - stop) * (1 - smooth(s / .4)) + (.13 + .05 * room) * smooth(s / .3) - (.13 + .12 * room) * smooth((s - up - .5) / .5) });
  const crossing = s => { let t = 0; while (t < climb.duration && climb.read.position(t) < s) t += .02; return again + t; };
  return { ...climb, parts: [approach, climb], begin, again, foot, hold, need, ground, length: halt, duration: again + climb.duration,
    // What the passenger sees coming, for `rideAlong`.
    brace: [begin + FOOT.press, crossing(over + .1), crossing(distance - stop - Math.sqrt(2 * fixed.r * height - height * height))] };
}

// Which part of the plan runs at time t, and how far the tipping has come.
export function kerbMoment(plan, t) {
  const { parts: [approach, climb], begin, again, hold, length } = plan;
  if (t >= again) return { part: climb, time: t - again, from: length };
  if (t <= begin) return { part: approach, time: t, from: 0 };
  const u = t - begin;
  return { part: approach, time: begin, from: 0, foot: u, tip: hold * smooth((u - FOOT.press) / (FOOT.tipped - FOOT.press)) };
}

// Pull of the hands while the foot is on the lever.
export const tippingPull = (plan, u) => -plan.need.pull * smooth((u - FOOT.press + .55) / .75) * (1 - smooth((u - FOOT.tipped + .35) / .5));

// Puts one foot on the lever, over the weight of the other leg, if it takes one.
export function pressLever(skeleton, plan, body, object, u) {
  if (!plan.need.foot) return;
  const rig = rigFor(skeleton), leg = rig[plan.foot], foot = body.feet[plan.foot], stand = body.feet[plan.foot === 'left' ? 'right' : 'left'];
  const { lever } = plan.thing, k = plan.foot === 'left' ? 1 : -1, reach = leg.ball.z;
  const on = smooth((u - FOOT.lift) / (FOOT.on - FOOT.lift)) * (1 - smooth((u - FOOT.off) / (FOOT.down - FOOT.off)));
  const weight = smooth(u / .5) * (1 - smooth((u - FOOT.down + .15) / .3)), press = smooth((u - FOOT.press) / .3) * (1 - smooth((u - FOOT.tipped) / .2));
  const target = new Vector3(k * lever.x, lever.y, lever.z).applyQuaternion(object.quaternion).add(object.position);
  // The ball of the foot on the end of the tube.
  const back = new Vector3(Math.sin(body.yaw), 0, -Math.cos(body.yaw));
  target.addScaledVector(back, reach).y += leg.height + .014;
  foot.ankle.lerp(target, on).y += .06 * Math.sin(Math.PI * on);
  foot.pitch = foot.pitch * (1 - on) - .30 * Math.sin(Math.PI * on) + .06 * on - .1 * press;
  foot.toeBend = 0;
  const shift = stand.ankle.clone().sub(body.pelvis).setY(0).multiplyScalar(.5 * weight);
  // The weight goes back against the pull.
  shift.addScaledVector(back, .02 * press + .07 * smooth((u - FOOT.press) / .7) * (1 - smooth((u - FOOT.off) / (FOOT.end - FOOT.off)))).y = -.012 * weight;
  body.pelvis.add(shift);
  const pelvis = rig.pelvis.b;
  pelvis.position.copy(pelvis.parent.worldToLocal(body.pelvis.clone()));
  pelvis.updateWorldMatrix(true, true);
  for (const side of sides) {
    rig[side].hip.b.getWorldPosition(body.feet[side].hip);
    poseLeg(rig[side], body.feet[side], body.yaw);
  }
  foot.planted = on < .02;
}
