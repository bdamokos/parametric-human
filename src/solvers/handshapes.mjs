// Handshapes as relationships: rough joint angles, which places touch and
// which digits move first. The solver finds the angles for the figure's own hand.
import { handModel, anglesOf, namedAngles, DIGITS, FINGERS } from './hand-model.mjs';
import { handSkin, overlap, patch, patchNormal, patchPoint, poseSkin, relax } from './hand-contact.mjs';

const DEG = Math.PI / 180;
const finger = (mcp, pip, dip, spread) => ({ mcp, pip, dip, ...(spread === undefined ? {} : { spread }) });
const four = (index, middle = index, ring = middle, pinky = ring) => ({ index, middle, ring, pinky });
const closed = { ...four(finger(80, 98, 62, -2), finger(84, 100, 64, 0), finger(86, 100, 62, 2), finger(86, 98, 60, 4)) };
const cupped = (ring, pinky) => ({ ring: { cup: ring }, pinky: { cup: pinky } });
const merge = (...parts) => parts.reduce((all, part) => {
  for (const [digit, controls] of Object.entries(part)) all[digit] = { ...all[digit], ...controls };
  return all;
}, {});
const across = { thumb: { abduct: 24, flex: 26, roll: 20, mcp: 30, ip: 46 } };

// lead: the digits that take their place first. Later ones close over them.
export const HANDSHAPES = {
  relaxed: { angles: merge(four(finger(20, 28, 14, 3), finger(27, 33, 17, 0), finger(32, 37, 18, -3), finger(35, 38, 18, -8)),
    cupped(2, 6), { thumb: { abduct: 10, flex: 2, roll: 8, mcp: 10, ip: 14 } }) },
  flat: { angles: merge(four(finger(0, 2, 1, -1), finger(0, 2, 1, 0), finger(0, 2, 1, 0), finger(0, 2, 1, 1)), { thumb: { abduct: -4, flex: 10, roll: 0, mcp: 4, ip: 2 } }) },
  spread: { angles: merge(four(finger(-4, 2, 1, 14), finger(-4, 2, 1, 0), finger(-4, 2, 1, -13), finger(-4, 2, 1, -26)), { thumb: { abduct: 4, flex: -14, roll: 0, mcp: 0, ip: 0 } }) },
  fist: { lead: FINGERS, angles: merge(closed, cupped(5, 14), across),
    contacts: [{ a: 'thumb.pad', b: 'middle.middle.back', slide: .15, face: .5 }] },
  tip_pinch: { angles: merge(four(finger(48, 48, 34, 4), finger(38, 46, 28, 0), finger(34, 42, 24, -3), finger(30, 38, 20, -8)),
    { thumb: { abduct: 28, flex: 14, roll: 26, mcp: 18, ip: 34 } }), contacts: [{ a: 'thumb.tip', b: 'index.tip', face: .4 }] },
  pad_pinch: { angles: merge(four(finger(52, 36, 8, 4), finger(38, 44, 26, 0), finger(34, 42, 24, -3), finger(30, 38, 20, -8)),
    { thumb: { abduct: 32, flex: 14, roll: 28, mcp: 14, ip: 8 } }), contacts: [{ a: 'thumb.pad', b: 'index.pad' }] },
  tripod: { angles: merge(four(finger(52, 38, 14, 2), finger(56, 40, 14, 2), finger(52, 58, 36, 0), finger(48, 56, 34, -4)), cupped(4, 10),
    { thumb: { abduct: 34, flex: 20, roll: 30, mcp: 14, ip: 12 } }),
    contacts: [{ a: 'thumb.pad', b: 'index.pad', slide: .5, face: .5 }, { a: 'thumb.pad', b: 'middle.pad', slide: .5, face: .5 }] },
  key_pinch: { lead: FINGERS, angles: merge(four(finger(52, 74, 36, 0), finger(58, 80, 42, 0), finger(62, 82, 44, 0), finger(64, 80, 42, 0)), cupped(3, 8),
    { thumb: { abduct: 8, flex: 12, roll: 4, mcp: 12, ip: 18 } }), contacts: [{ a: 'thumb.pad', b: 'index.middle.radial' }] },
};
export const LETTERS = {
  A: { lead: FINGERS, angles: merge(closed, cupped(5, 14), { thumb: { abduct: 0, flex: 8, roll: 4, mcp: 0, ip: 0 } }),
    contacts: [{ a: 'thumb.pad', b: 'index.middle.radial', slide: .3, face: .5 }] },
  F: { angles: merge(four(finger(56, 48, 20, 4), finger(4, 6, 3, 2), finger(0, 4, 2, -9), finger(-2, 4, 2, -21)),
    { thumb: { abduct: 32, flex: 16, roll: 28, mcp: 14, ip: 16 } }), contacts: [{ a: 'thumb.pad', b: 'index.pad' }] },
  O: { angles: merge(four(finger(46, 48, 28, 0), finger(50, 48, 28, 0), finger(52, 48, 28, 0), finger(54, 46, 28, 0)), cupped(5, 14),
    { thumb: { abduct: 34, flex: 16, roll: 28, mcp: 16, ip: 24 } }), contacts: [{ a: 'thumb.tip', b: 'index.tip', slide: .5, face: .4 }, { a: 'thumb.tip', b: 'middle.tip', slide: .4, face: .2 }] },
  S: { lead: FINGERS, angles: merge(closed, cupped(5, 14), across), contacts: [{ a: 'thumb.pad', b: 'middle.middle.back', slide: .15, face: .5 }] },
  T: { lead: ['thumb', 'middle', 'ring', 'pinky'], angles: merge(closed, cupped(5, 14), { index: finger(68, 88, 50, 4), thumb: { abduct: 14, flex: 14, roll: 8, mcp: 14, ip: 20 } }),
    contacts: [{ a: 'thumb.ulnar', b: 'middle.middle.radial', slide: .2, face: 0, weight: .3 }] },
  N: { lead: ['thumb', 'ring', 'pinky'], angles: merge(closed, cupped(5, 14), { index: finger(74, 78, 40, 0), middle: finger(76, 78, 40, 0), thumb: { abduct: 22, flex: 22, roll: 14, mcp: 22, ip: 24 } }),
    contacts: [{ a: 'thumb.ulnar', b: 'ring.middle.radial', slide: .2, face: 0, weight: .3 }] },
  M: { lead: ['thumb', 'pinky'], angles: merge(closed, cupped(5, 14), { index: finger(76, 72, 36, 0), middle: finger(78, 72, 36, 0), ring: finger(78, 72, 36, 0), thumb: { abduct: 28, flex: 32, roll: 20, mcp: 30, ip: 26 } }),
    contacts: [{ a: 'thumb.tip', b: 'pinky.middle.radial', slide: .2, face: 0, weight: .3 }] },
};

function read(shape) {
  if (typeof shape !== 'string') return shape;
  const found = HANDSHAPES[shape] ?? LETTERS[shape];
  if (!found) throw new RangeError('Unknown handshape ' + shape);
  return found;
}

// Solve once per shape and hand. The answer holds angles, not a pose, so it can
// be applied, blended or stored. It depends on the shape and the figure alone.
export function planHandshape(skeleton, side, shape) {
  const { angles = {}, contacts: wanted = [], lead } = read(shape), model = handModel(skeleton, side), skin = handSkin(skeleton, side);
  const wish = anglesOf(model, angles, neutral(model));
  if (!skin) return { model, values: wish, contacts: [], overlap: null };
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
  if (goals.length) for (const loose of [.8, 1.2, 1.8]) relax(skin, values, wish, goals, { steps: 24, loose });
  relax(skin, values, wish, goals, { steps: 40, loose: goals.length ? 1.8 : 1 });
  return { values, goals };
}

// Pose one hand. Returns the reached angles in degrees and the measured contacts.
export function solveHandshape(skeleton, side, shape) {
  const plan = planHandshape(skeleton, side, shape);
  plan.model.apply(plan.values);
  return { angles: namedAngles(plan.model, plan.values), contacts: plan.contacts, overlap: plan.overlap };
}
