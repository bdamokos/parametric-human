// Handshapes as relationships: rough joint angles, which places touch and
// which digits move first. planHandshape finds the angles for one figure's hand.
import { createRandom } from './random.mjs';
import { FINGERS, anglesOf, handLengths } from './hand-model.mjs';
import PREPARED from './handshape-angles.mjs';

const finger = (mcp, pip, dip, spread) => ({ mcp, pip, dip, ...(spread === undefined ? {} : { spread }) });
const four = (index, middle = index, ring = middle, pinky = ring) => ({ index, middle, ring, pinky });
const closed = four(finger(90, 104, 72, -4), finger(92, 104, 72, 0), finger(92, 104, 72, 4), finger(96, 104, 68, 8));
const tucked = four(finger(80, 98, 62, -2), finger(84, 100, 64, 0), finger(86, 100, 62, 2), finger(86, 98, 60, 4));
const cupped = (ring, pinky) => ({ ring: { cup: ring }, pinky: { cup: pinky } });
const merge = (...parts) => parts.reduce((all, part) => {
  for (const [digit, controls] of Object.entries(part)) all[digit] = { ...all[digit], ...controls };
  return all;
}, {});
// A clenched hand: the fingers squeeze each other and sink into the palm. The
// bones of the outer palm are shorter, so ring and little finger bend less at
// the knuckle and all four end up nearly level. The index finger curls up
// tightest and fills the space beside the thumb, which bends across it and rests
// its pad on the middle one.
const clenched = { digits: .0016, palm: .0028, angles: merge(four(finger(88, 108, 80, -12), finger(88, 108, 80, -3), finger(75, 108, 80, 10), finger(70, 108, 80, 22)), cupped(5, 14)) };
const clench = { lead: FINGERS, angles: merge(closed, cupped(5, 14), { index: finger(90, 108, 80), thumb: { abduct: 4, flex: 35, roll: -8, mcp: 15, ip: 70 } }),
  contacts: [{ a: 'thumb.pad', b: 'middle.middle.back', slide: .4, face: .6, gap: -.0015 }], lie: [{ a: 'index.tip', b: 'palm@.62,.55', gap: -.002, slide: .2, face: 0, weight: .4 }],
  press: { ...clenched, palm: .0036, angles: merge(clenched.angles, { index: finger(90, 108, 80), thumb: { abduct: 2, flex: 30, roll: 14, mcp: 44, ip: 52 } }) } };
// Fingers that have nothing to hold bend loosely, each a little further than the last.
const loose = merge({ middle: finger(50, 68, 30, 0), ring: finger(54, 74, 34, -3), pinky: finger(54, 76, 34, -6) }, cupped(3, 8));

// lead: the digits that take their place first. Later ones close over them.
// lie: digits that settle on or beside another one, as far as the contacts let them.
// gap: the space between two places, in metres on the unscaled hand.
// press: how far the flesh gives, in metres, on the way to tighter angles.
// settle: the fingers lie side by side, as close as the skin of a hand allows.
export const HANDSHAPES = {
  relaxed: { settle: true, angles: merge(four(finger(27, 36, 12, 1), finger(28, 40, 12, 0), finger(28, 41, 13, 1), finger(28, 41, 15, 7)),
    cupped(2, 5), { thumb: { abduct: -7, flex: -1, roll: 4, mcp: -3, ip: 14 } }) },
  flat: { angles: merge(four(finger(0, 2, 1, 3), finger(0, 2, 1, 0), finger(0, 2, 1, -6), finger(0, 2, 1, -12)), { thumb: { abduct: -20, flex: -20, roll: -8, mcp: -4, ip: 0 } }) },
  open: { angles: merge(four(finger(6, 10, 5, 11), finger(8, 11, 6, 1), finger(9, 12, 6, -9), finger(10, 12, 6, -20)), cupped(1, 3), { thumb: { abduct: -20, flex: -22, roll: -6, mcp: 0, ip: 2 } }) },
  spread: { angles: merge(four(finger(-4, 2, 1, 14), finger(-4, 2, 1, 0), finger(-4, 2, 1, -13), finger(-4, 2, 1, -26)), { thumb: { abduct: -20, flex: -22, roll: 0, mcp: 0, ip: 0 } }) },
  fist: clench,
  tip_pinch: { angles: merge(four(finger(48, 48, 34, 4), finger(38, 46, 28, 0), finger(34, 42, 24, -3), finger(30, 38, 20, -8)),
    { thumb: { abduct: 20, flex: 14, roll: 66, mcp: 18, ip: 34 } }), contacts: [{ a: 'thumb.tip', b: 'index.tip', face: .4 }] },
  pad_pinch: { angles: merge(four(finger(56, 40, 12, 3), finger(40, 44, 26, 0), finger(36, 42, 24, -3), finger(32, 38, 20, -8)),
    { thumb: { abduct: 20, flex: 14, roll: 70, mcp: 12, ip: 6 } }), contacts: [{ a: 'thumb.pad', b: 'index.pad' }] },
  tripod: { angles: merge(four(finger(56, 44, 18, 2), finger(60, 46, 18, 2), finger(56, 62, 38, 0), finger(52, 60, 36, -4)), cupped(4, 10),
    { thumb: { abduct: 20, flex: 18, roll: 70, mcp: 14, ip: 10 } }),
    contacts: [{ a: 'thumb.ball', b: 'index.ball', slide: .3, face: .5 }, { a: 'thumb.ball', b: 'middle.ball', slide: .3, face: .5 }] },
  key_pinch: { lead: FINGERS, angles: merge(four(finger(60, 88, 46, 0), finger(74, 100, 62, 0), finger(78, 102, 64, 0), finger(82, 100, 62, 0)), cupped(3, 8),
    { thumb: { abduct: 8, flex: 12, roll: 4, mcp: 12, ip: 18 } }), contacts: [{ a: 'thumb.pad', b: 'index.middle.radial' }] },
  // Round the edge of a cloth and round the rim of a button, closed and ready to close.
  edge_pinch: { angles: merge(loose, { index: finger(45, 45, 14, 3), thumb: { abduct: 20, flex: 10, roll: 48, mcp: 5, ip: 0 } }), contacts: [{ a: 'thumb.pad', b: 'index.pad', gap: .003, slide: .5, face: .4 }] },
  edge_open: { angles: merge(loose, { index: finger(32, 35, 10, 3), thumb: { abduct: 20, flex: 0, roll: 48, mcp: 5, ip: 0 } }), contacts: [{ a: 'thumb.pad', b: 'index.pad', gap: .034, slide: .5, face: .4 }] },
  button_pinch: { angles: merge(loose, { index: finger(46, 32, 10, 3), thumb: { abduct: 20, flex: 6, roll: 48, mcp: 5, ip: 4 } }), contacts: [{ a: 'thumb.pad', b: 'index.pad', gap: .019 }] },
  button_open: { angles: merge(loose, { index: finger(36, 22, 8, 3), thumb: { abduct: 20, flex: -6, roll: 44, mcp: 2, ip: 0 } }), contacts: [{ a: 'thumb.pad', b: 'index.pad', gap: .036, slide: .6, face: .6 }] },
};
// A finger hangs over the thumb and rests its pad on it.
const draped = (digit, link) => ({ a: digit + '.distal.pad', b: 'thumb.' + link + '.back', slide: .1, face: .1, weight: .1 });
// Fingers wrap round the thumb and press it down while the others stay clenched.
const wrap = (...digits) => ({ digits: .0014, palm: .0028, angles: { ...Object.fromEntries(FINGERS.map(digit => [digit, digits.includes(digit) ? finger(90, 80, 82) : finger(90, 108, 80)])), thumb: { abduct: 14 } } });
const over = finger(92, 92, 40), folded = finger(94, 96, 46), pressed = finger(90, 106, 60);
export const LETTERS = {
  A: { lead: FINGERS, angles: merge(closed, cupped(5, 14), { index: { spread: -8 }, thumb: { abduct: 0, flex: 8, roll: 4, mcp: 0, ip: 0 } }),
    contacts: [{ a: 'thumb.pad', b: 'index.middle.radial', slide: .1, face: .6 }], press: clenched },
  F: { angles: merge(four(finger(56, 50, 24, 4), finger(4, 6, 3, 2), finger(0, 4, 2, -9), finger(-2, 4, 2, -21)),
    { thumb: { abduct: 20, flex: 14, roll: 70, mcp: 14, ip: 16 } }), contacts: [{ a: 'thumb.ball', b: 'index.ball' }] },
  O: { angles: merge(four(finger(46, 48, 28, 0), finger(50, 48, 28, 0), finger(42, 46, 26, 0), finger(34, 44, 26, 4)), cupped(5, 14),
    { thumb: { abduct: 20, flex: 14, roll: 68, mcp: 16, ip: 22 } }), contacts: [{ a: 'thumb.ball', b: 'index.ball', slide: .4, face: .4 }, { a: 'thumb.ball', b: 'middle.ball', slide: .4, face: .5 }],
    lie: [{ a: 'ring.distal.radial', b: 'middle.distal.ulnar', slide: .35, face: 0, weight: .2 }, { a: 'pinky.distal.radial', b: 'ring.distal.ulnar', slide: .3, face: 0, weight: .2 }] },
  S: clench,
  T: { lead: ['thumb', 'middle', 'ring', 'pinky'], angles: merge(tucked, cupped(5, 14), { index: finger(74, 70, 36, 8), thumb: { abduct: 8, flex: 16, roll: 14, mcp: 6, ip: 4 } }),
    contacts: [{ a: 'thumb.pad', b: 'middle.middle.radial', slide: .2, face: .3, weight: .3 }], lie: [{ a: 'index.distal.ulnar', b: 'thumb.proximal.back', slide: .1, face: 0, weight: .1 }], press: wrap('index') },
  N: { lead: ['thumb', 'ring', 'pinky'], angles: merge(tucked, cupped(5, 14), { index: over, middle: over, thumb: { abduct: 20, flex: 30, roll: 20, mcp: 20, ip: 16 } }),
    contacts: [{ a: 'thumb.pad', b: 'ring.middle.back', slide: .2, face: .3, weight: .3 }], lie: [draped('index', 'proximal'), draped('middle', 'middle')], press: wrap('index', 'middle') },
  // The thumb lies along the palm and three fingers fold down over it.
  M: { lead: ['thumb', 'pinky'], angles: merge(tucked, cupped(5, 14), { index: folded, middle: folded, ring: folded, pinky: finger(94, 104, 66), thumb: { abduct: 4, flex: 36, roll: 20, mcp: 20, ip: 16 } }),
    contacts: [{ a: 'thumb.tip', b: 'palm@.7,-.8', slide: .2, face: 0, weight: .6 }],
    press: { digits: 0, palm: .0028, angles: { index: pressed, middle: pressed, ring: pressed, pinky: finger(94, 104, 66), thumb: { abduct: 0, flex: 40, roll: 20, mcp: 26, ip: 12 } } } },
};

// A partial hand keeps the angles of the joints it has.
export const known = (model, angles) => Object.fromEntries(Object.entries(angles).map(([digit, controls]) =>
  [digit, Object.fromEntries(Object.entries(controls).filter(([control]) => model.find[digit + '.' + control]))]));

// The stored angles of a named shape for the hand most like this one, and how
// far apart the two are. Null when the hand lacks digits or the shape is new.
export function preparedHandshape(model, name) {
  const like = typeof name === 'string' && nearestHand(model, ({ angles }) => angles[name]);
  return like ? { values: Float64Array.from(like.angles[name]), difference: like.difference } : null;
}

export function nearestHand(model, has) {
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

const ringed = new WeakMap(), beside = { index: 5, middle: 11, ring: 7 };
// A ring makes its finger wider. Fingers beside it hang a little further apart.
export function wearRing(skeleton, socket) {
  const [, digit, side] = socket.split('_');
  if (!ringed.has(skeleton)) ringed.set(skeleton, new Set());
  ringed.get(skeleton).add(digit + '_' + side);
}

// Room for the rings a figure wears, between fingers that lie closer. The
// fingers from `still` to `last` stay where they are.
export function makeRoom(model, values, still = 1, last = still) {
  const rings = ringed.get(model.skeleton);
  if (!rings || !model.complete) return values;
  const spread = FINGERS.map(name => model.find[name + '.spread']), own = spread.map(a => values[a.index]);
  const room = FINGERS.slice(1).map((name, i) => {
    const before = FINGERS[i], rung = [before, name].some(digit => rings.has(digit + '_' + model.side));
    return Math.max(own[i] - own[i + 1], rung ? beside[before] * Math.PI / 180 : 0);
  });
  for (let i = still - 1; i >= 0; i--) values[spread[i].index] = values[spread[i + 1].index] + room[i];
  for (let i = last + 1; i < FINGERS.length; i++) values[spread[i].index] = values[spread[i - 1].index] - room[i - 1];
  return values;
}

// How far each joint of a hanging hand bends beside the mean, for a figure with
// hands of its own: as a share for the joints of the fingers, in radians for
// the thumb. One figure curls its fingers more than another. Its two hands, and
// the fingers of one hand, differ much less.
const habits = new WeakMap(), curl = [.62, 1.4];
const bends = ['mcp', 'pip', 'dip'], thumbs = ['abduct', 'flex'];

// The same seed gives the same hands on every figure.
export function setRestingHands(skeleton, seed) {
  const random = createRandom(seed), draw = () => Math.min(2, Math.max(-2, 2 * (random() + random() + random() - 1.5)));
  const whole = .2 * draw();
  habits.set(skeleton, Object.fromEntries(['l', 'r'].map(side => {
    const hand = whole + .05 * draw();
    return [side, { fingers: FINGERS.map(() => Math.min(curl[1], Math.max(curl[0], 1 + hand + .05 * draw()))), thumb: thumbs.map(() => .05 * draw()) }];
  })));
}
export const ownRestingHands = skeleton => habits.has(skeleton);

function ownCurl(model, values) {
  const habit = habits.get(model.skeleton)?.[model.side];
  if (!habit) return values;
  thumbs.forEach((name, i) => {
    const angle = model.find['thumb.' + name];
    if (angle) values[angle.index] += habit.thumb[i];
  });
  for (const name of bends) {
    // The curl still rises from the index to the little finger, wherever it does in the mean hand.
    let before = 0, mean = 0;
    FINGERS.forEach((digit, i) => {
      const angle = model.find[digit + '.' + name];
      if (!angle) return;
      const own = values[angle.index];
      before = values[angle.index] = Math.max(before * (mean ? Math.min(1, own / mean) : 1), own * habit.fingers[i]);
      mean = own;
    });
  }
  return values;
}

// The hanging hand of one figure, in the angles of its model.
export const restingAngles = model => makeRoom(model, ownCurl(model, preparedHandshape(model, 'relaxed')?.values ?? anglesOf(model, known(model, HANDSHAPES.relaxed.angles))));
