// Fit a handshape to a figure's own hand. The skin decides where digits meet.
import { HANDSHAPES, LETTERS, makeRoom, nearestHand, preparedHandshape } from '../shared/hand-library.mjs';
import { handModel, anglesOf, namedAngles, DIGITS, FINGERS } from '../shared/hand-model.mjs';
import { handSkin, overlap, patch, patchNormal, patchPoint, poseSkin, relax, relaxing } from '../shared/hand-contact.mjs';
import { anyLongNails } from '../shared/nail-reach.mjs';
import { finish } from '../shared/pose-grid.mjs';

const DEG = Math.PI / 180;
// Hands whose bones differ less than this share the stored angles.
const SAME = .002;

export function readHandshape(shape) {
  if (typeof shape !== 'string') return shape;
  const found = HANDSHAPES[shape] ?? LETTERS[shape];
  if (!found) throw new RangeError('Unknown handshape ' + shape);
  return found;
}

// The stored grips of the hand most like this one, mixed for a bar of this
// radius. Null when the hand lacks digits.
export function preparedWrap(model, radius) {
  const like = nearestHand(model, ({ wraps }) => wraps);
  if (!like) return null;
  const { wraps } = like, r = radius / model.bind.middle_01.p.length();
  let k = wraps.findIndex(w => w.radius >= r);
  if (k < 0) k = wraps.length - 1;
  const b = wraps[k], a = wraps[Math.max(0, k - 1)], share = b === a ? 0 : Math.min(1, (r - a.radius) / (b.radius - a.radius));
  return Float64Array.from(a.angles, (value, i) => value + share * (b.angles[i] - value));
}

// Fingers that touch nothing give way to rings.
function roomFor(model, values, wanted) {
  const touching = FINGERS.flatMap((name, i) => wanted.some(({ a, b }) => a.startsWith(name) || b.startsWith(name)) ? [i] : []);
  return touching.length ? makeRoom(model, values, touching[0], touching.at(-1)) : makeRoom(model, values);
}

// Close the hand round a bar that lies across the roots of the fingers, with
// the thumb coming round from the other side. Starts from the angles of a
// slightly thinner bar when given, so that the thumb stays outside the fingers.
export function planWrap(skeleton, side, radius, thinner) {
  const model = handModel(skeleton, side), skin = handSkin(skeleton, side), { along, normal } = model.palm;
  const open = anglesOf(model, { ...HANDSHAPES.flat.angles, thumb: { abduct: 30, flex: -22, roll: 10, mcp: 0, ip: 0 } });
  const curl = Math.min(1, .022 / radius);
  const wish = anglesOf(model, { index: { mcp: 40 + 35 * curl, pip: 35 + 50 * curl, dip: 25 + 35 * curl, spread: 2 }, middle: { mcp: 42 + 36 * curl, pip: 36 + 52 * curl, dip: 25 + 35 * curl, spread: 0 },
    ring: { cup: 4, mcp: 42 + 36 * curl, pip: 36 + 52 * curl, dip: 25 + 35 * curl, spread: -3 }, pinky: { cup: 10, mcp: 42 + 36 * curl, pip: 34 + 48 * curl, dip: 24 + 32 * curl, spread: -8 },
    thumb: { abduct: 36, flex: 4 + 16 * curl, roll: 24, mcp: 12 + 16 * curl, ip: 14 + 24 * curl } });
  // Rest the bar on the palm and the roots of the stretched fingers.
  const x = model.bind.middle_01.p.dot(along) - .008;
  const of = (axis, at, p = skin.posed) => p[at] * axis.x + p[at + 1] * axis.y + p[at + 2] * axis.z;
  poseSkin(skin, open);
  let y = -Infinity;
  for (let i = 0; i < skin.count; i++) if (skin.region[i]) {
    const off = of(along, 3 * i) - x;
    if (Math.abs(off) < radius) y = Math.max(y, of(normal, 3 * i) + Math.sqrt(radius ** 2 - off ** 2));
  }
  const distance = (points, at) => {
    const a = of(along, at, points) - x, b = of(normal, at, points) - y, r = Math.hypot(a, b) || 1e-9;
    return { gap: r - radius, normal: [(a * along.x + b * normal.x) / r, (a * along.y + b * normal.y) / r, (a * along.z + b * normal.z) / r] };
  };
  const values = Float64Array.from(thinner ?? open), start = Float64Array.from(open), count = 20;
  if (!thinner) for (let k = 1; k <= count; k++) {
    for (let i = 0; i < start.length; i++) start[i] = open[i] + (wish[i] - open[i]) * k / count;
    relax(skin, values, start, [], { steps: 6, stride: .05, loose: .6, object: { distance } });
  }
  relax(skin, values, wish, [], { steps: 60, stride: .05, loose: 1.6, object: { distance, held: DIGITS.map((_, i) => i) } });
  const sunk = Math.max(...skin.region.map((r, i) => r === DIGITS.length ? 0 : -distance(skin.posed, 3 * i).gap));
  return { model, values, overlap: overlap(skin), sunk };
}

// Solve once per shape and hand. The answer holds angles, not a pose, so it can
// be applied, blended or stored. It depends on the shape and the figure alone.
// More `tries` start from neighbouring thumbs and keep the best meeting.
// `near` holds angles solved for a similar hand: the shape then settles from there.
export const planHandshape = (...given) => finish(planningHandshape(...given));
// The same in short steps.
export function* planningHandshape(skeleton, side, shape, { tries = 1, near } = {}) {
  // Working round long nails takes seconds, so those plans are kept.
  if (near || !anyLongNails(skeleton, side[0])) return yield* findHandshape(skeleton, side, shape, tries, near);
  const model = handModel(skeleton, side), key = readHandshape(shape);
  if (!kept.has(model)) kept.set(model, new WeakMap());
  const own = kept.get(model);
  if (!own.get(key)?.[tries]) own.set(key, { ...own.get(key), [tries]: yield* findHandshape(skeleton, side, shape, tries) });
  const plan = own.get(key)[tries];
  return { ...plan, values: plan.values.slice() };
}

const kept = new WeakMap();
function* findHandshape(skeleton, side, shape, tries, near) {
  const { angles = {}, contacts: wanted = [], lie = [], lead, via, press } = readHandshape(shape), all = [...wanted, ...lie], model = handModel(skeleton, side), skin = handSkin(skeleton, side);
  const wish = anglesOf(model, angles, neutral(model));
  if (!skin) return { model, values: wish, contacts: [], overlap: null };
  const stored = preparedHandshape(model, shape);
  if (stored?.difference < SAME) {
    const values = roomFor(model, stored.values, wanted);
    if (!skin.nails || (yield* makeWay(skin, values, wanted, press, lie))) return { model, values, ...report(skin, values, wanted) };
  } else if (stored && !near) {
    // A hand of other proportions settles from the angles of the most similar one.
    const values = roomFor(model, stored.values.slice(), wanted);
    if (yield* settled(skin, values, wanted, press, lie)) return { model, values, ...report(skin, values, wanted) };
  }
  if (near) {
    const values = Float64Array.from(near), goals = all.map(goal => ({ ...goal }));
    yield* relaxing(skin, values, wish, goals, { easy: true, steps: 12, loose: goals.length ? 1.8 : 1 });
    return { model, values, ...report(skin, values, wanted) };
  }
  let best = null;
  for (const change of detours.slice(0, tries)) {
    const from = wish.slice();
    for (const [name, by] of Object.entries(change)) {
      const a = model.find['thumb.' + name];
      from[a.index] = Math.max(a.low, Math.min(a.easy, wish[a.index] + by * DEG));
    }
    const values = yield* close(skin, from, all, lead, via, press);
    roomFor(model, values, wanted);
    const plan = { model, values, ...report(skin, values, wanted) };
    // Millimetres off the place, tens of degrees off the asked angles.
    let miss = 200 * Math.max(0, plan.overlap.digits - (press?.digits ?? 0) - .00045) * 1e3 + 200 * Math.max(0, plan.overlap.palm - (press?.palm ?? 0) - .0012) * 1e3;
    plan.contacts.forEach(({ distance, gap, facing }, i) => {
      const { slide = 1, face = 1, weight = 1 } = wanted[i];
      miss += Math.max(weight, .5) * (6 * Math.max(0, Math.abs(gap - (wanted[i].gap ?? 0)) * 1e3 - .3) + slide * (distance - (wanted[i].gap ?? 0)) * 1e3 + face * facing / 20);
    });
    values.forEach((value, i) => { miss += .5 * ((value - wish[i]) / (20 * DEG)) ** 2; });
    if (!best || miss < best.miss) best = { plan, miss };
  }
  return best.plan;
}

// The stored angles are those of short nails. Long ones that only graze the
// skin get out of its way from there. False if they went in too deep for that.
const SCRATCH = .0002;
function* makeWay(skin, values, wanted, { digits = 0, palm = 0 } = {}, lie = []) {
  return overlap(skin, values).nails <= SCRATCH || (yield* settled(skin, values, wanted, { digits, palm }, lie));
}
// Move solved angles by as little as this hand needs. A clenched hand keeps
// squeezing meanwhile. Whether they still hold.
function* settled(skin, values, wanted, { digits = 0, palm = 0, angles = {} } = {}, lie = []) {
  yield* relaxing(skin, values, anglesOf(skin.model, angles, values), [...wanted, ...lie].map(goal => ({ ...goal })), { easy: true, steps: 40, loose: 1.8, hollow: palm > 0, press: { digits, palm } });
  const { contacts, overlap: left } = report(skin, values, wanted);
  return left.nails <= SCRATCH && left.digits < digits + .0005 && left.palm < palm + .0012 && contacts.every(({ gap }, i) => Math.abs(gap - (wanted[i].gap ?? 0)) < digits + .001);
}

const detours = [{}, { abduct: 8 }, { abduct: -8 }, { flex: 8 }, { flex: -8 }, { roll: 12 }, { roll: -12 }, { mcp: 14, ip: -14 }, { mcp: -14, ip: 14 },
  { abduct: 8, flex: -8, mcp: 14 }, { abduct: -8, flex: 8, ip: -14 }, { flex: 12, roll: 12, ip: 14 }];

function neutral(model) {
  return anglesOf(model, HANDSHAPES.relaxed.angles);
}

function report(skin, values, goals) {
  poseSkin(skin, values);
  const contacts = goals.map(({ a, b }) => {
    const [p, q] = [a, b].map(n => patchPoint(skin, patch(skin, n))), [n, m] = [a, b].map(x => patchNormal(skin, patch(skin, x)));
    return { a, b, distance: p.distanceTo(q), gap: p.sub(q).dot(m), facing: Math.acos(Math.max(-1, Math.min(1, -n.dot(m)))) / DEG };
  });
  return { contacts, overlap: overlap(skin) };
}

// How high above its place a pad stops on the way in, and how freely the joints leave the wish there.
const HIGH = [[.022, 1.2], [.010, 1.5], [.002, 1.8]];
function* close(skin, wish, wanted, lead, via, press) {
  const { model } = skin, { angles } = model, goals = wanted.map(goal => ({ ...goal })), hollow = !!press;
  const first = lead ?? DIGITS, open = Float64Array.from(wish), start = Float64Array.from(wish);
  // Begin with every digit clear of the others: fingers half open, thumb out.
  for (const a of angles) {
    if (a.control === 'mcp' && a.digit !== 'thumb') open[a.index] = Math.min(wish[a.index], .35 * wish[a.index]);
    if (a.control === 'pip' || a.control === 'dip') open[a.index] = .4 * wish[a.index];
    if (a.control === 'spread') open[a.index] = wish[a.index] + ({ index: 6, middle: 0, ring: -5, pinky: -10 })[a.digit] * DEG;
  }
  // Fingers that close first find the thumb beside the palm. It then comes
  // round in front of them.
  const last = lead && !lead.includes('thumb');
  const place = (values, spot) => values.set(anglesOf(model, { thumb: spot }, values));
  place(open, last ? { abduct: -8, flex: -24, roll: 0, mcp: 0, ip: 0 } : { abduct: 20, flex: -12, roll: 0, mcp: 0, ip: 0 });
  // A shape with crossed fingers says where they start from.
  if (via) open.set(anglesOf(model, via, open));
  const values = Float64Array.from(open), groups = lead ? [first, DIGITS.filter(d => !first.includes(d))] : [DIGITS];
  const go = function* (from, to, count) {
    for (let k = 1; k <= count; k++) {
      for (let i = 0; i < start.length; i++) start[i] = from[i] + (to[i] - from[i]) * k / count;
      yield* relaxing(skin, values, start, [], { easy: true, steps: 6, loose: .6, hollow });
    }
  };
  // Two pinches that differ in their width alone begin alike, and the last beginning is kept.
  const wide = goals.every(({ gap = 0 }) => gap <= HIGH[0][0]), key = JSON.stringify([[...wish], wanted.map(({ gap, ...goal }) => goal), lead, via, hollow, wide]), begun = skin.begun?.key === key;
  if (begun) values.set(skin.begun.values);
  else for (const [g, group] of groups.entries()) {
    const to = Float64Array.from(wish);
    for (const a of angles) if (!g && !group.includes(a.digit)) to[a.index] = open[a.index];
    if (g && last) {
      const above = Float64Array.from(wish);
      place(above, { abduct: 20, flex: -16, mcp: 0, ip: 0 });
      yield* go(Float64Array.from(values), above, 8);
    }
    yield* go(Float64Array.from(values), to, 14);
  }
  // Come in from above the place, then settle on it.
  if (!begun && !wide) skin.begun = { key, values: values.slice() };
  if (goals.length) for (const [k, [height, loose]] of HIGH.entries()) {
    if (!k && begun && wide) continue;
    yield* relaxing(skin, values, wish, goals.map(goal => ({ ...goal, gap: Math.max(height, goal.gap ?? 0) })), { easy: true, steps: 30, loose, hollow });
    if (!k && wide) skin.begun = { key, values: values.slice() };
  }
  yield* relaxing(skin, values, wish, goals, { easy: true, steps: 40, loose: goals.length ? 1.8 : 1, hollow });
  // A clenched hand squeezes its flesh.
  if (press) {
    const tight = anglesOf(model, press.angles ?? {}, wish);
    for (const soft of [.5, 1]) yield* relaxing(skin, values, tight, goals, { easy: true, steps: 40, loose: goals.length ? 1.8 : 1, hollow, press: { digits: soft * press.digits, palm: soft * press.palm } });
  }
  return values;
}

// Pose one hand. Returns the reached angles in degrees and the measured contacts.
export function solveHandshape(skeleton, side, shape) {
  const plan = planHandshape(skeleton, side, shape);
  plan.model.apply(plan.values);
  return { angles: namedAngles(plan.model, plan.values), contacts: plan.contacts, overlap: plan.overlap };
}
