// Into a car and out of it: the inner leg over the sill, the head under the roof
// rail, the hips onto the seat, the outer leg after them and the door shut. Or
// down onto the seat first and then round with both legs. All in the frame of the
// car, with a function of time. Metres, seconds, degrees. Method: docs/vehicles.md.
import { Quaternion, Vector3 } from 'three';
import { HANDSHAPES } from '../shared/hand-library.mjs';
import { anglesOf } from '../shared/hand-model.mjs';
import { expectNumbers, expectOptions } from '../shared/options.mjs';
import { frameOf, onDoor } from '../shared/vehicle.mjs';
import { barTurn, fitBar, onBar } from './bar-grip.mjs';
import { bodyCapsules } from './body-capsules.mjs';
import { elbowAt } from './car-hands.mjs';
import { at, clamp, degree, dressUp, feetFor, hipsAt, legsTo, mix, placeFeet, sides, sign, smooth, takeAlong, vec } from './car-seat.mjs';
import { solveHandChain } from './hand-ik.mjs';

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
  const { stand, hip, sill, floor, foot, k, driver } = m, x = m.ground, pelvis = through([[0, [stand.x, stand.y, stand.z]], [.45, [stand.x + .03, stand.y - .012, stand.z]], [1.1, [m.edge + .19, mix(stand.y, hip.y, .22), stand.z - .01]], [1.55, [m.edge - .06, hip.y + .2, hip.z - .01]], [2, [.1, hip.y + .035, hip.z + .005]], [2.45, [.012, hip.y + .004, hip.z + .004]], [3, [0, hip.y, hip.z]]]);
  const step = [.02, floor + foot, .56 * m.size];
  return {
    length: 4.5, sits: 2, passes: [.8, 2.1], pelvis,
    yaw: through([[0, 6], [.8, 2], [1.6, -4], [2.6, 0], [3, 0]]),
    spine: through([[0, 3], [.5, 9], [1.1, 26 * duck], [1.55, 34 * duck], [2, 24], [2.6, -4], [3.2, m.back.spine]]),
    tip: through([[0, 0], [.5, 3], [1.1, 14], [1.55, 10], [2, -10], [2.6, m.back.pelvis + 2], [3.2, m.back.pelvis]]),
    side: through([[0, 0], [.5, 1], [1.05, -17 * duck], [1.5, -30 * duck], [2, -17], [2.7, 2], [3.1, 7], [3.45, 6], [4, 0]]),
    duck: through([[0, 0], [.7, 0], [1.3, 1], [1.7, 1], [2.3, 0]]),
    feet: {
      inner: { ankle: through([[0, x.inner], [.4, x.inner], [.72, [x.inner[0] - .02, sill + .17, .15]], [.95, [m.edge - .04, sill + .19, .33]], [1.2, [.2, floor + foot + .13, .53]], [1.42, step], [2.15, step], [2.5, [mix(step[0], m.end.inner[0], .5), mix(step[1], m.end.inner[1], .5) + .035, mix(step[2], m.end.inner[2], .5)]], [2.8, m.end.inner]]),
        pitch: through([[0, 0], [.38, 0], [.6, -28], [.95, -6], [1.42, 0], [2.15, 0], [2.8, m.end.pitch.inner]]), yaw: through([[0, -4], [.4, -4], [1, 6], [1.5, 0], [2.8, m.end.yaw.inner]]), knee: through([[0, 4], [.7, -14], [1.5, -24], [2.2, -14], [2.8, m.end.knee.inner]]) },
      outer: { ankle: through([[0, x.outer], [1.75, x.outer], [2.02, [x.outer[0] - .03, x.outer[1] + .07, x.outer[2] + .03]], [2.3, [m.edge + .02, sill + .16, .34 * m.size]], [2.52, [m.edge - .1, sill + .17, .5 * m.size]], [2.8, [mix(.2, m.end.outer[0], .6), m.end.outer[1] + .06, m.end.outer[2] - .12]], [3.05, m.end.outer]]),
        pitch: through([[0, 0], [1.4, 0], [1.85, -24], [2.3, -14], [2.7, 4], [3.05, m.end.pitch.outer]]), yaw: through([[0, 6], [1.8, 6], [2.4, 14], [3.05, m.end.yaw.outer]]), knee: through([[0, 5], [1.4, 16], [2.3, 26], [3.05, m.end.knee.outer]]) },
    },
    hands: { inner: [{ to: .35, is: 'free' }, { from: 1.05, to: 2.35, is: 'rim', hour: -48 }, { from: 2.85, is: 'rim', hour: 90 }], outer: [{ to: 1.35, is: 'frame' }, { from: 1.75, to: 2.3, is: 'free' }, { from: 3.15, to: 3.95, is: 'pull' }, { from: 4.4, is: 'rim', hour: -90 }] },
    door: through([[0, 0], [.6, 0], [1.5, .3], [1.9, .34], [3.2, .34], [3.92, 1]]),
  };
}

function seatFirst(m, duck) {
  const { stand, hip, sill, floor, foot } = m, out = m.edge + .27 * m.size, wide = .1;
  const down = z => [out + .06, foot, z], step = [.1, floor + foot, .52 * m.size];
  return {
    length: 4.7, sits: 1.2, passes: [.3, 2.4],
    pelvis: through([[0, [m.edge + .25, stand.y, hip.z + .02]], [.45, [m.edge + .19, stand.y - .1, hip.z + .02]], [1.2, [.19, hip.y + .035, hip.z + .02]], [1.7, [.13, hip.y + .012, hip.z + .015]], [2.4, [.06, hip.y + .008, hip.z + .01]], [3.1, [0, hip.y, hip.z]]]),
    yaw: through([[0, 84], [1.35, 80], [2.1, 40], [2.7, 10], [3.1, 0]]),
    spine: through([[0, 4], [.45, 36 * duck], [1.15, 45 * duck], [1.75, 30 * duck], [2.4, 8], [3.2, m.back.spine]]),
    tip: through([[0, 0], [.5, 18], [1.2, 8], [1.8, -8], [2.5, -22], [3.2, m.back.pelvis]]),
    side: through([[0, 0], [1.2, 0], [1.8, -7 * duck], [2.6, 0], [3.2, 7], [3.6, 6], [4.2, 0]]),
    duck: through([[0, 0], [.5, .6], [1.2, 1], [1.8, 1], [2.4, 0]]),
    feet: {
      inner: { ankle: through([[0, down(hip.z + .02 + wide)], [1.3, down(hip.z + .02 + wide)], [1.6, [m.edge + .17, sill + .13, .3]], [1.85, [m.edge - .05, sill + .17, .42]], [2.2, step], [2.45, step], [2.8, m.end.inner]]),
        pitch: through([[0, 0], [1.25, 0], [1.6, 6], [2.2, 0], [2.45, 0], [2.8, m.end.pitch.inner]]), yaw: through([[0, -80], [1.3, -80], [1.85, -38], [2.3, -6], [2.8, m.end.yaw.inner]]), knee: through([[0, -84], [1.3, -80], [2, -34], [2.8, m.end.knee.inner]]) },
      outer: { ankle: through([[0, down(hip.z + .02 - wide)], [1.85, down(hip.z + .02 - wide)], [2.2, [m.edge + .16, sill + .13, .22]], [2.45, [m.edge - .02, sill + .17, .4]], [2.75, [mix(.2, m.end.outer[0], .6), m.end.outer[1] + .06, m.end.outer[2] - .14]], [3.05, m.end.outer]]),
        pitch: through([[0, 0], [1.8, 0], [2.2, 4], [3.05, m.end.pitch.outer]]), yaw: through([[0, 88], [1.85, 88], [2.45, 48], [3.05, m.end.yaw.outer]]), knee: through([[0, 86], [1.85, 74], [2.45, 44], [3.05, m.end.knee.outer]]) },
    },
    hands: { inner: [{ to: .3, is: 'free' }, { from: 1, to: 2.5, is: 'rim', hour: -66 }, { from: 3, is: 'rim', hour: 90 }], outer: [{ to: 2.7, is: 'free' }, { from: 3.4, to: 4.15, is: 'pull' }, { from: 4.6, is: 'rim', hour: -90 }] },
    door: through([[0, 0], [3.42, 0], [4.12, 1]]),
  };
}
const STYLES = { legs_first: legsFirst, seat_first: seatFirst };
// How far a head stays from the frame of the opening, over the hair.
const CLEAR = .03, HAIR = .015;

// Plans the way in for a driver from fitCarDriver, or the way out. `open` is how
// far the door stands open, in degrees. `seconds` is how long it all takes.
export function planCarEntry(driver, options = {}) {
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
  const m = { driver, k, size, foot, sill: sill.top, floor: car.floor, edge, stand: { x: edge + .21, y: high, z: driver.hip.z + .03 }, hip: flip(driver.hip),
    ground: { inner: [edge + .12, foot, driver.hip.z], outer: [edge + .3 * size, foot, driver.hip.z - .03] },
    back: { spine: -(driver.back - 9), pelvis: -(driver.back + 7) },
    end: Object.fromEntries(['ankle', 'pitch', 'yaw', 'knee'].map(key => [key, Object.fromEntries([['inner', inner], ['outer', outer]].map(([name, side]) => [name, key === 'ankle' ? flip(end[side].ankle).toArray() : key === 'knee' ? sign(side) * k * 7 : end[side][key] / degree * (key === 'yaw' ? k : 1)]))])) };
  Object.assign(m.end, m.end.ankle);
  const grips = { pull: fitBar(human.skeleton, outer, .0125), frame: fitBar(human.skeleton, outer, .019) };
  const plan = { driver, direction, style, inner, outer, open, grips, k, high, hip: m.hip.y };
  // As deep a bow as the head needs, and not more.
  const rods = frameOf(car).map(([a, b]) => [vec(a), vec(b)]);
  let best = -Infinity;
  for (const duck of [.8, 1, 1.15, 1.3, 1.45, 1.6]) {
    const course = STYLES[style](m, duck), [a, b] = course.passes;
    let least = Infinity;
    for (let i = 0; i <= 14; i++) { body(plan, course, mix(a, b, i / 14)); least = Math.min(least, headRoom(human, rods)); }
    if (least > best) { best = least; plan.course = course; plan.duck = duck; plan.clearance = least; }
    if (least > CLEAR) break;
  }
  if (best < (globalThis.LOW ?? 0)) throw Object.assign(RangeError(`This head does not fit through the opening: ${Math.round(-best * 1000)} mm too low`), { reason: 'clearance' });
  const seconds = options.seconds ?? plan.course.length * (direction === 'out' ? 1.08 : 1);
  expectNumbers({ seconds }, 'getting in');
  if (seconds < .7 * plan.course.length) throw RangeError(`Nobody gets into a car in ${seconds} s. Allow at least ${(.7 * plan.course.length).toFixed(1)} s`);
  plan.duration = seconds;
  human.setPose({});
  return plan;
}

// The distance from the head, with its hair, to the nearest rod of the opening.
export function headRoom(human, rods) {
  const { a, b, radius } = bodyCapsules(human).find(c => c.part === 'head'), p = new Vector3(), q = new Vector3(), d = new Vector3();
  let least = Infinity;
  for (let i = 0; i <= 4; i++) {
    p.fromArray(a).lerp(q.fromArray(b), i / 4);
    for (const [from, to] of rods) { d.subVectors(to, from); q.copy(from).addScaledVector(d, clamp(p.clone().sub(from).dot(d) / d.lengthSq(), 0, 1)); least = Math.min(least, q.distanceTo(p) - radius - HAIR); }
  }
  return least;
}

// How the trunk and the head are at a moment, with the legs as their feet have
// them. Returns the feet.
function body({ driver, k, inner, outer }, course, t) {
  const { rig } = driver, hips = course.pelvis(t).multiply(new Vector3(k, 1, 1)), yaw = k * course.yaw(t), spine = course.spine(t), side = k * course.side(t), duck = course.duck(t), feet = {}, knees = {};
  for (const [name, side] of [['inner', inner], ['outer', outer]]) {
    const track = course.feet[name];
    feet[side] = { ankle: track.ankle(t).multiply(new Vector3(k, 1, 1)), pitch: track.pitch(t) * degree, yaw: k * track.yaw(t) * degree, toeBend: Math.max(0, -track.pitch(t) - 8) * .8 * degree * (track.ankle(t).y < rig[side].height * 1.9 ? 1 : 0) };
    knees[side] = -sign(side) * k * track.knee(t);
  }
  hipsAt(driver, hips, { seat: t > course.sits, root: { yaw: yaw * degree }, joints: { pelvis: { lean: course.tip(t), side: .3 * side }, spine: { lean: spine, side, twist: 0 }, head: { pitch: -.92 * spine + 34 * duck * Math.max(0, spine) / 40, tilt: -.6 * side * (1 - 1.2 * duck), yaw: 0 }, ...legsTo(driver, hips, yaw, feet),
    ...Object.fromEntries(['l', 'r'].flatMap(s => [['shoulder_' + s, { raise: .6 * Math.max(0, spine) + 6, abduct: 9 }], ['elbow_' + s, { flex: 24 }]])) } });
  return { feet, knees };
}

// What a hand does on the way: where the hold is now, in the frame of the car.
function hold(plan, side, { is, hour }, open) {
  const { driver, grips, k } = plan, own = driver.hands[side], { car } = driver;
  if (is === 'free') {
    const { bones } = driver.human, s = '_' + side[0], hand = bones['hand' + s];
    return { position: at(hand), quaternion: hand.getWorldQuaternion(new Quaternion()), values: plan.relaxed[side], elbow: at(bones['lowerarm' + s]) };
  }
  if (is === 'rim') { const h = k * hour * degree; return { ...own.at(h), swing: own.swing(h) }; }
  const pull = is === 'pull', [along, y] = pull ? car.door.pull : [.66, Math.max(...car.opening.map(p => p[1])) - .022], inward = car.door.thick + (pull ? .035 : 0), spot = vec(onDoor(car, open, [along, y, inward]));
  const f = vec(onDoor(car, open, [along, y, 0])).sub(spot).normalize(), palm = pull ? new Vector3(0, -.62, 0).addScaledVector(f, .78) : new Vector3(0, -1, 0).addScaledVector(f, .1), goal = onBar(grips[is], spot, barTurn(new Vector3(0, 1, 0).cross(f), palm));
  return { ...goal, values: grips[is].held.values, open: grips[is].open, swing: pull ? .7 : .9 };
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
    let goal = a, held = Number(now.is !== 'free');
    if (next && t > now.to) {
      const b = hold(plan, side, next, open), v = clamp((t - now.to) / (next.from - now.to), 0, 1), w = smooth(v), far = Math.sin(Math.PI * v) ** 2, ease = (h, share) => h.is === 'free' ? h.values : h.values.map((x, j) => mix(x, (h.open ?? own.fits[1].open)[j], share));
      const grab = Math.min(1, smooth(v / .25), 1), shut = 1 - smooth((v - .72) / .28), from = ease({ ...a, is: now.is }, grab), to = ease({ ...b, is: next.is }, shut), pole = h => h.elbow ?? elbowAt(shoulder, h.position, h.swing, sign(side));
      goal = { position: a.position.clone().lerp(b.position, w).add(new Vector3(0, .05 * far, -.05 * far)), quaternion: a.quaternion.clone().slerp(b.quaternion, w), values: Float64Array.from(from, (x, j) => mix(x, to[j], w)), elbow: pole(a).lerp(pole(b), w) };
      held = 0;
    }
    if (goal.elbow && goal === a) { hands[side] = { held }; own.model.apply(goal.values); continue; }
    hands[side] = { ...solveHandChain(skeleton, side, { position: goal.position, quaternion: goal.quaternion, elbowPole: goal.elbow ?? elbowAt(shoulder, goal.position, goal.swing, sign(side)), elbowFixed: true }, { spine: false }), held, on: now.is };
    own.model.apply(goal.values);
  }
  human.root.updateMatrixWorld(true);
  dressUp(driver);
  const worn = belt?.stow(), place = { position: new Vector3().copy(vehicle?.position ?? { x: 0, y: 0, z: 0 }), quaternion: vehicle?.quaternion ? new Quaternion().copy(vehicle.quaternion) : new Quaternion() };
  takeAlong(human, place);
  return { time: seconds, ...place, setting: driver.setting, steer: 0, pedals: { gas: 0, brake: 0, clutch: 0 }, gear: vec(car.gear.at).setX(k * car.gear.at[0]).toArray(), door: open, hands, feet, belt: worn };
}
