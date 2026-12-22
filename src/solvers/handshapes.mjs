// Fit a handshape to a figure's own hand. The skin decides where digits meet.
import { HANDSHAPES, LETTERS } from '../shared/hand-library.mjs';
import PREPARED from '../shared/handshape-angles.mjs';
import { handModel, handLengths, anglesOf, namedAngles, DIGITS } from '../shared/hand-model.mjs';
import { handSkin, overlap, patch, patchNormal, patchPoint, poseSkin, relax } from './hand-contact.mjs';

const DEG = Math.PI / 180;
// Hands whose bones differ less than this share the stored angles.
const SAME = .002;

function read(shape) {
  if (typeof shape !== 'string') return shape;
  const found = HANDSHAPES[shape] ?? LETTERS[shape];
  if (!found) throw new RangeError('Unknown handshape ' + shape);
  return found;
}

// The stored angles of a named shape for the hand most like this one, and how
// far apart the two are. Null when the hand lacks digits or the shape is new.
export function preparedHandshape(model, name) {
  const like = typeof name === 'string' && nearest(model, ({ angles }) => angles[name]);
  return like ? { values: Float64Array.from(like.angles[name]), difference: like.difference } : null;
}

function nearest(model, has) {
  if (!model.complete) return null;
  const own = handLengths(model);
  let best = null;
  for (const hand of PREPARED) {
    if (hand.lengths.length !== own.length || !has(hand)) continue;
    const difference = Math.max(...own.map((length, i) => Math.abs(length - hand.lengths[i])));
    if (!best || difference < best.difference) best = { ...hand, difference };
  }
  return best;
}

// The stored grips of the hand most like this one, mixed for a bar of this
// radius. Null when the hand lacks digits.
export function preparedWrap(model, radius) {
  const like = nearest(model, ({ wraps }) => wraps);
  if (!like) return null;
  const { wraps } = like, r = radius / model.bind.middle_01.p.length();
  let k = wraps.findIndex(w => w.radius >= r);
  if (k < 0) k = wraps.length - 1;
  const b = wraps[k], a = wraps[Math.max(0, k - 1)], share = b === a ? 0 : Math.min(1, (r - a.radius) / (b.radius - a.radius));
  return Float64Array.from(a.angles, (value, i) => value + share * (b.angles[i] - value));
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
  const x = model.bind.middle_01.p.dot(along) - .008, p = skin.posed;
  const of = (axis, at) => p[at] * axis.x + p[at + 1] * axis.y + p[at + 2] * axis.z;
  poseSkin(skin, open);
  let y = -Infinity;
  for (let i = 0; i < skin.count; i++) if (skin.region[i]) {
    const off = of(along, 3 * i) - x;
    if (Math.abs(off) < radius) y = Math.max(y, of(normal, 3 * i) + Math.sqrt(radius ** 2 - off ** 2));
  }
  const distance = (_, at) => {
    const a = of(along, at) - x, b = of(normal, at) - y, r = Math.hypot(a, b) || 1e-9;
    return { gap: r - radius, normal: [(a * along.x + b * normal.x) / r, (a * along.y + b * normal.y) / r, (a * along.z + b * normal.z) / r] };
  };
  const values = Float64Array.from(thinner ?? open), start = Float64Array.from(open), count = 20;
  if (!thinner) for (let k = 1; k <= count; k++) {
    for (let i = 0; i < start.length; i++) start[i] = open[i] + (wish[i] - open[i]) * k / count;
    relax(skin, values, start, [], { steps: 6, stride: .05, loose: .6, object: { distance } });
  }
  relax(skin, values, wish, [], { steps: 60, stride: .05, loose: 1.6, object: { distance, held: DIGITS.map((_, i) => i) } });
  const sunk = Math.max(...skin.region.map((r, i) => r === DIGITS.length ? 0 : -distance(null, 3 * i).gap));
  return { model, values, overlap: overlap(skin), sunk };
}

// Solve once per shape and hand. The answer holds angles, not a pose, so it can
// be applied, blended or stored. It depends on the shape and the figure alone.
// More `tries` start from neighbouring thumbs and keep the best meeting.
export function planHandshape(skeleton, side, shape, { tries = 1 } = {}) {
  const { angles = {}, contacts: wanted = [], lead } = read(shape), model = handModel(skeleton, side), skin = handSkin(skeleton, side);
  const wish = anglesOf(model, angles, neutral(model));
  if (!skin) return { model, values: wish, contacts: [], overlap: null };
  const stored = preparedHandshape(model, shape);
  if (stored?.difference < SAME) {
    return { model, values: stored.values, ...report(skin, stored.values, wanted) };
  }
  let best = null;
  for (const change of detours.slice(0, tries)) {
    const from = wish.slice();
    for (const [name, by] of Object.entries(change)) {
      const a = model.find['thumb.' + name];
      from[a.index] = Math.max(a.low, Math.min(a.high, wish[a.index] + by * DEG));
    }
    const { values, goals } = close(skin, from, wanted, lead), plan = { model, values, ...report(skin, values, goals) };
    // Millimetres off the place, tens of degrees off the asked angles.
    let miss = 200 * Math.max(0, plan.overlap.digits - .00045) * 1e3 + 200 * Math.max(0, plan.overlap.palm - .0012) * 1e3;
    plan.contacts.forEach(({ distance, gap, facing }, i) => {
      const { slide = 1, face = 1, weight = 1 } = wanted[i];
      miss += Math.max(weight, .5) * (6 * Math.max(0, Math.abs(gap) * 1e3 - .3) + slide * distance * 1e3 + face * facing / 20);
    });
    values.forEach((value, i) => { miss += .5 * ((value - wish[i]) / (20 * DEG)) ** 2; });
    if (!best || miss < best.miss) best = { plan, miss };
  }
  return best.plan;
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

function close(skin, wish, wanted, lead) {
  const { model } = skin, { angles } = model, goals = wanted.map(goal => ({ ...goal }));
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
  const place = (values, spot) => Object.entries(spot).forEach(([name, value]) => { values[model.find['thumb.' + name].index] = value * DEG; });
  place(open, last ? { abduct: -8, flex: -24, roll: 0, mcp: 0, ip: 0 } : { abduct: 30, flex: -12, roll: 0, mcp: 0, ip: 0 });
  const values = Float64Array.from(open), groups = lead ? [first, DIGITS.filter(d => !first.includes(d))] : [DIGITS];
  const go = (from, to, count) => {
    for (let k = 1; k <= count; k++) {
      for (let i = 0; i < start.length; i++) start[i] = from[i] + (to[i] - from[i]) * k / count;
      relax(skin, values, start, [], { steps: 6, loose: .6 });
    }
  };
  groups.forEach((group, g) => {
    const to = Float64Array.from(wish);
    for (const a of angles) if (!g && !group.includes(a.digit)) to[a.index] = open[a.index];
    if (g && last) {
      const above = Float64Array.from(wish);
      place(above, { abduct: 42, flex: -16, mcp: 0, ip: 0 });
      go(Float64Array.from(values), above, 8);
    }
    go(Float64Array.from(values), to, 14);
  });
  // Come in from above the place, then settle on it.
  if (goals.length) for (const [height, loose] of [[.022, 1.2], [.010, 1.5], [.002, 1.8]])
    relax(skin, values, wish, goals.map(goal => ({ ...goal, gap: height })), { steps: 30, loose });
  relax(skin, values, wish, goals, { steps: 40, loose: goals.length ? 1.8 : 1 });
  return { values, goals };
}

// Pose one hand. Returns the reached angles in degrees and the measured contacts.
export function solveHandshape(skeleton, side, shape) {
  const plan = planHandshape(skeleton, side, shape);
  plan.model.apply(plan.values);
  return { angles: namedAngles(plan.model, plan.values), contacts: plan.contacts, overlap: plan.overlap };
}
