// Handshapes as relationships: rough joint angles, which places touch and
// which digits move first. planHandshape finds the angles for one figure's hand.
import { FINGERS } from './hand-model.mjs';

const finger = (mcp, pip, dip, spread) => ({ mcp, pip, dip, ...(spread === undefined ? {} : { spread }) });
const four = (index, middle = index, ring = middle, pinky = ring) => ({ index, middle, ring, pinky });
const closed = four(finger(86, 106, 74, -1), finger(90, 106, 74, 0), finger(92, 106, 72, 1), finger(94, 104, 68, 2));
const tucked = four(finger(80, 98, 62, -2), finger(84, 100, 64, 0), finger(86, 100, 62, 2), finger(86, 98, 60, 4));
const cupped = (ring, pinky) => ({ ring: { cup: ring }, pinky: { cup: pinky } });
const merge = (...parts) => parts.reduce((all, part) => {
  for (const [digit, controls] of Object.entries(part)) all[digit] = { ...all[digit], ...controls };
  return all;
}, {});
const across = { thumb: { abduct: 22, flex: 30, roll: 24, mcp: 36, ip: 44 } };

// lead: the digits that take their place first. Later ones close over them.
export const HANDSHAPES = {
  relaxed: { angles: merge(four(finger(26, 25, 9, 7), finger(29, 27, 10, 2), finger(29, 31, 9, -5.5), finger(28, 34, 12, -12)),
    cupped(1, 3), { thumb: { abduct: -7, flex: -1, roll: 4, mcp: -3, ip: 14 } }) },
  flat: { angles: merge(four(finger(0, 2, 1, 3), finger(0, 2, 1, 0), finger(0, 2, 1, -6), finger(0, 2, 1, -12)), { thumb: { abduct: -28, flex: -10, roll: 0, mcp: 0, ip: 4 } }) },
  open: { angles: merge(four(finger(9, 12, 6, 5), finger(10, 13, 7, 0), finger(11, 14, 7, -7), finger(12, 14, 7, -13)), cupped(2, 5), { thumb: { abduct: -24, flex: -12, roll: 4, mcp: 0, ip: 6 } }) },
  spread: { angles: merge(four(finger(-4, 2, 1, 14), finger(-4, 2, 1, 0), finger(-4, 2, 1, -13), finger(-4, 2, 1, -26)), { thumb: { abduct: -20, flex: -22, roll: 0, mcp: 0, ip: 0 } }) },
  fist: { lead: FINGERS, angles: merge(closed, cupped(5, 14), across),
    contacts: [{ a: 'thumb.pad', b: 'middle.middle.back', slide: .15, face: .5 }] },
  tip_pinch: { angles: merge(four(finger(48, 48, 34, 4), finger(38, 46, 28, 0), finger(34, 42, 24, -3), finger(30, 38, 20, -8)),
    { thumb: { abduct: 28, flex: 14, roll: 44, mcp: 18, ip: 34 } }), contacts: [{ a: 'thumb.tip', b: 'index.tip', face: .4 }] },
  pad_pinch: { angles: merge(four(finger(52, 36, 8, 4), finger(38, 44, 26, 0), finger(34, 42, 24, -3), finger(30, 38, 20, -8)),
    { thumb: { abduct: 26, flex: 12, roll: 48, mcp: 14, ip: 8 } }), contacts: [{ a: 'thumb.pad', b: 'index.pad', face: 1 }] },
  tripod: { angles: merge(four(finger(52, 38, 14, 2), finger(56, 40, 14, 2), finger(52, 58, 36, 0), finger(48, 56, 34, -4)), cupped(4, 10),
    { thumb: { abduct: 34, flex: 20, roll: 48, mcp: 14, ip: 12 } }),
    contacts: [{ a: 'thumb.pad', b: 'index.pad', slide: .3, face: .5 }, { a: 'thumb.pad', b: 'middle.pad', slide: .3, face: .5 }] },
  key_pinch: { lead: FINGERS, angles: merge(four(finger(52, 74, 36, 0), finger(58, 80, 42, 0), finger(62, 82, 44, 0), finger(64, 80, 42, 0)), cupped(3, 8),
    { thumb: { abduct: 8, flex: 12, roll: 4, mcp: 12, ip: 18 } }), contacts: [{ a: 'thumb.pad', b: 'index.middle.radial' }] },
};
export const LETTERS = {
  A: { lead: FINGERS, angles: merge(closed, cupped(5, 14), { thumb: { abduct: 0, flex: 8, roll: 4, mcp: 0, ip: 0 } }),
    contacts: [{ a: 'thumb.pad', b: 'index.middle.radial', slide: .3, face: .5 }] },
  F: { angles: merge(four(finger(56, 48, 20, 4), finger(4, 6, 3, 2), finger(0, 4, 2, -9), finger(-2, 4, 2, -21)),
    { thumb: { abduct: 32, flex: 16, roll: 48, mcp: 14, ip: 16 } }), contacts: [{ a: 'thumb.pad', b: 'index.pad', face: 1 }] },
  O: { angles: merge(four(finger(46, 48, 28, 0), finger(50, 48, 28, 0), finger(52, 48, 28, 0), finger(54, 46, 28, 0)), cupped(5, 14),
    { thumb: { abduct: 34, flex: 16, roll: 44, mcp: 16, ip: 24 } }), contacts: [{ a: 'thumb.tip', b: 'index.tip', slide: .5, face: .4 }, { a: 'thumb.tip', b: 'middle.tip', slide: .4, face: .2 }] },
  S: { lead: FINGERS, angles: merge(closed, cupped(5, 14), across), contacts: [{ a: 'thumb.pad', b: 'middle.middle.back', slide: .15, face: .5 }] },
  T: { lead: ['thumb', 'middle', 'ring', 'pinky'], angles: merge(tucked, cupped(5, 14), { index: finger(74, 70, 36, 8), thumb: { abduct: 26, flex: 6, roll: 14, mcp: 4, ip: 6 } }),
    contacts: [{ a: 'thumb.pad', b: 'middle.middle.back', slide: .2, face: .3, weight: .3 }] },
  N: { lead: ['thumb', 'ring', 'pinky'], angles: merge(tucked, cupped(5, 14), { index: finger(75, 70, 36, 0), middle: finger(77, 70, 36, 0), thumb: { abduct: 30, flex: 22, roll: 20, mcp: 16, ip: 8 } }),
    contacts: [{ a: 'thumb.pad', b: 'ring.middle.back', slide: .2, face: .3, weight: .3 }] },
  M: { lead: ['thumb', 'pinky'], angles: merge(tucked, cupped(5, 14), { index: finger(76, 72, 36, 0), middle: finger(78, 72, 36, 0), ring: finger(78, 72, 36, 0), thumb: { abduct: 28, flex: 32, roll: 20, mcp: 30, ip: 26 } }),
    contacts: [{ a: 'thumb.tip', b: 'pinky.middle.radial', slide: .2, face: 0, weight: .3 }] },
};
