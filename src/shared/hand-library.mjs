// Handshapes as relationships: rough joint angles, which places touch and
// which digits move first. planHandshape finds the angles for one figure's hand.
import { createRandom } from '../population/math.mjs';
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
// The index finger reaches out over the others, each curled a little further than the last.
const pointing = merge({ index: finger(55, 14, 7, 3) }, { middle: finger(70, 88, 48, 0), ring: finger(77, 92, 51, -3), pinky: finger(82, 96, 54, -8) }, cupped(4, 10));
// A clenched hand: the fingers squeeze each other and sink into the palm. The
// bones of the outer palm are shorter, so ring and little finger bend less at
// the knuckle and all four end up nearly level. The thumb lies across index and
// middle finger, its end on the ring finger.
const clenched = { digits: .0016, palm: .0028, angles: merge(four(finger(88, 108, 80, -12), finger(88, 108, 80, -3), finger(75, 108, 80, 8), finger(66, 108, 80, 16)), cupped(5, 20)) };
const clench = { lead: FINGERS, angles: merge(closed, cupped(5, 14), { thumb: { abduct: 4, flex: 35, roll: -8, mcp: 15, ip: 70 } }),
  contacts: [{ a: 'thumb.pad', b: 'ring.middle.radial', slide: .4, face: .03, gap: -.0015 }], press: { ...clenched, angles: merge(clenched.angles, { thumb: { abduct: 8, flex: 24, roll: 4, mcp: 38, ip: 60 } }) } };

// lead: the digits that take their place first. Later ones close over them.
// gap: the space between two places, in metres on the unscaled hand.
// press: how far the flesh gives, in metres, on the way to tighter angles.
// settle: the fingers lie side by side, as close as the skin of a hand allows.
export const HANDSHAPES = {
  relaxed: { settle: true, angles: merge(four(finger(23, 23, 8, 1), finger(28, 27, 10, 0), finger(28, 34, 12, 1), finger(32, 38, 15, 7)),
    cupped(2, 5), { thumb: { abduct: -7, flex: -1, roll: 4, mcp: -3, ip: 14 } }) },
  flat: { angles: merge(four(finger(0, 2, 1, 3), finger(0, 2, 1, 0), finger(0, 2, 1, -6), finger(0, 2, 1, -12)), { thumb: { abduct: -28, flex: -10, roll: 0, mcp: 0, ip: 4 } }) },
  open: { angles: merge(four(finger(6, 10, 5, 11), finger(8, 11, 6, 1), finger(9, 12, 6, -9), finger(10, 12, 6, -20)), cupped(1, 3), { thumb: { abduct: -22, flex: -20, roll: 2, mcp: 0, ip: 2 } }) },
  spread: { angles: merge(four(finger(-4, 2, 1, 14), finger(-4, 2, 1, 0), finger(-4, 2, 1, -13), finger(-4, 2, 1, -26)), { thumb: { abduct: -20, flex: -22, roll: 0, mcp: 0, ip: 0 } }) },
  fist: clench,
  tip_pinch: { angles: merge(four(finger(48, 48, 34, 4), finger(38, 46, 28, 0), finger(34, 42, 24, -3), finger(30, 38, 20, -8)),
    { thumb: { abduct: 28, flex: 14, roll: 44, mcp: 18, ip: 34 } }), contacts: [{ a: 'thumb.tip', b: 'index.tip', face: .4 }] },
  pad_pinch: { angles: merge(four(finger(52, 36, 8, 4), finger(38, 44, 26, 0), finger(34, 42, 24, -3), finger(30, 38, 20, -8)),
    { thumb: { abduct: 26, flex: 12, roll: 48, mcp: 14, ip: 8 } }), contacts: [{ a: 'thumb.pad', b: 'index.pad', face: 1 }] },
  tripod: { angles: merge(four(finger(52, 38, 14, 2), finger(56, 40, 14, 2), finger(52, 58, 36, 0), finger(48, 56, 34, -4)), cupped(4, 10),
    { thumb: { abduct: 34, flex: 20, roll: 48, mcp: 14, ip: 12 } }),
    contacts: [{ a: 'thumb.pad', b: 'index.pad', slide: .3, face: .5 }, { a: 'thumb.pad', b: 'middle.pad', slide: .3, face: .5 }] },
  key_pinch: { lead: FINGERS, angles: merge(four(finger(52, 74, 36, 0), finger(58, 80, 42, 0), finger(62, 82, 44, 0), finger(64, 80, 42, 0)), cupped(3, 8),
    { thumb: { abduct: 8, flex: 12, roll: 4, mcp: 12, ip: 18 } }), contacts: [{ a: 'thumb.pad', b: 'index.middle.radial' }] },
  // Round the edge of a cloth or a button, closed and ready to close.
  edge_pinch: { angles: merge(pointing, { thumb: { abduct: 30, flex: 10, roll: 48, mcp: 10, ip: 4 } }), contacts: [{ a: 'thumb.pad', b: 'index.pad', gap: .004 }] },
  edge_open: { angles: merge(pointing, { index: finger(52, 10, 5, 3), thumb: { abduct: 30, flex: -6, roll: 44, mcp: 2, ip: 0 } }), contacts: [{ a: 'thumb.pad', b: 'index.pad', gap: .036, slide: .6, face: .6 }] },
  // The index finger hooks round the edge and the thumb presses from the near side.
  hook_pinch: { angles: merge(pointing, { index: finger(54, 66, 18, 2), thumb: { abduct: 30, flex: 14, roll: 48, mcp: 18, ip: 14 } }), contacts: [{ a: 'thumb.pad', b: 'index.pad', gap: .004 }] },
  hook_open: { angles: merge(pointing, { index: finger(40, 58, 14, 3), thumb: { abduct: 30, flex: -10, roll: 40, mcp: 0, ip: 0 } }), contacts: [{ a: 'thumb.pad', b: 'index.pad', gap: .036, slide: .6, face: .6 }] },
};
export const LETTERS = {
  A: { lead: FINGERS, angles: merge(closed, cupped(5, 14), { index: { spread: -8 }, thumb: { abduct: 0, flex: 8, roll: 4, mcp: 0, ip: 0 } }),
    contacts: [{ a: 'thumb.pad', b: 'index.middle.radial', slide: .1, face: .6 }], press: clenched },
  F: { angles: merge(four(finger(56, 48, 20, 4), finger(4, 6, 3, 2), finger(0, 4, 2, -9), finger(-2, 4, 2, -21)),
    { thumb: { abduct: 32, flex: 16, roll: 48, mcp: 14, ip: 16 } }), contacts: [{ a: 'thumb.pad', b: 'index.pad', face: 1 }] },
  O: { angles: merge(four(finger(46, 48, 28, 0), finger(50, 48, 28, 0), finger(52, 48, 28, 0), finger(54, 46, 28, 0)), cupped(5, 14),
    { thumb: { abduct: 34, flex: 16, roll: 44, mcp: 16, ip: 24 } }), contacts: [{ a: 'thumb.tip', b: 'index.tip', slide: .5, face: .4 }, { a: 'thumb.tip', b: 'middle.tip', slide: .4, face: .2 }] },
  S: clench,
  T: { lead: ['thumb', 'middle', 'ring', 'pinky'], angles: merge(tucked, cupped(5, 14), { index: finger(74, 70, 36, 8), thumb: { abduct: 26, flex: 6, roll: 14, mcp: 4, ip: 6 } }),
    contacts: [{ a: 'thumb.pad', b: 'middle.middle.back', slide: .2, face: .3, weight: .3 }] },
  N: { lead: ['thumb', 'ring', 'pinky'], angles: merge(tucked, cupped(5, 14), { index: finger(75, 70, 36, 0), middle: finger(77, 70, 36, 0), thumb: { abduct: 30, flex: 22, roll: 20, mcp: 16, ip: 8 } }),
    contacts: [{ a: 'thumb.pad', b: 'ring.middle.back', slide: .2, face: .3, weight: .3 }] },
  M: { lead: ['thumb', 'pinky'], angles: merge(tucked, cupped(5, 14), { index: finger(76, 72, 36, 0), middle: finger(78, 72, 36, 0), ring: finger(78, 72, 36, 0), thumb: { abduct: 28, flex: 32, roll: 20, mcp: 30, ip: 26 } }),
    contacts: [{ a: 'thumb.tip', b: 'pinky.middle.radial', slide: .2, face: 0, weight: .3 }] },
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
    // The curl still rises from the index to the little finger.
    let least = 0;
    FINGERS.forEach((digit, i) => {
      const angle = model.find[digit + '.' + name];
      if (angle) least = values[angle.index] = Math.max(least, values[angle.index] * habit.fingers[i]);
    });
  }
  return values;
}

// The hanging hand of one figure, in the angles of its model.
export const restingAngles = model => makeRoom(model, ownCurl(model, preparedHandshape(model, 'relaxed')?.values ?? anglesOf(model, known(model, HANDSHAPES.relaxed.angles))));
