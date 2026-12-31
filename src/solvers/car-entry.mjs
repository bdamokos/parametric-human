// Into a car and out of it: the inner leg over the sill, the head under the roof
// rail, the hips onto the seat, the outer leg after them and the door shut. Or
// down onto the seat first and then round with both legs. All in the frame of the
// car, with a function of time. Metres, seconds, degrees. Method: docs/vehicles.md.
import { Quaternion, Vector3 } from 'three';
import { HANDSHAPES } from '../shared/hand-library.mjs';
import { anglesOf } from '../shared/hand-model.mjs';
import { expectNumbers, expectOptions } from '../shared/options.mjs';
import { onDoor } from '../shared/vehicle.mjs';
import { barTurn, fitBar, onBar } from './bar-grip.mjs';
import { bodyCapsules } from './body-capsules.mjs';
import { elbowAt } from './car-hands.mjs';
import { at, clamp, degree, dressUp, feetFor, hipsAt, legsTo, mix, placeFeet, sides, sign, smooth, takeAlong, vec } from './car-seat.mjs';
import { rod } from './control-grip.mjs';
import { solveHandChain } from './hand-ik.mjs';
import { face } from './locomotion-rig.mjs';
import { outermost } from './seatbelt.mjs';

const X = new Vector3(1, 0, 0);
// How far a hand strays from the straight way: from a thigh below the face, or else over things.
const AHEAD = new Vector3(0, -.05, .08), OVER = new Vector3(0, .05, -.05);

// A smooth curve through [time, value] pairs, or [time, [x, y, z]], that stands
// still at both ends and never swings past a key.
function through(keys) {
  const size = Array.isArray(keys[0][1]) ? keys[0][1].length : 0, read = (i, c) => size ? keys[i][1][c] : keys[i][1], n = keys.length;
  const slope = (i, c) => {
    if (!i || i === n - 1) return 0;
    const a = (read(i, c) - read(i - 1, c)) / (keys[i][0] - keys[i - 1][0]), b = (read(i + 1, c) - read(i, c)) / (keys[i + 1][0] - keys[i][0]);
    return a * b <= 0 ? 0 : 2 * a * b / (a + b);
  };
  const slopes = keys.map((_, i) => Array.from({ length: size || 1 }, (_, c) => slope(i, c)));
  const one = (t, c) => {
    if (t <= keys[0][0]) return read(0, c);
    const i = keys.findIndex(([s]) => s >= t);
    if (i < 0) return read(n - 1, c);
    const h = keys[i][0] - keys[i - 1][0], u = (t - keys[i - 1][0]) / h, v = 1 - u;
    return v * v * (1 + 2 * u) * read(i - 1, c) + u * u * (3 - 2 * u) * read(i, c) + u * v * v * h * slopes[i - 1][c] - u * u * v * h * slopes[i][c];
  };
  return t => size ? new Vector3(one(t, 0), one(t, 1), one(t, 2)) : one(t, 0);
}

// Both ways in as they go for a car driven from the left; the other side is their
// mirror image. `inner` is the leg and the arm beside the middle of the car. Times
// are shares of a middling entry, in seconds. `duck` scales what clears the roof.
function legsFirst(m, duck) {
  // Lower on the leg outside before the head travels inwards. Make room
  // with the knees and the hips before asking the back to bend further.
  const { stand, hip, sill, floor, foot } = m, x = m.ground, low = .12 * (duck - .8);
  const pelvis = through([[0, [stand.x, stand.y, stand.z]], [.45, [stand.x + .03, stand.y - .012, stand.z]], [1.06, [m.edge + .31, Math.min(.6, hip.y) - low, -.27]], [1.55, [m.edge - .2, hip.y + .015, hip.z - .12]], [2.05, [.24, hip.y + .03, hip.z + .005]], [2.45, [.012, hip.y + .004, hip.z + .004]], [3, [0, hip.y, hip.z]]]);
  const step = [.02, floor + foot, .65 * m.size];
  return {
    length: 4.5, sits: 2, passes: [.8, 2.1], pelvis,
    yaw: through([[0, 6], [.8, 2], [1.6, -4], [2.6, 0], [3, 0]]),
    spine: through([[0, 3], [.5, 8], [1.16, 28 + 12 * duck], [1.55, 22 + 7 * duck], [2, 23 * duck], [2.6, -4], [3.2, m.back.spine]]),
    tip: through([[0, 0], [.5, 3], [1.13, 12], [1.55, 6], [2, -10], [2.6, m.back.pelvis + 2], [3.2, m.back.pelvis]]),
    side: through([[0, 0], [.5, 7], [1.05, -10 * duck], [1.5, -16 * duck], [2, -18 * duck], [2.7, 0], [3, 0]]),
    duck: through([[0, 0], [.7, 0], [1.3, 1], [2.05, 1], [2.5, 0]]),
    feet: {
      inner: { ankle: through([[0, x.inner], [.4, x.inner], [.72, [x.inner[0] - .02, sill + .17, .15]], [.95, [m.edge - .04, sill + .19, .33]], [1.25, [.2, floor + foot + .12, .54]], [1.55, step], [2.25, step], [2.55, [mix(step[0], m.end.inner[0], .5), mix(step[1], m.end.inner[1], .5) + .035, mix(step[2], m.end.inner[2], .5)]], [2.8, m.end.inner]]),
        pitch: through([[0, 0], [.38, 0], [.6, -28], [.95, -6], [1.55, 0], [2.25, 0], [2.8, m.end.pitch.inner]]), yaw: through([[0, -4], [.4, -4], [1, 6], [1.5, 0], [2.8, m.end.yaw.inner]]), knee: through([[0, 4], [.7, -14], [1.5, -24], [2.2, -14], [2.8, m.end.knee.inner]]) },
      outer: { ankle: through([[0, x.outer], [1.75, x.outer], [2.02, [x.outer[0] - .03, x.outer[1] + .07, x.outer[2] + .03]], [2.3, [m.edge + .02, sill + .175, .34 * m.size]], [2.52, [m.edge - .1, sill + .185, .5 * m.size]], [2.8, [mix(.2, m.end.outer[0], .6), m.end.outer[1] + .06, m.end.outer[2] - .12]], [3.05, m.end.outer]]),
        pitch: through([[0, 0], [1, 0], [1.45, -20], [1.85, -26], [2.3, -20], [2.55, -13], [2.8, 4], [3.05, m.end.pitch.outer]]), yaw: through([[0, 6], [1.8, 6], [2.4, 14], [3.05, m.end.yaw.outer]]), knee: through([[0, 5], [1.4, 16], [2.3, 26], [3.05, m.end.knee.outer]]) },
    },
    hands: { inner: [{ to: .35, is: 'free' }, { from: 1.2, to: 2.35, is: 'rim', hour: -21 }, { from: 2.85, is: 'rim', hour: 90 }], outer: [{ to: 1.2, is: 'frame', via: { swing: .5, behind: .7, tilt: 45, early: .7 } }, { from: 1.8, to: 2.3, is: 'thigh' }, { from: 3.15, to: 3.95, is: 'pull' }, { from: 4.4, is: 'rim', hour: -90 }] },
    door: through([[0, 0], [.6, 0], [1.5, .3], [1.9, .34], [3.2, .34], [3.92, 1]]),
  };
}

function seatFirst(m, duck) {
  const { stand, hip, sill, floor, foot } = m, out = m.edge + .12 * m.size, wide = .1, low = Math.max(0, (duck - 1) / .6);
  // A part of a deep bow comes from the hips, so that the back does not double over.
  const hinge = clamp(duck - 1.15, 0, .15), bend = duck - hinge;
  const down = z => [out + .06, foot, z], step = [.1, floor + foot, .64 * m.size];
  return {
    length: 5, sits: 1.2, passes: [.4, 3.6], through: 2.7,
    pelvis: through([[0, [m.edge + .25, stand.y, hip.z + .02]], [.45, [m.edge + .19, stand.y - .1, hip.z + .02]], [1.2, [.207, hip.y + .008, Math.max(.035, hip.z - .01)]], [1.77, [.13, hip.y - .002, Math.max(.012, hip.z - .03)]], [2.13, [.011, hip.y + .002, hip.z - .08]], [2.75, [0, hip.y + .002, hip.z]], [3.2, [0, hip.y, hip.z]]]),
    // Turn the shoulders away from the rising knee. Hinge from the hips
    // through the opening, with no second fold as the foot clears the sill.
    yaw: through([[0, 84], [1.3, 83], [1.71, 72], [2.12, 42], [2.7, 12], [3.2, 0]]),
    spine: through([[0, 4], [.55, 30], [1.23, 36 * bend], [1.9, 32 * bend], [2.27, 27 * bend], [2.56, 23], [3.3 + .3 * low, m.back.spine]]),
    tip: through([[0, 0], [.55, 16], [1.2, 9 + 36 * hinge], [1.7, 2 + 33 * hinge], [2.5, -10 - 18 * low], [3.2, m.back.pelvis - 14 * low], [3.3 + .5 * low, m.back.pelvis]]),
    side: through([[0, 0], [1.2, 0], [1.75, 3], [2.6, 0], [3, 0]]),
    duck: through([[0, 0], [.5, .4], [1.2, 1], [2.2, 1], [2.9, 0]]),
    // A tall person slumps below the roof until the back leans, with the chin down.
    nod: through([[0, 0], [1.2, 0], [2, 45 * low], [3.3, 45 * low], [3.9, 0]]),
    // Bring in the inner foot first. The other heel trails low outside
    // until the knee turns towards the sill, then rises to cross it.
    // Its knee stays near the way that the hips face, so that the thigh keeps its shape.
    // Turning in the seat, one hand holds the door and the other lies on the leg.
    feet: {
      inner: { ankle: through([[0, down(hip.z + .02 + wide)], [1.2, down(hip.z + .02 + wide)], [1.42, [m.edge + .18, sill - .11, hip.z + .16]], [1.64, [m.edge + .16, sill + .08, .26]], [1.8, [m.edge + .04, sill + .12, .325]], [1.95, [.385, sill + .125, .38]], [2.09, [.285, sill + .105, .45]], [2.24, [.2, sill + .025, .59 * m.size]], [2.42, step], [2.6, step], [3, m.end.inner]]),
        pitch: through([[0, 0], [1.4, 0], [1.8, 6], [2.4, 0], [2.6, 0], [3, m.end.pitch.inner]]), yaw: through([[0, -80], [1.45, -80], [1.85, -80], [2.02, -70], [2.2, -36], [2.5, -10], [3, m.end.yaw.inner]]), knee: through([[0, -84], [1.45, -80], [1.75, -60], [2.05, -48], [2.3, -32], [3, m.end.knee.inner]]) },
      outer: { ankle: through([[0, down(hip.z + .02 - wide)], [1.4, down(hip.z + .02 - wide)], [1.82, [m.edge + .255, sill - .23, .005]], [2.12, [m.edge + .23, sill - .102, .14]], [2.39, [m.edge + .14, sill + .114, .31]], [2.61, [m.edge - .07, sill + .125, .45]], [2.9, [mix(.2, m.end.outer[0], .6), m.end.outer[1] + .06, m.end.outer[2] - .14]], [3.2, m.end.outer]]),
        pitch: through([[0, 0], [1.95, 0], [2.35, 4], [3.2, m.end.pitch.outer]]), yaw: through([[0, -86], [2, -80], [2.6, -42], [3.2, m.end.yaw.outer]]), knee: through([[0, -84], [1.6, -78], [1.9, -52], [2.15, -28], [2.6, -16], [3.2, m.end.knee.outer]]) },
    },
    hands: { inner: [{ to: .85, is: 'frame', via: { swing: .7 } }, { from: 1.2, to: 1.72, is: 'pull', swing: .6, via: { by: [0, -.02, .05], swing: .7 } }, { from: 2.27, to: 2.35, is: 'rim', hour: 40 }, { from: 2.85, is: 'rim', hour: 90 }], outer: [{ to: .1, is: 'free' }, { from: .55, to: 1.6, is: 'thigh', down: .8, wing: [.15, -.05], via: { by: [.25, .1, .05], swing: 1.2 } }, { from: 2.8, to: 3, is: 'rim', hour: -90, lift: 48 }, { from: 3.6, to: 4.4, is: 'pull' }, { from: 4.9, is: 'rim', hour: -90 }] },
    door: through([[0, 0], [3.62, 0], [4.37, 1]]),
  };
}
const STYLES = { legs_first: legsFirst, seat_first: seatFirst };
// How far a head stays from the frame of the opening, over the hair.
const CLEAR = .03, HAIR = .015;
const SLANT = 45 * degree;

// Plans the way in for a driver from fitCarDriver, or the way out. `open` is how
// far the door stands open, in degrees. `seconds` is how long it all takes.
export function planCarEntry(driver, options = {}, only = false) {
  expectOptions(options, ['direction', 'style', 'seconds', 'open'], 'option for getting in');
  const { direction = 'in', style = 'legs_first', open = driver.car.door.open } = options, { human, car, rig, k } = driver;
  if (!['in', 'out'].includes(direction)) throw RangeError('Expected direction in or out');
  if (!STYLES[style]) throw RangeError(`Unknown style ${style}. Expected ${Object.keys(STYLES).join(', ')}`);
  if (!(open >= 45 && open <= car.door.open)) throw RangeError(`Expected a door open by 45 to ${car.door.open} degrees`);
  const inner = k > 0 ? 'right' : 'left', outer = k > 0 ? 'left' : 'right', { half, sill } = car;
  human.setPose({});
  const middle = () => at(human.bones.thigh_l).add(at(human.bones.thigh_r)).multiplyScalar(.5), high = middle().y - .008, size = high / .92, foot = rig.left.height;
  // Everything that follows is for the left; `flip` makes it the other side.
  const flip = v => new Vector3(k * v.x, v.y, v.z), end = feetFor(driver), edge = half + sill.deep;
  const m = { driver, car, k, size, foot, sill: sill.top, floor: car.floor, edge, stand: { x: edge + .21, y: high, z: driver.hip.z + .03 }, hip: flip(driver.hip),
    ground: { inner: [edge + .12, foot, driver.hip.z], outer: [edge + .3 * size, foot, driver.hip.z - .03] },
    back: { spine: -(driver.back - 9), pelvis: -(driver.back + 7) },
    end: Object.fromEntries(['ankle', 'pitch', 'yaw', 'knee'].map(key => [key, Object.fromEntries([['inner', inner], ['outer', outer]].map(([name, side]) => [name, key === 'ankle' ? flip(end[side].ankle).toArray() : key === 'knee' ? sign(side) * k * 7 : end[side][key] / degree * (key === 'yaw' ? k : 1)]))])) };
  Object.assign(m.end, m.end.ankle);
  const frame = side => fitBar(human.skeleton, side, .019), grips = { [outer]: { pull: fitBar(human.skeleton, outer, .0125), frame: frame(outer) }, [inner]: style === 'seat_first' ? { frame: frame(inner), pull: fitBar(human.skeleton, inner, .0125) } : {} };
  const plan = { driver, direction, style, inner, outer, open, grips, k, high, hip: m.hip.y };
  // As deep a bow as the head needs, and not more.
  let best = -Infinity;
  for (const duck of [.8, 1, 1.15, 1.3, 1.45, 1.6]) {
    const course = STYLES[style](m, duck), [a, b] = course.passes;
    body(plan, course, b);
    // Past the frame the head only has to stay below the roof, as near to it as on the seat.
    const under = clamp(headRoom(human, m) - .002, 0, .02);
    let least = Infinity;
    for (let i = 0; i <= 30; i++) {
      const t = mix(a, b, i / 30);
      body(plan, course, t);
      least = Math.min(least, headRoom(human, m) - (t > course.through ? under : CLEAR), trunkRoom(human, m));
    }
    if (least > best) { best = least; plan.course = course; plan.duck = duck; plan.clearance = least + CLEAR; }
    if (least > 0) break;
  }
  if (best < -CLEAR) {
    const other = !only && Object.keys(STYLES).find(name => {
      if (name === style) return false;
      try { return planCarEntry(driver, { ...options, style: name }, true); } catch (error) { if (error.reason === 'clearance') return false; throw error; }
    });
    throw Object.assign(RangeError(`This head does not fit through the opening: ${Math.round((-best - CLEAR) * 1000)} mm too low. Choose ${other ? `the style '${other}' or ` : ''}a car with a higher roof rail`), { reason: 'clearance' });
  }
  if (style === 'legs_first') brace(plan);
  // How far the trunk has to follow the outer hand out to the pull of the door.
  const { from, to } = plan.course.hands.outer.find(h => h.is === 'pull'), spot = vec(onDoor(car, open * (1 - plan.course.door(from)), [car.door.pull[0], car.door.pull[1] + .03, car.door.thick + .1]));
  for (let lean = 0; lean <= 44; lean += 2) {
    plan.course.bend = { from, to, lean, side: .45 * lean };
    body(plan, plan.course, from);
    if (at(human.bones['upperarm_' + outer[0]]).distanceTo(spot) < .96 * driver.arm) break;
  }
  const last = body(plan, plan.course, plan.course.length);
  placeFeet(driver, null, last.feet, last.knees);
  grips[outer].thigh = onThigh(human, outer, plan.course.hands.outer.find(h => h.is === 'thigh'));
  const seconds = options.seconds ?? plan.course.length * (direction === 'out' ? 1.08 : 1);
  expectNumbers({ seconds }, 'getting in');
  if (seconds < .7 * plan.course.length) throw RangeError(`Nobody gets into a car in ${seconds} s. Allow at least ${(.7 * plan.course.length).toFixed(1)} s`);
  plan.duration = seconds;
  human.setPose({});
  return plan;
}

// Keep one grip all the way down. A rim within reach at the door can
// come closer than a bent elbow allows as the shoulder moves past it.
function brace(plan) {
  const { driver, course, inner, k } = plan, { human } = driver;
  const grip = course.hands.inner.find(h => h.is === 'rim'), own = driver.hands[inner];
  const options = [grip.hour, -90, -110, -70, -48].map(hour => {
    const angle = k * hour * degree;
    return { hour, ...own.at(angle), swing: own.swing(angle), miss: 0 };
  });
  for (let i = 0; i <= 24; i++) {
    body(plan, course, mix(grip.from, grip.to, i / 24));
    const shoulder = at(human.bones['upperarm_' + inner[0]]);
    for (const option of options) {
      const { position, quaternion, swing } = option;
      const elbowPole = elbowAt(shoulder, position, swing, sign(inner));
      const hand = solveHandChain(human.skeleton, inner, { position, quaternion, elbowPole, elbowFixed: true }, { spine: false });
      option.miss = Math.max(option.miss, hand.positionError);
    }
  }
  grip.hour = (options.find(o => o.miss < .001) ?? options.sort((a, b) => a.miss - b.miss)[0]).hour;
}

// How far some capsules of the body stay from the frame of the opening and, inside,
// from the roof. Negative for what is in it.
function room(human, { car, k }, parts, off) {
  const { half, sill, opening, roof } = car, outer = half + sill.deep, p = new Vector3(), q = new Vector3();
  let least = Infinity;
  for (const { part, a, b, radius } of bodyCapsules(human)) if (parts.includes(part)) for (let i = 0; i <= 4; i++) {
    p.fromArray(a).lerp(q.fromArray(b), i / 4);
    const x = k * p.x, beside = Math.max(0, x - outer, half - x);
    if (x < half) least = Math.min(least, roof - p.y - radius - off);
    for (let j = 1; j < opening.length; j++) {
      // Inwards of this edge, or round it from beside.
      const [[z, y], [z1, y1]] = [opening[j - 1], opening[j]], dz = z1 - z, dy = y1 - y, long = Math.hypot(dz, dy), inward = (dz * (y - p.y) + dy * (p.z - z)) / long, u = clamp(((p.z - z) * dz + (p.y - y) * dy) / long ** 2, 0, 1);
      least = Math.min(least, (beside ? Math.hypot(beside, p.z - z - u * dz, p.y - y - u * dy) : inward) - radius - off);
    }
  }
  return least;
}
// The distance from the head, with its hair, to the frame of the opening.
export const headRoom = (human, frame) => room(human, frame, ['head'], HAIR);
// The capsules of the trunk are rounder than the trunk.
const trunkRoom = (human, frame) => room(human, frame, ['neck', 'chest'], -.03);

// How the trunk and the head are at a moment, with the legs as their feet have
// them. Returns the feet.
function body({ driver, k, inner, outer }, course, t) {
  const { rig } = driver, bend = course.bend, reach = bend ? smooth((t - bend.from + .75) / .7) * (1 - smooth((t - bend.from - .1) / (bend.to - bend.from - .1))) : 0, hips = course.pelvis(t).multiply(new Vector3(k, 1, 1)), yaw = k * course.yaw(t), spine = course.spine(t) + reach * (bend?.lean ?? 0), side = k * (course.side(t) + reach * (bend?.side ?? 0)), duck = course.duck(t), feet = {}, knees = {};
  for (const [name, side] of [['inner', inner], ['outer', outer]]) {
    const track = course.feet[name], { ball, height } = rig[side], ankle = track.ankle(t).multiply(new Vector3(k, 1, 1)), pitch = track.pitch(t) * degree, turn = k * track.yaw(t) * degree;
    // A heel comes off the road round the ball of the foot, with the toes flat.
    const stands = 1 - smooth((ankle.y / height - 1.6) / .9);
    if (pitch < 0) ankle.addScaledVector(ball.clone().sub(ball.clone().applyAxisAngle(X, -pitch)).applyQuaternion(face(turn)), stands);
    feet[side] = { ankle, pitch, yaw: turn, lift: .55 * (1 - smooth((t - 2.5) / .6)), toeBend: Math.max(0, -pitch) * stands };
    knees[side] = -sign(side) * k * track.knee(t);
  }
  hipsAt(driver, hips, { seat: t > course.sits, root: { yaw: yaw * degree }, joints: { pelvis: { lean: course.tip(t), side: .3 * side }, spine: { lean: spine, side, twist: 0 }, head: { pitch: -.92 * spine + 34 * duck * Math.max(0, spine) / 40 + (course.nod?.(t) ?? 0), tilt: -.6 * side * (1 - 1.2 * duck), yaw: 0 }, ...legsTo(driver, hips, yaw, feet),
    ...Object.fromEntries(['l', 'r'].flatMap(s => [['shoulder_' + s, { raise: .6 * Math.max(0, spine) + 6, abduct: 9 }], ['elbow_' + s, { flex: 24 }]])) } });
  return { feet, knees };
}

// A hand that lies on the thigh of its own side, over the trousers, with the
// fingers to the front and inwards, `down` that share of the way to the knee. It
// goes along with the leg from then on.
const ASLANT = 32 * degree;
function onThigh(human, side, { down = .64 }) {
  const { bones, skeleton } = human, thigh = bones['thigh_' + side[0]], hip = at(thigh), knee = at(bones['calf_' + side[0]]), along = knee.clone().sub(hip).normalize(), s = sign(side);
  const up = new Vector3(.35 * s, 1, 0).projectOnPlane(along).normalize(), spot = hip.lerp(knee, down), ray = outermost(human), thick = [-.04, 0, .04].reduce((most, d) => Math.max(most, ray(spot.clone().addScaledVector(along, d), up)), .05), line = new Vector3(s * Math.sin(ASLANT), 0, Math.cos(ASLANT)).multiplyScalar(.25);
  const grip = fitBar(skeleton, side, thick, { solid: rod(line.clone().negate(), line, thick) }), back = thigh.getWorldQuaternion(new Quaternion()).invert();
  const fingers = along.clone().multiplyScalar(Math.cos(ASLANT)).addScaledVector(up.clone().cross(along), -s * Math.sin(ASLANT));
  return { ...grip, thigh, spot: thigh.worldToLocal(spot), turn: back.multiply(barTurn(up.clone().cross(fingers), up.clone().negate())) };
}

// An elbow that hangs, swung out by `swing` along the line of the shoulders. A
// trunk that leans over its hands does not turn that round, as `elbowAt` would.
// `behind` draws it back too, for a hand that drops to below the shoulder.
function hang({ bones }, side, wrist, swing, behind = 0) {
  const shoulder = at(bones['upperarm_' + side[0]]), out = shoulder.clone().sub(at(bones['upperarm_' + (side === 'left' ? 'r' : 'l')])).normalize(), axis = wrist.clone().sub(shoulder).normalize();
  const back = new Vector3(0, sign(side), 0).cross(out).multiplyScalar(behind);
  return shoulder.lerp(wrist, .5).addScaledVector(out.multiplyScalar(Math.sin(swing)).add(new Vector3(0, -Math.cos(swing), 0)).add(back).projectOnPlane(axis).normalize(), .3);
}

// What a hand does on the way: where the hold is now, in the frame of the car.
function hold(plan, side, { is, hour, swing, wing, lift = 0 }, open) {
  const { driver, grips, k } = plan, own = driver.hands[side], { car } = driver;
  if (is === 'free') {
    const { bones } = driver.human, s = '_' + side[0], hand = bones['hand' + s];
    return { position: at(hand), quaternion: hand.getWorldQuaternion(new Quaternion()), values: plan.relaxed[side], elbow: at(bones['lowerarm' + s]) };
  }
  if (is === 'rim') { const h = k * hour * degree; return { ...own.at(h), swing: own.swing(h) + lift * degree }; }
  const grip = grips[side][is];
  if (is === 'thigh') {
    // The elbow points out and back, or only back where the rear pillar is in the way.
    const { bones } = driver.human, goal = onBar(grip, grip.thigh.localToWorld(grip.spot.clone()), grip.thigh.getWorldQuaternion(new Quaternion()).multiply(grip.turn)), shoulder = at(bones['upperarm_' + side[0]]), out = shoulder.clone().sub(at(bones['upperarm_' + (side === 'left' ? 'r' : 'l')])).normalize(), back = at(grip.thigh).sub(at(bones['calf_' + side[0]])).normalize();
    // `wing` keeps it in front of the pillar and the belt that hangs there.
    const w = Math.abs(out.x), [aside, behind] = wing ?? [mix(.06, .17, w), mix(.25, .2, w)];
    return { ...goal, values: grip.held.values, open: grip.open, elbow: shoulder.lerp(goal.position, .5).addScaledVector(out, aside).addScaledVector(back, behind) };
  }
  const pull = is === 'pull', [along, y] = pull ? car.door.pull : [side === plan.inner ? .5 : .66, Math.max(...car.opening.map(p => p[1])) - .022], inward = car.door.thick + (pull ? .035 : 0), spot = vec(onDoor(car, open, [along, y, inward]));
  // From below the window the fingers curl over the top, with the
  // palm against the inner face. A flat palm would overbend the wrist.
  const f = vec(onDoor(car, open, [along, y, 0])).sub(spot).normalize(), palm = pull ? new Vector3(0, -.62, 0).addScaledVector(f, .78) : new Vector3(0, -1, 0).addScaledVector(f, side === plan.outer ? 1.5 : .1), turn = barTurn(new Vector3(0, 1, 0).cross(f), palm);
  // The bar lies aslant across the palm of an arm that comes from behind it,
  // and the other way for the hand beside the hinges of an open door.
  if (pull) turn.premultiply(new Quaternion().setFromAxisAngle(palm.clone().normalize(), SLANT * k * (side === plan.inner ? -1 : 1 - smooth(open / 60))));
  const goal = onBar(grip, spot, turn);
  return { ...goal, values: grip.held.values, open: grip.open, ...swing === undefined ? { swing: pull ? .7 : .9 } : { elbow: hang(driver.human, side, goal.position, swing) } };
}

// Moves a hand out of the face and the chest of somebody who bows low, mostly to
// its own side. `share` fades it in and out.
function clearOf(human, side, { position, quaternion }, along, share) {
  const { bones } = human, out = at(bones['upperarm_' + side[0]]).sub(at(bones['upperarm_' + (side === 'left' ? 'r' : 'l')])).normalize(), from = new Vector3(), to = new Vector3();
  for (const { part, a, b, radius } of bodyCapsules(human)) if (part === 'head' || part === 'chest') {
    const middle = along.clone().multiplyScalar(.07).applyQuaternion(quaternion).add(position), line = to.fromArray(b).sub(from.fromArray(a)), u = clamp(middle.clone().sub(from).dot(line) / line.lengthSq(), 0, 1);
    const away = middle.sub(from.addScaledVector(line, u)), short = radius + (part === 'head' ? .07 : 0) - away.length();
    position.addScaledVector(away.normalize().multiplyScalar(.6).add(out).normalize(), share * (short + Math.hypot(short, .03)) / 2);
  }
}

// Poses the figure at a moment of the way in or out. `vehicle` is where the car
// stands. Returns the state for `moveCar`, as evaluateDriving does.
export function evaluateCarEntry(driver, plan, seconds, { vehicle, belt } = {}) {
  if (!Number.isFinite(seconds)) throw TypeError('Expected time in seconds');
  if (plan.driver !== driver) throw RangeError('This plan was made for another driver');
  const { human, car } = driver, { bones, skeleton } = human, { course, inner, outer, k } = plan, u = clamp(seconds / plan.duration, 0, 1), t = course.length * (plan.direction === 'in' ? u : 1 - u), open = plan.open * (1 - course.door(t));
  plan.relaxed ??= Object.fromEntries(sides.map(s => [s, anglesOf(driver.hands[s].model, HANDSHAPES.relaxed.angles)]));
  const { feet, knees } = body(plan, course, t), hands = {};
  placeFeet(driver, null, feet, knees);
  for (const [name, side] of [['inner', inner], ['outer', outer]]) {
    const list = course.hands[name], i = list.findLastIndex(h => (h.from ?? -1) <= t), now = list[i], next = list[i + 1], own = driver.hands[side], shoulder = at(bones['upperarm_' + side[0]]), a = hold(plan, side, now, open);
    let goal = a, held = Number(now.is !== 'free'), beside = Number(now.is === 'thigh');
    if (next && t > now.to) {
      const b = hold(plan, side, next, open), v = clamp((t - now.to) / (next.from - now.to), 0, 1), w = smooth(v), far = Math.sin(Math.PI * v) ** 2, ease = (h, share) => h.is === 'free' ? h.values : h.values.map((x, j) => mix(x, (h.open ?? own.fits[1].open)[j], share));
      const grab = Math.min(1, smooth(v / .25), 1), shut = 1 - smooth((v - .72) / .28), from = ease({ ...a, is: now.is }, grab), to = ease({ ...b, is: next.is }, shut), pole = h => h.elbow ?? elbowAt(shoulder, h.position, h.swing, sign(side));
      goal = { position: a.position.clone().lerp(b.position, w).addScaledVector(now.is === 'thigh' ? AHEAD : OVER, far), quaternion: a.quaternion.clone().slerp(b.quaternion, w), values: Float64Array.from(from, (x, j) => mix(x, to[j], w)), elbow: pole(a).lerp(pole(b), w) };
      // Half way the hand keeps clear of the face and a raised knee. The
      // elbow neither flies out to the side nor drops into the lap.
      if (now.via) {
        const { by: [x, y, z] = [0, 0, 0], swing, behind, tilt = 0, early = 1 } = now.via, soon = Math.sin(Math.PI * v ** early) ** 2;
        goal.position.add(new Vector3(k * x, y, z).multiplyScalar(soon));
        goal.quaternion.premultiply(new Quaternion().setFromAxisAngle(X, -tilt * degree * soon));
        goal.elbow.lerp(hang(human, side, goal.position, swing, behind), far);
      }
      held = 0;
      beside = (v < .5 ? now : next).is === 'thigh' ? 1 : far;
    }
    if (beside) clearOf(human, side, goal, own.model.palm.along, beside);
    hands[side] = { ...solveHandChain(skeleton, side, { position: goal.position, quaternion: goal.quaternion, elbowPole: goal.elbow ?? elbowAt(shoulder, goal.position, goal.swing, sign(side)), elbowFixed: true }, { spine: false }), held, on: now.is };
    own.model.apply(goal.values);
  }
  human.root.updateMatrixWorld(true);
  dressUp(driver);
  const worn = belt?.stow(), place = { position: new Vector3().copy(vehicle?.position ?? { x: 0, y: 0, z: 0 }), quaternion: vehicle?.quaternion ? new Quaternion().copy(vehicle.quaternion) : new Quaternion() };
  takeAlong(human, place);
  return { time: seconds, ...place, setting: driver.setting, steer: 0, pedals: { gas: 0, brake: 0, clutch: 0 }, gear: vec(car.gear.at).setX(k * car.gear.at[0]).toArray(), door: open, buckled: false, hands, feet, belt: worn };
}
