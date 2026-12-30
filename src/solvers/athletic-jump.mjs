// Leaving the ground and coming back to it. The legs push the centre of mass up,
// it falls at g while both feet are off the floor, and ankles, knees and hips
// give way until it rests. Sources: docs/terrain-athletic.md.
import { Quaternion } from 'three';
import { clamp, degree, smooth } from './footstep-plan.mjs';
import { REST, armKeys, createBody, mirrorFrame, mix, track } from './athletic-body.mjs';
import { EARTH_GRAVITY, weightOf } from '../shared/gravity.mjs';
import { finite, handSide, known } from './vectors.mjs';

// The only curve from a place, a speed and an acceleration to another in time T.
export function quintic([p, v, a], [q, w, b], T) {
  const c = a / 2, D = q - p - v * T - c * T * T, V = (w - v - a * T) * T, A = (b - a) * T * T;
  const k3 = 10 * D - 4 * V + A / 2, k4 = -15 * D + 7 * V - A, k5 = 6 * D - 3 * V + A / 2;
  return t => { const u = t / T; return p + v * t + c * t * t + u * u * u * (k3 + u * (k4 + u * k5)); };
}
const HEEL = { off: 52, on: 24 };
const ground = { left: { x: .115, z: .035, out: 9 }, right: { x: -.115, z: 0, out: 11 } };
const landed = { left: { x: .14, z: .05, out: 11 }, right: { x: -.135, z: 0, out: 13 } };

// A jump off both feet with a countermovement. `height` is how far the centre of
// mass rises after take-off, `distance` how far ahead the feet land, both in
// metres. Weaker gravity lets the same legs jump higher. With `terrain` the landing is wherever the ground is there: a hop off a kerb or onto a box.
export function createJump(human, options = {}) {
  known(options, ['height', 'distance', 'tuck', 'position', 'yaw', 'terrain'], 'A jump');
  const { height = .28, distance = 0, tuck = .35, position, yaw = 0, terrain } = options;
  const g = weightOf(human), light = Math.max(1, EARTH_GRAVITY / g), most = .7 * light;
  if (!g) throw new RangeError('A jump needs gravity that brings the figure back to the floor');
  if (!(finite(height, 'height') >= .03 && height <= most)) throw new RangeError('Expected a jump height from 0.03 to ' + +most.toFixed(2) + ' m');
  if (!(Math.abs(finite(distance, 'distance')) <= 2)) throw new RangeError('Expected a jump distance of at most 2 m');
  if (!(finite(tuck, 'tuck') >= 0 && tuck <= 1)) throw new RangeError('Expected a tuck from 0 to 1');
  const body = createBody(human, { position, yaw, terrain }), { L } = body, far = distance / L, hard = clamp(height / .35);
  const feet = (marks, shift, more) => Object.fromEntries(Object.entries(marks).map(([side, mark]) => [side, { place: body.placeOf(side, { from: { ...mark, z: mark.z + shift } }), ...more }]));
  const still = { upper: REST.upper, fore: REST.fore, roll: REST.roll };
  const up = { upper: [.3, .24, .95], fore: [.05, .72, .9], roll: -15, shrug: 5 };

  // Measure the four poses the body passes through on the ground.
  const read = frame => body.pose({ fingers: {}, ...frame });
  const arm = key => { const at = armKeys([[0, key]]); return { left: at(0), right: at(0) }; };
  const stand = read({ pelvis: [0, 2, 0], chest: [0, 3, 0], head: [0, 2, 0], mass: [0, .05], dip: .004, feet: feet(ground, 0), arms: arm(still) });
  const drift = clamp(.2 * far, -.14, .2);
  const offAt = { pelvis: [0, 3 + 14 * far, 0], chest: [0, 1 + 13 * far, 0] };
  const off = read({ ...offAt, head: [0, -6, 0], mass: [0, .17 + drift], dip: .004, feet: feet(ground, 0, { heel: HEEL.off }), arms: arm(up) });
  const behind = clamp(.13 * far, -.1, .13), arrive = { upper: [.5, -.5, .75], fore: [.3, .02, 1], roll: -30 };
  const onAt = { pelvis: [0, 12, 0], chest: [0, 13, 0] };
  const on = read({ ...onAt, head: [0, 10, 0], mass: [0, far + .1 - behind], dip: .035, feet: feet(landed, far, { heel: HEEL.on }), arms: arm(arrive) });
  const rest = read({ pelvis: [0, 2, 0], chest: [0, 3, 0], head: [0, 2, 0], mass: [0, far + .05], dip: .004, feet: feet(landed, far), arms: arm(still) });

  const speed = Math.sqrt(2 * g * height), top = off.mass.y + height, fall = top - on.mass.y;
  if (fall < .02) throw new RangeError('The jump does not reach the ground it should land on. Raise `height`');
  const hit = Math.sqrt(2 * g * fall), flight = (speed + hit) / g;
  const depth = L * (.15 + .17 * hard), low = stand.mass.y - depth, sink = L * clamp(.09 + .075 * hit, .12, .42), deep = rest.mass.y - Math.max(.06 * L, sink - (on.mass.y - rest.mass.y));
  const push = (off.mass.y - low) / (.52 * speed), dip = (.42 + .2 * hard) * Math.sqrt(light), absorb = (on.mass.y - deep) / (.5 * hit), rise = .7 + .55 * (rest.mass.y - deep) / (.3 * L);
  const t0 = .12, t1 = t0 + dip, t2 = t1 + push, t3 = t2 + flight, t4 = t3 + absorb, t5 = t4 + rise, duration = t5 + .25;
  const force = speed / push * 1.35, catching = .6 * hit / absorb;
  const high = [quintic([stand.mass.y, 0, 0], [low, 0, force], dip), quintic([low, 0, force], [off.mass.y, speed, -g], push),
    t => off.mass.y + speed * t - g * t * t / 2, quintic([on.mass.y, -hit, -g], [deep, 0, catching], absorb), quintic([deep, 0, catching], [rest.mass.y, 0, 0], rise)];
  const over = (on.mass.clone().sub(off.mass)).applyQuaternion(body.facing.clone().invert()).z / L / flight, z = [.05, .055, .17 + drift, far + .1 - behind, far + .065, far + .05];
  const ahead = [quintic([z[0], 0, 0], [z[1], 0, 0], dip), quintic([z[1], 0, 0], [z[2], over, 0], push), t => z[2] + over * t, quintic([z[3], over, 0], [z[4], 0, 0], absorb), quintic([z[4], 0, 0], [z[5], 0, 0], rise)];
  const legs = [t0, t1, t2, t3, t4];
  const phase = t => { let i = 0; while (i < 4 && t >= legs[i + 1]) i++; return [i, clamp(t - legs[i], 0, [dip, push, flight, absorb, rise][i])]; };

  const apex = t2 + flight * .52, bow = 26 + 14 * hard, give = clamp(8 + 9 * hit, 18, 48), last = t4 + .92 * rise;
  const pelvis = track([[t0, 2], [t1, .8 * bow], [t1 + .55 * push, .5 * bow], [t2, offAt.pelvis[1]], [apex, 9 + 10 * tuck], [t3, onAt.pelvis[1]], [t4 + .03, .75 * give], [t4 + .45 * rise, .2 * give], [last, 2]]);
  const chest = track([[t0, 3], [t1, 1.15 * bow], [t1 + .55 * push, .72 * bow], [t2, offAt.chest[1]], [apex, 8 + 10 * tuck], [t3, onAt.chest[1]], [t4 + .05, give], [t4 + .45 * rise, .3 * give], [last, 3]]);
  const head = track([[t0, 2], [t1, .3 * bow], [t2, -6], [apex, 6], [t3, 10], [t4 + .05, .45 * give], [last, 2]]);
  const arms = armKeys([[t0, still], [t1 - .2 * dip, { upper: [.24, -.72, -.62], fore: [.2, -.95, -.25], roll: -12 }], [t1 + .43 * push, { upper: [.2, -1, .16], fore: [.12, -.85, .5], roll: -10 }],
    [t2, up], [apex, { upper: [.42, .1, 1], fore: [.16, .5, .9], roll: -22, shrug: 3 }], [t3, arrive], [t4 + .02, { upper: [.44, -.9, .3], fore: [.28, -.35, .95], roll: -25 }],
    [t4 + .5 * rise, { upper: [.26, -1, -.12], fore: [.16, -.85, .5] }], [last, still]]);
  // Hips and knees open first, the heels leave the ground last.
  const heel = track([[t2 - .4 * push, 0], [t2 - .18 * push, .3 * HEEL.off], [t2 - .07 * push, .68 * HEEL.off], [t2, HEEL.off]]), flat = track([[t3, HEEL.on], [t3 + Math.min(.6 * absorb, .13), 0]]);
  const free = Object.fromEntries(['left', 'right'].map((side, i) => {
    const a = body.measureHanging(side, off.feet[side]), b = body.measureHanging(side, on.feet[side]), fold = 1 - (.05 + .3 * tuck) * Math.min(1, flight / .42);
    const keys = ['reach', 'ahead', 'out', 'heel', 'turn', 'toe'];
    const tucked = { reach: fold * (i ? 1 : .985), ahead: 5 + 13 * tuck, out: (a.out + b.out) / 2 + 1, heel: 34 + 6 * tuck, turn: 10, toe: 4 };
    const at = track([[t2, a], [t2 + .5 * flight, tucked], [t3, b]].map(([t, v]) => [t, keys.map(key => v[key])]));
    const level = new Quaternion(), from = off.feet[side].lay ?? level, to = on.feet[side].lay ?? level;
    return [side, t => ({ ...Object.fromEntries(at(t).map((v, k) => [keys[k], v])), lay: from.clone().slerp(to, smooth((t - t2) / flight)) })];
  }));

  function frameAt(t) {
    const [i, s] = phase(t), air = i === 2;
    const frame = { pelvis: [0, pelvis(t), 0], chest: [0, chest(t), 0], head: [0, head(t), 0], mass: [0, ahead[i](s)], arms: { left: arms(t), right: arms(t - .012) } };
    if (t > t0 && t < t5) frame.high = high[i](s); else frame.dip = .004;
    frame.feet = air ? { left: free.left(t), right: free.right(t) } : i < 2 ? feet(ground, 0, { heel: heel(t) }) : feet(landed, far, { heel: flat(t), load: smooth((t - t3 + .03) / .1) });
    const open = smooth((t - t2) / .15) * (1 - smooth((t - t4) / .3));
    frame.fingers = Object.fromEntries(['left', 'right'].map(side => [side, { rest: 1 - .45 * open, open: .45 * open }]));
    return frame;
  }
  const drop = stand.feet.right.ankle.y - rest.feet.right.ankle.y;
  let disposed = false;
  function sample(seconds) {
    if (disposed || human.disposed) throw new Error('The jump is disposed');
    const t = clamp(finite(seconds, 'seconds'), 0, duration), state = body.pose(frameAt(t));
    // Eyes on the place to land, then ahead again.
    const seen = smooth((t - t0) / .3) * (1 - smooth((t - t4) / .4)) * Math.min(1, Math.abs(far) + 2 * Math.abs(drop));
    body.finish({ target: body.local(0, mix(1.7, -drop / L, seen), far + mix(4, .6, seen)).toArray(), weight: 1 });
    return { ...state, time: t, airborne: t > t2 && t < t3, phase: t < t0 ? 'ready' : ['dip', 'push', 'flight', 'absorb', 'rise'][phase(t)[0]] };
  }
  return { sample, duration, takeoff: t2, touchdown: t3, deepest: t4, height, speed, impact: hit, drop, dispose() { disposed = true; } };
}

// Down from a kerb, a step or a ledge, one foot first: the leg that stays up
// bends, the other reaches down with the ball of the foot and takes the weight
// with a soft knee, then the first one follows.
export function createStepDown(human, options = {}) {
  known(options, ['distance', 'lead', 'position', 'yaw', 'terrain'], 'A step down');
  const { distance = .5, lead = 'left', position, yaw = 0, terrain } = options;
  handSide(lead);
  if (!(finite(distance, 'distance') >= .3 && distance <= .8)) throw new RangeError('Expected a step from 0.3 to 0.8 m');
  const body = createBody(human, { position, yaw, terrain }), { L } = body, far = distance / L, mirror = lead === 'right', trail = mirror ? 'left' : 'right';
  const face = ({ x, ...mark }) => ({ ...mark, x: mirror ? -x : x });
  const from = { left: { x: .105, z: .02, out: 8 }, right: { x: -.105, z: 0, out: 8 } }, to = { left: { x: .1, z: far + .02, out: 7 }, right: { x: -.11, z: far, out: 9 } };
  const drop = body.placeOf(lead, { from: face(from.left) }).rest.height - body.placeOf(lead, { from: face(to.left) }).rest.height;
  if (drop > .45 * L) throw new RangeError('That is ' + drop.toFixed(2) + ' m down. Expected at most 0.45 leg lengths for a step. Hop with createJump');
  if (drop < -.05) throw new RangeError('The ground rises there. A step down needs lower ground ahead');
  const deep = clamp(drop / .3), slow = 1 + .35 * deep, k = t => t * slow, duration = k(2.35);
  const T = Object.fromEntries(Object.entries({ off: .38, on: .92, flat: 1.06, follow: 1.12, join: 1.68, end: 2.1 }).map(([name, t]) => [name, k(t)]));
  const ease = (t, a, b) => { const s = clamp((t - a) / (b - a)); return s * s * s * (10 + s * (6 * s - 15)); };
  const curves = Object.fromEntries(Object.entries({
    mass: [[k(.05), [0, .05]], [T.off, [-.085, .06]], [k(.68), [-.075, .16]], [T.on, [.01, far - .2]], [k(1.2), [.085, far + .03]], [k(1.45), [.08, far + .06]], [T.end, [0, far + .055]]],
    dip: [[k(.1), .004], [T.off, .012], [k(.7), .03 + .03 * deep], [T.on, .02], [k(1.12), .055 + .055 * deep], [k(1.5), .02], [T.end, .004]],
    pelvis: [[k(.1), [0, 2, 0]], [T.off, [1, 3, -2]], [k(.75), [-7, 7, 4]], [T.on, [-8, 8, 4]], [k(1.15), [-3, 9, 2]], [k(1.45), [3, 4, 1]], [T.end, [0, 2, 0]]],
    chest: [[k(.1), [0, 3, 0]], [T.off, [0, 4, -2]], [k(.75), [4, 9, -2]], [T.on, [5, 10, -1]], [k(1.15), [2, 13, 1]], [k(1.5), [-2, 6, 0]], [T.end, [0, 3, 0]]],
    head: [[k(.1), [0, 3, 0]], [k(.3), [0, 13, 0]], [T.on, [0, 16, 0]], [k(1.35), [0, 6, 0]], [T.end, [0, 2, 0]]],
    toe: [[k(.2), 0], [T.off + .06, 16], [k(.62), 4], [T.on - .1, 20 + 8 * deep], [T.on, 18 + 8 * deep], [T.flat + .03, 0]],
    heel: [[k(.58), 0], [T.on - .06, 32 + 16 * deep], [T.follow, 44], [k(1.36), 40], [T.join - .12, 16], [T.join + .04, 0]],
  }).map(([name, keys]) => [name, track(keys)]));
  const near = armKeys([[k(.1), REST], [k(.6), { upper: [.3, -1, -.18], fore: [.24, -.8, .4], roll: 0 }], [T.on, { upper: [.42, -.9, -.12], fore: [.36, -.55, .7], roll: -10 }], [k(1.4), { upper: [.22, -1, .1], fore: [.12, -.8, .5] }], [T.end, REST]]);
  const wide = armKeys([[k(.1), REST], [k(.6), { upper: [.38, -.95, .1], fore: [.34, -.6, .65], roll: -10 }], [T.on, { upper: [.48, -.85, .3], fore: [.36, -.4, .85], roll: -15 }], [k(1.4), { upper: [.24, -1, -.12], fore: [.18, -.85, .4] }], [T.end, REST]]);
  function frameAt(t) {
    const s = ease(t, T.off, T.on - .06), h = ease(t, mix(T.off, T.on, .34), T.on), s2 = ease(t, T.follow, T.join - .06), h2 = ease(t, mix(T.follow, T.join, .3), T.join);
    const feet = {
      left: { from: from.left, to: to.left, s, h, lift: .05 * Math.sin(Math.PI * clamp((t - T.off) / (T.on - T.off))) ** 2, heel: curves.toe(t), load: t < T.on - .02 ? t < T.off ? 1 : 0 : smooth((t - T.on + .02) / .16) },
      right: { from: from.right, to: to.right, s: s2, h: h2, lift: .075 * Math.sin(Math.PI * clamp((t - T.follow) / (T.join - T.follow))) ** 2, heel: curves.heel(t), load: t < T.join - .02 ? t < T.follow ? 1 : 0 : smooth((t - T.join + .02) / .16) },
    };
    const frame = { mass: curves.mass(t), dip: curves.dip(t), pelvis: curves.pelvis(t), chest: curves.chest(t), head: curves.head(t), feet, arms: { left: near(t), right: wide(t) }, fingers: {} };
    const whole = mirror ? mirrorFrame(frame) : frame;
    for (const foot of Object.values(whole.feet)) for (const end of ['from', 'to']) foot[end] = face(foot[end]);
    for (const side of ['left', 'right']) whole.feet[side].place = body.placeOf(side, whole.feet[side]);
    return whole;
  }
  let disposed = false;
  return { duration, contact: T.on, drop, lead, trail, dispose() { disposed = true; }, sample(seconds) {
    if (disposed || human.disposed) throw new Error('The step is disposed');
    const t = clamp(finite(seconds, 'seconds'), 0, duration), state = body.pose(frameAt(t));
    const down = smooth((t - k(.1)) / .2) * (1 - smooth((t - k(1.1)) / .3));
    body.finish({ target: body.local(0, mix(1.7, 0, down), far + mix(4, .25, down)).toArray(), weight: 1 });
    return { ...state, time: t };
  } };
}
