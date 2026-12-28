// Somebody at a desk: typing, at work with the mouse, or reading from the
// screen. The hands are fitted once to the keys and the mouse that are there.
// After that a frame is a look-up, so any second can be drawn in any order.
// World metres, +Z away from the sitter, degrees to callers. Sources: docs/sitting.md.
import { Quaternion, Vector3 } from 'three';
import { adultsOnly } from '../shared/grown.mjs';
import { handSkin, patch, patchPoint, poseSkin, relax } from '../shared/hand-contact.mjs';
import { DIGITS, FINGERS, anglesOf, namedAngles } from '../shared/hand-model.mjs';
import { armOutline } from '../shared/seat-contact.mjs';
import { draw, keyOf } from '../shared/seeded.mjs';
import { solveHandChain } from './hand-ik.mjs';
import { sampleMotorNoise } from './motor-variability.mjs';
import { handFrame } from './object-grasp.mjs';
import { checkObjectOptions } from './object-options.mjs';
import { createArmReader } from './standing-hands.mjs';
import { sitDown } from './ways-to-sit.mjs';
import { restOnTable } from './writing.mjs';

const { abs, cos, hypot, max, min, sign, sin, tanh, PI } = Math, degrees = 180 / PI;
const clamp = (x, low, high) => min(high, max(low, x)), v = (...a) => new Vector3(...a), other = side => side === 'left' ? 'right' : 'left';
class OutOfReach extends RangeError {}
const signOf = side => side === 'left' ? 1 : -1;
const ease = x => { const u = clamp(x, 0, 1); return u * u * u * (10 + u * (6 * u - 15)); };

// Which finger strikes which key when typing by touch. The first of each is its home key.
const REACH = {
  left: { pinky: ['a', 'q', 'z', '1'], ring: ['s', 'w', 'x', '2'], middle: ['d', 'e', 'c', '3'], index: ['f', 'r', 'v', 't', 'g', 'b', '4', '5'], thumb: [' '] },
  right: { pinky: [';', 'p', '/', '0', '-', '\'', 'enter'], ring: ['l', 'o', '.', '9'], middle: ['k', 'i', ',', '8'], index: ['j', 'u', 'm', 'y', 'h', 'n', '6', '7'], thumb: [' '] },
};
const FINGER = new Map(Object.entries(REACH).flatMap(([side, digits]) => Object.entries(digits).flatMap(([digit, keys]) => keys.map(key => [key, { side, digit }]))));
const TEXTS = ['thank you for the notes, i will read them this afternoon and send you a short answer.', 'the train leaves at ten past nine, so let us meet in front of the station a little before that.',
  'we moved the meeting to monday. please bring the plans and the list of open questions.'];

// The curve of a hand that is ready to type, in degrees.
const READY = { index: { mcp: 24, pip: 42, dip: 20, spread: 3 }, middle: { mcp: 28, pip: 46, dip: 22, spread: 0 }, ring: { mcp: 28, pip: 44, dip: 22, spread: -3 }, pinky: { mcp: 22, pip: 36, dip: 18, spread: -7 },
  thumb: { abduct: 4, flex: 4, roll: 10, mcp: 12, ip: 12 } };
// How far a fingertip hangs over its key and how far it rises before it strikes.
const HOVER = .004, RISE = .012;
// Seconds from the top of the stroke to the bottom, on the key, and back up.
const STRIKE = .1, HELD = .05, LEAVE = .11;

// One hand on its own joints: where its skin is for some finger angles, with the wrist
// at `wrist` and the hand turned by `turn`.
function handAt(human, side) {
  const skin = handSkin(human.skeleton, side), { model } = skin, scale = model.hand.getWorldScale(v()).x, p = v();
  const last = DIGITS.map((digit, d) => skin.members[d].filter(i => model.hinges[skin.link[i]]?.name.endsWith('_03')));
  const place = (local, { wrist, turn }) => local.multiplyScalar(scale).applyQuaternion(turn).add(wrist);
  return { side, skin, model, scale, place,
    // The tip of a digit, as high as the lowest skin there.
    tip(digit, at) {
      const point = place(patchPoint(skin, patch(skin, digit + '.tip')), at), up = v(0, 1, 0).applyQuaternion(at.turn.clone().invert()).multiplyScalar(scale);
      let low = Infinity;
      for (const i of last[DIGITS.indexOf(digit)]) low = min(low, p.fromArray(skin.posed, 3 * i).dot(up));
      return point.setY(low + at.wrist.y);
    },
    // How far the skin is over a height at least, for some regions of the hand.
    lowest(at, regions) {
      const up = v(0, 1, 0).applyQuaternion(at.turn.clone().invert()).multiplyScalar(scale);
      let low = Infinity;
      for (let i = 0; i < skin.count; i++) if (regions.includes(skin.region[i])) low = min(low, p.fromArray(skin.posed, 3 * i).dot(up));
      return low + at.wrist.y;
    } };
}

// Bend one digit until its tip is at `goal`, as near to the angles it has as that allows.
function reachWith(hand, values, digit, goal, at) {
  const { skin, model } = hand, thumb = digit === 'thumb', find = name => model.find[digit + '.' + name];
  const free = (thumb ? ['abduct', 'flex', 'mcp'] : ['mcp', 'spread', 'pip']).map(find), tied = find(thumb ? 'ip' : 'dip'), wish = Float64Array.from(values), out = Float64Array.from(values), loose = thumb ? [.5, .5, .4] : [.6, .22, .6];
  const read = () => { poseSkin(skin, out); return hand.tip(digit, at).sub(goal); };
  const set = (k, value) => {
    out[free[k].index] = clamp(value, free[k].low, free[k].high);
    if (k === 2) out[tied.index] = clamp(wish[tied.index] + .5 * (out[free[2].index] - wish[free[2].index]), tied.low, tied.high);
  };
  for (let pass = 0; pass < 9; pass++) {
    const miss = read(), step = 1e-3;
    if (miss.length() < 2e-4) break;
    const columns = free.map((angle, k) => { const now = out[angle.index]; set(k, now + step); const moved = read().sub(miss).divideScalar(out[angle.index] - now || Infinity); set(k, now); return moved; });
    // Damped least squares, three unknowns.
    const A = columns.map((a, i) => columns.map((b, j) => a.dot(b) / 25e-8 + (i === j ? 1 / loose[i] ** 2 + 1 : 0)));
    const b = columns.map((a, i) => -a.dot(miss) / 25e-8 - (out[free[i].index] - wish[free[i].index]) / loose[i] ** 2);
    const det = (p, q, r) => p[0] * (q[1] * r[2] - q[2] * r[1]) - p[1] * (q[0] * r[2] - q[2] * r[0]) + p[2] * (q[0] * r[1] - q[1] * r[0]), whole = det(...A);
    const x = [0, 1, 2].map(k => det(...A.map((row, i) => row.map((a, j) => j === k ? b[i] : a))) / whole);
    x.forEach((d, k) => set(k, out[free[k].index] + clamp(d, -.3, .3)));
  }
  return { values: out, miss: read() };
}

// A hand over the home row: palm down, the wrist just above the desk, and the hand
// tipped so far that the fingertips come down on their keys.
function overKeys(hand, keys, desk) {
  const { side, skin, model, scale } = hand, s = signOf(side), base = anglesOf(model, READY), home = Object.fromEntries(FINGERS.map(digit => [digit, v(...keys[REACH[side][digit][0]].at)]));
  poseSkin(skin, base);
  const at = pitch => {
    const dir = v(-s * .36, Math.tan(pitch), 1).normalize(), turn = handFrame(model, dir, v(-s * .12, -1, 0).addScaledVector(dir, -dir.dot(v(-s * .12, -1, 0))).normalize()), wrist = v();
    // The little finger is the shortest, so the hand goes by it more than by the others.
    for (const digit of FINGERS) wrist.addScaledVector(home[digit].clone().sub(hand.tip(digit, { wrist: v(), turn })), digit === 'pinky' ? .4 : .2);
    wrist.y += HOVER;
    return { wrist, turn };
  };
  let low = -.3, high = .75;
  const rests = desk.height + .043 * scale;
  for (let i = 0; i < 20; i++) { const mid = (low + high) / 2; if (at(mid).wrist.y > rests) low = mid; else high = mid; }
  const placed = at(low), lift = desk.height + .004 - hand.lowest(placed, [5]);
  if (lift > 0) placed.wrist.y += lift;
  return { ...placed, base, home };
}

// The hull of a mouse: |x/a|^n + |y/b|^n + |z/c|^n = 1 above the table.
function hullOf({ size: [a, b, c], round: n }) {
  const flat = [a, b, c];
  return { distance(p) {
    if (p[1] < 0) return { gap: p[1], normal: [0, 1, 0] };
    const q = p.map((x, k) => abs(x) / flat[k]), whole = max(1e-3, q.reduce((sum, x) => sum + x ** n, 0) ** (1 / n)), slope = q.map((x, k) => sign(p[k]) * (x / whole) ** (n - 1) / flat[k]), steep = hypot(...slope) || 1;
    const gap = (whole - 1) / steep;
    return p[1] < gap ? { gap: p[1], normal: [0, 1, 0] } : { gap, normal: slope.map(x => x / steep) };
  }, over: (x, z) => b * max(0, 1 - abs(x / a) ** n - abs(z / c) ** n) ** (1 / n) };
}

// The palm on the back of the mouse, a finger on each button, and the others at its sides.
function onMouse(hand, mouse) {
  const { side, skin, model, scale } = hand, s = signOf(side), { size: [a, b, c], position } = mouse, hull = hullOf(mouse), centre = v(...position);
  const base = anglesOf(model, { index: { mcp: 14, pip: 24, dip: 8, spread: 4 }, middle: { mcp: 14, pip: 26, dip: 9, spread: -1 }, ring: { mcp: 24, pip: 40, dip: 16, spread: -4 }, pinky: { mcp: 28, pip: 40, dip: 16, spread: -8 }, thumb: { abduct: 2, flex: -13, roll: 14, mcp: 6, ip: 8 } });
  const dir = v(-s * .02, .16, 1).normalize(), down = v(-s * .14, -1, 0), turn = handFrame(model, dir, down.addScaledVector(dir, -dir.dot(down)).normalize());
  poseSkin(skin, base);
  const pad = digit => hand.place(patchPoint(skin, patch(skin, digit + '.distal.pad')), { wrist: v(), turn });
  const on = (x, z) => v(x * a, hull.over(x * a, z * c), z * c), wrist = v();
  const spots = { index: on(-s * .42, .66), middle: on(s * .38, .7) };
  for (const digit of ['index', 'middle']) wrist.add(spots[digit]).sub(pad(digit));
  wrist.divideScalar(2);
  const palm = Array.from({ length: skin.count }, (_, i) => i).filter(i => skin.region[i] === 5), p = v();
  const gap = y => palm.reduce((least, i) => min(least, hull.distance(p.fromArray(skin.posed, 3 * i).multiplyScalar(scale).applyQuaternion(turn).add(wrist).setY(p.y - wrist.y + y).toArray()).gap), Infinity);
  let low = 0, high = .14;
  for (let i = 0; i < 16; i++) { const mid = (low + high) / 2; if (gap(mid) < -.001) low = mid; else high = mid; }
  wrist.y = high;
  const back = turn.clone().invert(), inHand = q => q.clone().sub(wrist).applyQuaternion(back).divideScalar(scale);
  const distance = (P, i) => {
    const near = hull.distance(p.fromArray(P, i).multiplyScalar(scale).applyQuaternion(turn).add(wrist).toArray());
    return { gap: near.gap / scale, normal: v(...near.normal).applyQuaternion(back).toArray() };
  };
  const spot = (place, point, slide) => ({ place, slide, point: inHand(point), normal: v(...hull.distance(point.toArray()).normal).applyQuaternion(back) });
  const flank = (x, y, z) => { const wide = a * max(0, 1 - y ** mouse.round - abs(z) ** mouse.round) ** (1 / mouse.round); return v(x * wide, y * b, z * c); };
  const values = Float64Array.from(base);
  relax(skin, values, base.slice(), [], { steps: 34, stride: .08, loose: 1.7, object: { distance, held: [0, 1, 2, 3, 4], spots: [
    spot('index.distal.pad', spots.index, 1), spot('middle.distal.pad', spots.middle, 1), spot('thumb.distal.pad', flank(-s, .4, 0), 1), spot('ring.distal.pad', flank(s, .42, .42), 2), spot('pinky.distal.pad', flank(s, .3, .08), 2)] } });
  return { wrist: wrist.add(centre), turn, values, centre };
}

// The arm behind a hand that moves about on the desk by up to `range` metres: its
// joint controls at nine places, and how they change as the trunk leans.
function armOver(human, { side, show, goal, range: [wide, deep], desk, lean }) {
  const { skeleton } = human, read = createArmReader(skeleton), s = side[0], sg = signOf(side), at = name => human.bones[name + '_' + s].getWorldPosition(v());
  let swing = 0;
  const solve = (x, z) => {
    const target = goal(x * wide, z * deep), shoulder = at('upperarm');
    const elbowPole = shoulder.clone().lerp(target.position, .5).add(v(sg * sin(swing), -cos(swing), -.25).multiplyScalar(.3));
    const arm = solveHandChain(skeleton, side, { ...target, elbowPole, elbowFixed: true }, { spine: false });
    if (arm.positionError > .004) throw new OutOfReach(`The ${side} hand misses its place on the desk by ${Math.round(1000 * arm.positionError)} mm. It is ${shoulder.distanceTo(target.position).toFixed(2)} m from the shoulder, the arm is ${(arm.shoulder.distanceTo(arm.elbow) + arm.elbow.distanceTo(arm.position)).toFixed(2)} m long. Move the chair nearer to the desk`);
  };
  // The elbow hangs as near to the body as the edge of the desk allows. On a high desk it goes out to the side.
  show(0);
  let best = { deep: Infinity }, outline;
  for (let k = 0; k <= 10; k++) {
    swing = .1 + .12 * k;
    solve(0, 0);
    human.root.updateMatrixWorld(true);
    let into = 0;
    outline ??= armOutline(skeleton, s);
    for (const { p, hand } of outline()) if (!hand && p.z > desk.edge && p.z < desk.edge + desk.depth) into = max(into, desk.height - p.y);
    if (into < best.deep - .0005) best = { deep: into, swing };
    if (into < .001) break;
  }
  if (best.deep > .025) throw new RangeError(`The desk is ${desk.height} m high, too high for the ${side} forearm of this figure on this seat: its elbow stays ${Math.round(1000 * best.deep)} mm too low`);
  swing = best.swing;
  const joints = () => { human.root.updateMatrixWorld(true); return read(s); };
  let middle;
  // Angles go on from those in the middle instead of round the other way.
  const near = controls => { if (middle) for (const name in controls) for (const key in controls[name]) controls[name][key] -= 360 * Math.round((controls[name][key] - middle[name][key]) / 360); return controls; };
  solve(0, 0);
  middle = joints();
  const nodes = [-1, 0, 1].map(z => [-1, 0, 1].map(x => { if (!x && !z) return middle; solve(x, z); return near(joints()); }));
  const [back, ahead] = [-lean, lean].map(by => { show(by); solve(0, 0); return near(joints()); });
  show(0);
  const share = u => [u * (u - 1) / 2, 1 - u * u, u * (u + 1) / 2];
  return (x, z, by) => {
    const across = share(x / wide), along = share(z / deep);
    return Object.fromEntries(Object.entries(middle).map(([name, controls]) => [name, Object.fromEntries(Object.keys(controls).map(key => {
      let sum = by / lean * (ahead[name][key] - back[name][key]) / 2;
      for (let i = 0; i < 3; i++) for (let k = 0; k < 3; k++) sum += along[i] * across[k] * nodes[i][k][name][key];
      return [key, sum];
    }))]));
  };
}

// From one stop to the next, at rest at each: [{ t, at: [...] }].
function through(stops) {
  return t => {
    let low = 0, high = stops.length - 1;
    if (t <= stops[0].t) return stops[0].at;
    if (t >= stops[high].t) return stops[high].at;
    while (high - low > 1) { const mid = low + high >> 1; if (stops[mid].t <= t) low = mid; else high = mid; }
    const a = stops[low], b = stops[high], u = ease((t - a.t) / (b.t - a.t));
    return a.at.map((x, i) => x + u * (b.at[i] - x));
  };
}

// When which key goes down. People type words in bursts and wait between sentences.
function rhythm(text, keys, seed) {
  const key = keyOf('typing ' + seed, 27), spacer = draw(key, 0) < .75 ? 'right' : 'left', pace = .19 + .07 * draw(key, 1), strokes = [], last = {};
  let t = .9;
  [...text.toLowerCase()].forEach((name, i, all) => {
    const by = FINGER.get(name);
    if (!by || !keys[name]) throw new RangeError(`No finger for ${JSON.stringify(name)} on this keyboard. Expected ${[...FINGER.keys()].filter(k => keys[k]).join(' ')}`);
    const side = name === ' ' ? spacer : by.side, { digit } = by, before = all[i - 1], u = 2 * draw(key, 10 + i) - 1;
    let wait = pace * Math.exp(.34 * u);
    if (strokes.length && strokes.at(-1).side !== side) wait *= .82;
    if (before === ' ') wait += .05 + (draw(key, 5000 + i) < .16 ? .55 : 0);
    if (before === ',') wait += .25;
    if (before === '.') wait += .8;
    t = max(t + wait, (last[side + digit] ?? 0) + (before === name ? .15 : .19));
    last[side + digit] = t;
    strokes.push({ t, name, side, digit });
  });
  return { strokes, duration: t + 1.6 };
}

// Where the eyes rest: fixations in metres over the screen, or on a thing.
const jumping = stops => t => {
  let k = stops.findLastIndex(stop => stop.t <= t);
  if (k < 1) return stops[max(k, 0)].at;
  return stops[k - 1].at.clone().lerp(stops[k].at, ease((t - stops[k].t) / .045));
};

// `seat` is the height of the seat, `backrest` and `legs` are as in planSitting.
// `desk` is { height, edge } with `depth`: how high its top is and where its near edge
// runs, along X. `keyboard` is { keys, travel }, each key { at } with the middle of its
// top, `mouse` { side, position, size, round } and `monitor` { position, width, height }.
// The layout of createDesk has all of them. `hand` holds the mouse.
// Who cannot reach the desk from the backrest sits up without it.
// Returns `duration`, after which it begins again, `pose(t)` for setPose, and
// `props(t)`: the keys that are down and the place of the mouse.
export function planDeskWork(human, options = {}) {
  if (!options.backrest) return plan(human, options, 'free');
  try { return plan(human, options, 'back'); } catch (error) {
    if (!(error instanceof OutOfReach)) throw error;
    return plan(human, options, 'free');
  }
}

function plan(human, { seat = .45, root = {}, backrest, legs, desk, keyboard, mouse, monitor, task = 'typing', hand = mouse?.side ?? 'right', text, seed = 0, ...unknown }, sits) {
  checkObjectOptions(unknown, ['seat', 'root', 'backrest', 'legs', 'desk', 'keyboard', 'mouse', 'monitor', 'task', 'hand', 'text', 'seed']);
  if (!['typing', 'mouse', 'reading'].includes(task)) throw new RangeError(`Unknown task ${task}. Expected typing, mouse, reading`);
  if (hand !== 'left' && hand !== 'right') throw new RangeError('Expected hand as left or right');
  if (!(desk?.height > seat && Number.isFinite(desk.edge))) throw new RangeError('Expected desk as { height, edge } in metres, higher than the seat');
  if (task === 'typing' && !keyboard?.keys) throw new RangeError('Typing needs a keyboard as { keys }. createDesk lays one out');
  if (task === 'mouse' && !mouse) throw new RangeError('Work with the mouse needs mouse as { position, size, round }. createDesk lays one out');
  if (text != null && task !== 'typing') throw new RangeError('Expected text only for typing');
  adultsOnly(human, 'Desk work');
  desk = { depth: .7, thickness: .025, ...desk };
  const noise = channel => sampleMotorNoise(0, { seed: 'desk ' + seed, channel }).value, chance = keyOf('desk ' + seed, 27), pick = (slot, low, high) => low + (high - low) * draw(chance, slot);
  const { pose: sitting, legs: manner } = sitDown(human, { seed, seat, root, backrest, legs: legs ?? (draw(chance, 0) < .5 ? 'even' : 'split') }, sits);
  const at = name => human.bones[name].getWorldPosition(v()), knee = max(at('calf_l').y, at('calf_r').y) + .06, room = desk.height - desk.thickness;
  if (knee > room) throw new RangeError(`The knees come up to ${knee.toFixed(2)} m and the desk leaves ${room.toFixed(2)} m. Raise the desk or lower the seat`);

  // The trunk faces the screen, with most of the work of looking left to the eyes.
  const screen = v(...monitor?.position ?? [0, desk.height + .3, desk.edge + .6]), wide = monitor?.width ?? .5, high = monitor?.height ?? .3, eyes = at('eye_l').lerp(at('eye_r'), .5), { spine } = sitting.joints;
  const down = Math.atan2(eyes.y - screen.y, screen.z - eyes.z) * degrees;
  const joints = { ...sitting.joints, spine: { ...spine, twist: clamp(spine.twist, -2, 2) }, head: { yaw: clamp(4 * noise(1), -5, 5), pitch: .55 * down + 2 - spine.lean + 1.5 * noise(2), tilt: clamp(1.5 * noise(3), -3, 3) } };
  const base = { ...sitting, joints }, LEAN = 1.5;
  const show = by => { human.setPose({ ...base, joints: { ...joints, spine: { ...joints.spine, lean: joints.spine.lean + by } } }); human.root.updateMatrixWorld(true); };
  show(0);

  const hands = {}, prepare = side => handAt(human, side), still = () => [0, 0];
  const fixed = (side, { wrist, turn, values }) => ({ arm: armOver(human, { side, show, desk, lean: LEAN, range: [.01, .01], goal: (x, z) => ({ position: wrist.clone().add(v(x, 0, z)), quaternion: turn }) }), move: still, fingers: () => values });

  function typing(side, strokes) {
    const h = prepare(side), { keys, travel = .0025 } = keyboard, { model } = h, ready = overKeys(h, keys, desk), known = new Map(), extra = new Map();
    // The hand goes part of the way to a key and the finger the rest, or as far as it gets.
    const shift = (digit, name) => { const [x, z] = extra.get(digit + name) ?? [0, 0]; return digit === 'thumb' ? [x, z] : [x + .6 * (keys[name].at[0] - ready.home[digit].x), z + .68 * (keys[name].at[2] - ready.home[digit].z)]; };
    const solve = (digit, name, over) => {
      const id = digit + name + over;
      if (!known.has(id)) {
        // The stroke tells how far the hand goes along.
        if (over > 0 && over !== HOVER) solve(digit, name, -travel);
        const goal = v(...keys[name].at);
        // The thumb comes down on the bar where it is.
        if (digit === 'thumb') { poseSkin(h.skin, ready.base); const own = h.tip('thumb', ready).x; goal.x += clamp(own - goal.x, .012 - keys[name].width / 2, keys[name].width / 2 - .012); }
        goal.y += over;
        let found;
        for (let pass = 0; pass < 4; pass++) {
          const [dx, dz] = over === HOVER ? [0, 0] : shift(digit, name);
          found = reachWith(h, ready.base, digit, goal, { turn: ready.turn, wrist: ready.wrist.clone().add(v(dx, 0, dz)) });
          if (over > 0 || found.miss.length() < .001) break;
          const [x, z] = extra.get(digit + name) ?? [0, 0];
          extra.set(digit + name, [x - .8 * found.miss.x, z - .8 * found.miss.z + (found.miss.y > .001 ? .5 * found.miss.y : 0)]);
        }
        known.set(id, model.angles.filter(a => a.digit === digit).map(a => found.values[a.index]));
      }
      return known.get(id);
    };
    const mine = strokes.filter(stroke => stroke.side === side), tracks = DIGITS.map(digit => {
      const home = REACH[side][digit][0], rest = solve(digit, home, HOVER), stops = [{ t: 0, at: rest }], own = mine.filter(stroke => stroke.digit === digit);
      own.forEach(({ t, name }, i) => {
        const from = own[i - 1] ? own[i - 1].t + HELD : 0, next = own[i + 1]?.t ?? Infinity, top = max(t - STRIKE, from + .035);
        // At rest until the finger rises for this key.
        if (top - .16 > stops.at(-1).t) stops.push({ t: top - .16, at: rest });
        stops.push({ t: top, at: solve(digit, name, RISE) }, { t, at: solve(digit, name, -travel) }, { t: t + HELD, at: solve(digit, name, -travel) });
        if (next - STRIKE > t + HELD + LEAVE) stops.push({ t: t + HELD + LEAVE, at: rest });
      });
      return through(stops);
    });
    // The hand stays where it is while a finger is on its key.
    const way = [{ t: 0, at: [0, 0] }];
    mine.forEach(({ t, name, digit }, i) => {
      const to = shift(digit, name), next = mine[i + 1]?.t ?? Infinity;
      if (t - .5 > way.at(-1).t) { if (way.at(-1).t + .35 < t - .3) way.push({ t: way.at(-1).t + .35, at: [0, 0] }); way.push({ t: t - .3, at: [0, 0] }); }
      way.push({ t: max(way.at(-1).t + .01, t - .015), at: to }, { t: min(t + HELD, next - .06), at: to });
    });
    way.push({ t: way.at(-1).t + .5, at: [0, 0] });
    const slots = DIGITS.map(digit => model.angles.filter(a => a.digit === digit).map(a => a.index));
    return { arm: armOver(human, { side, show, desk, lean: LEAN, range: [.035, .05], goal: (x, z) => ({ position: ready.wrist.clone().add(v(x, 0, z)), quaternion: ready.turn }) }), move: through(way.filter((stop, i) => !i || stop.t > way[i - 1].t)),
      fingers: t => { const values = Float64Array.from(ready.base); tracks.forEach((track, d) => track(t).forEach((x, i) => { values[slots[d][i]] = x; })); return values; } };
  }

  // The mouse turns with the forearm as it goes to the side.
  const turned = x => -x / .34 * .5;
  function steering(side, move, clicks) {
    const h = prepare(side), held = onMouse(h, mouse), away = held.wrist.clone().sub(held.centre), press = h.model.find['index.mcp'].index, roll = h.model.find['index.pip'].index;
    return { arm: armOver(human, { side, show, desk, lean: LEAN, range: [.035, .025], goal: (x, z) => {
      const about = new Quaternion().setFromAxisAngle(v(0, 1, 0), turned(x));
      return { position: away.clone().applyQuaternion(about).add(held.centre).add(v(x, 0, z)), quaternion: about.multiply(held.turn) };
    } }), move, fingers: t => {
      const values = Float64Array.from(held.values);
      for (const { t: when, scroll } of clicks) {
        const u = t - when;
        if (scroll) values[roll] += .09 * sin(2 * PI * u / .5) * ease(u / .1) * (1 - ease((u - .9) / .1));
        else values[press] += .022 * (ease(u / .06) - ease((u - .09) / .08));
      }
      return values;
    } };
  }
  const onDesk = side => {
    const s = signOf(side), { target, values } = restOnTable(human, side, v(root.x ?? 0, 0, 0).add(v(s * .17, desk.height + .001, desk.edge + .17)), .6);
    return fixed(side, { wrist: target.position, turn: target.quaternion, values });
  };

  let duration, strokes = [], move = still, look;
  // Text runs from the left of the reader to the right, which is towards -X.
  const spot = (across, up) => screen.clone().add(v(-across * wide / 2, up * high / 2, 0));
  if (task === 'typing') {
    ({ strokes, duration } = rhythm(text ?? TEXTS[Math.floor(3 * draw(chance, 1))], keyboard.keys, seed));
    for (const side of ['left', 'right']) hands[side] = typing(side, strokes);
    // The eyes follow what appears on the screen, and look at the keys now and then.
    const stops = [{ t: 0, at: spot(-.6, .3) }], keysAt = v(0, desk.height + .02, desk.edge + .165);
    let next = pick(2, 3, 6), row = 0;
    strokes.forEach(({ t, name }, i) => {
      if (name !== ' ' && i) return;
      const along = i % 46 / 46;
      row = Math.floor(i / 46);
      if (t > next && t < duration - 2.5) { stops.push({ t, at: keysAt.clone().add(v(pick(100 + i, -.06, .06), 0, 0)) }, { t: t + .55, at: spot(-.6 + 1.1 * along, .3 - .16 * row) }); next = t + pick(200 + i, 5, 9); }
      else if (t > stops.at(-1).t + .25) stops.push({ t, at: spot(-.6 + 1.1 * along, .3 - .16 * row) });
    });
    stops.push({ t: max(duration - .6, stops.at(-1).t + .2), at: stops[0].at });
    look = jumping(stops);
  } else {
    const clicks = [], stops = [{ t: 0, at: spot(0, .1) }];
    if (task === 'mouse') {
      const way = [{ t: 0, at: [0, 0] }];
      let t = .5;
      for (let i = 0; i < 8; i++) {
        const to = i === 7 ? [0, 0] : [pick(20 + 4 * i, -.03, .03), pick(21 + 4 * i, -.018, .02)], from = way.at(-1).at, far = hypot(to[0] - from[0], to[1] - from[1]), long = .38 + 9 * far;
        // The eyes are there before the pointer is.
        stops.push({ t: t - .15, at: spot(-to[0] / .038, to[1] / .025) });
        way.push({ t, at: from }, { t: t + long, at: to });
        if (i !== 7) clicks.push({ t: t + long + .18 });
        t += long + pick(22 + 4 * i, .6, 1.8);
      }
      duration = t;
      move = through(way);
    } else {
      // Lines from the top down, three or four looks on each.
      let t = .4;
      for (let line = 0; line < 9; line++) {
        const looks = 3 + Math.floor(1.99 * draw(chance, 60 + line));
        for (let k = 0; k < looks; k++, t += pick(300 + 8 * line + k, .2, .32)) stops.push({ t, at: spot(-.62 + 1.1 * k / (looks - 1), .62 - .13 * line) });
        if (line === 4) clicks.push({ t: t - .5, scroll: true });
      }
      duration = t + .8;
      stops.push({ t: duration - .4, at: stops[0].at });
    }
    look = jumping(stops);
    const free = other(hand);
    hands[hand] = mouse ? steering(hand, move, clicks) : onDesk(hand);
    hands[free] = keyboard?.keys && (task === 'mouse' || !mouse) ? typing(free, []) : onDesk(free);
  }
  human.setPose(base);

  const wrap = t => { if (!Number.isFinite(t)) throw new TypeError('Expected a finite time'); return t - duration * Math.floor(t / duration); };
  return { task, duration, legs: manner,
    pose(time) {
      const t = wrap(time), sway = clamp(.45 * sampleMotorNoise(time, { seed: 'desk ' + seed, channel: 'lean', fastest: .4 }).value, -1.4, 1.4), target = look(t);
      // The head goes a little of the way with the eyes, and after them.
      const slow = [0, .06, .12, .18, .24].reduce((sum, late) => sum.addScaledVector(look(max(0, t - late)), .2), v()), dips = Math.atan2(eyes.y - slow.y, slow.z - eyes.z) * degrees - down, across = Math.atan2(slow.x - eyes.x, slow.z - eyes.z) * degrees;
      const arms = {}, fingers = {};
      for (const [side, { arm, move, fingers: bent }] of Object.entries(hands)) {
        Object.assign(arms, arm(...move(t), sway));
        fingers[side] = namedAngles(handSkin(human.skeleton, side).model, bent(t));
      }
      const { head } = joints, stir = channel => sampleMotorNoise(time, { seed: 'desk ' + seed, channel, fastest: .8 }).value;
      return { ...base, fingers, gaze: { target: target.toArray(), headWeight: 0 }, joints: { ...joints, ...arms, spine: { ...joints.spine, lean: joints.spine.lean + sway },
        head: { yaw: head.yaw + .25 * across + .6 * stir('yaw'), pitch: head.pitch - sway + .3 * dips + .5 * stir('pitch'), tilt: head.tilt + .5 * stir('tilt') } } };
    },
    props(time) {
      const t = wrap(time), keys = {};
      for (const { t: when, name } of strokes) {
        const u = t - when;
        if (u < -STRIKE || u > HELD + LEAVE) continue;
        // As deep as the finger is.
        const travel = keyboard.travel ?? .0025, deep = u < 0 ? (ease((u + STRIKE) / STRIKE) * (RISE + travel) - RISE) / travel : 1 - ease((u - HELD) / LEAVE) * (HOVER + travel) / travel;
        if (deep > 0) keys[name] = max(keys[name] ?? 0, min(1, deep));
      }
      if (!mouse) return { keys };
      const [x, z] = move(t);
      return { keys, mouse: { position: [mouse.position[0] + x, mouse.position[1], mouse.position[2] + z], yaw: turned(x) } };
    } };
}
