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
  if (!model.complete || typeof name !== 'string') return null;
  const own = handLengths(model);
  let best = null;
  for (const { lengths, angles } of PREPARED) {
    if (lengths.length !== own.length || !angles[name]) continue;
    const difference = Math.max(...own.map((length, i) => Math.abs(length - lengths[i])));
    if (!best || difference < best.difference) best = { values: Float64Array.from(angles[name]), difference };
  }
  return best;
}

// Solve once per shape and hand. The answer holds angles, not a pose, so it can
// be applied, blended or stored. It depends on the shape and the figure alone.
export function planHandshape(skeleton, side, shape) {
  const { angles = {}, contacts: wanted = [], lead } = read(shape), model = handModel(skeleton, side), skin = handSkin(skeleton, side);
  const wish = anglesOf(model, angles, neutral(model));
  if (!skin) return { model, values: wish, contacts: [], overlap: null };
  const stored = preparedHandshape(model, shape);
  if (stored?.difference < SAME) {
    return { model, values: stored.values, ...report(skin, stored.values, wanted) };
  }
  const { values, goals } = close(skin, wish, wanted, lead);
  return { model, values, ...report(skin, values, goals) };
}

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
  for (const [name, value] of [['abduct', 30], ['flex', -12], ['roll', 0], ['mcp', 0], ['ip', 0]]) open[model.find['thumb.' + name].index] = value * DEG;
  const values = Float64Array.from(open), groups = lead ? [first, DIGITS.filter(d => !first.includes(d))] : [DIGITS];
  groups.forEach((group, g) => {
    const from = Float64Array.from(values), count = 14;
    for (let k = 1; k <= count; k++) {
      for (const a of angles) start[a.index] = group.includes(a.digit) ? from[a.index] + (wish[a.index] - from[a.index]) * k / count
        : g ? wish[a.index] : open[a.index];
      relax(skin, values, start, [], { steps: 6, loose: .6 });
    }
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
