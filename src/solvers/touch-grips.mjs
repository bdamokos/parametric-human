// Ways to touch: which part of the hand meets the place, the hand's own shape,
// and which way the fingers point (figure directions, x towards the outside of
// the hand's own side).
import { Vector3 } from 'three';

const finger = (mcp, pip, dip, spread) => ({ mcp, pip, dip, ...(spread === undefined ? {} : { spread }) });
const palm = model => model.palm.along;
const link = (digit, at = 2) => model => new Vector3(0, 1, 0).applyQuaternion(model.digits[digit].slice(-3)[at].q);
const pads = (weight, ...digits) => digits.flatMap(digit => [{ patch: digit + '.distal.pad', weight }, ...(digit === 'thumb' ? [] : [{ patch: digit + '.middle.pad', weight: .6 * weight }])]);

export const GRIPS = {
  // One fingertip, the others closed further so that they stay off the surface.
  index: { patch: 'index.tip', axis: link('index'), along: [0, .5, -1], room: .0095, press: .0012,
    angles: { index: finger(34, 26, 13, 0), middle: finger(64, 82, 42, 0), ring: finger(70, 88, 46, -2), pinky: finger(72, 88, 44, -4), thumb: { abduct: 14, flex: 14, roll: 14, mcp: 24, ip: 28 } } },
  // The pads of index and middle finger side by side.
  fingers: { patch: 'middle.tip', axis: link('middle'), along: [0, .6, -.8], room: .009, press: .0012, lie: [{ patch: 'index.tip', weight: 1.5 }, { patch: 'ring.tip', weight: .4 }],
    angles: { index: finger(34, 30, 14, 1), middle: finger(38, 32, 15, 0), ring: finger(42, 38, 20, -2), pinky: finger(42, 42, 24, -8), thumb: { abduct: 6, flex: 4, roll: 6, mcp: 8, ip: 14 } } },
  // The whole hand laid flat.
  palm: { patch: 'palm', axis: palm, along: [-1, .35, 0], wide: .035, room: .012, press: .0015, slide: .3, face: 1, loose: 1.6,
    lie: [...pads(1, 'index', 'middle', 'ring', 'pinky'), { patch: 'thumb.distal.pad', weight: .4 }],
    angles: { index: finger(8, 8, 4, 4), middle: finger(9, 9, 4, 0), ring: finger(10, 10, 5, -6), pinky: finger(11, 11, 5, -12), thumb: { abduct: -12, flex: -8, roll: 2, mcp: 2, ip: 8 } } },
  // Only the fingers laid flat, for places where the palm has no room.
  pads: { patch: 'middle.distal.pad', axis: palm, along: [-1, .35, 0], room: .012, press: .0015, slide: .3, face: 1, loose: 1.6,
    lie: pads(1, 'index', 'middle', 'ring', 'pinky'),
    angles: { index: finger(8, 8, 4, 4), middle: finger(9, 9, 4, 0), ring: finger(10, 10, 5, -6), pinky: finger(11, 11, 5, -12), thumb: { abduct: -12, flex: -8, roll: 2, mcp: 2, ip: 8 } } },
  // A straight, closed hand, for another hand to meet.
  flat: { patch: 'palm', axis: palm, along: [0, 1, .15], match: true, firm: 12, wide: .03, room: .012, press: .0015, slide: .4, face: .8, loose: 1.2,
    lie: pads(1, 'index', 'middle', 'ring', 'pinky'),
    angles: { index: finger(2, 4, 2, -3), middle: finger(2, 4, 2, 0), ring: finger(2, 5, 2, 2), pinky: finger(3, 6, 3, 4), thumb: { abduct: -16, flex: -4, roll: 2, mcp: 2, ip: 6 } } },
  // Thumb and index finger on a fold or an edge, which goes with them.
  pinch: { patch: 'index.tip', holds: true, axis: link('index'), along: [-.45, .75, -.5], room: .01, press: .0015, slide: .4, face: .15, lie: [{ patch: 'thumb.tip', weight: 1.5, face: .05 }],
    angles: { index: finger(48, 46, 26, 4), middle: finger(50, 54, 30, 0), ring: finger(54, 58, 32, -3), pinky: finger(54, 58, 32, -8), thumb: { abduct: 26, flex: 10, roll: 22, mcp: 12, ip: 18 } } },
  // Bent fingers over an arm.
  clasp: { patch: 'middle.proximal.pad', axis: palm, along: [-1, .15, 0], wide: .02, room: .012, press: .002, slide: .3, face: .8, loose: 2,
    lie: [...pads(1, 'index', 'middle', 'ring', 'pinky'), { patch: 'thumb.distal.pad', weight: .5 }],
    angles: { index: finger(34, 40, 22, 1), middle: finger(37, 42, 23, 0), ring: finger(40, 44, 24, -2), pinky: finger(42, 44, 24, -5), thumb: { abduct: 4, flex: 4, roll: 8, mcp: 10, ip: 16 } } },
  // A loose fist, its first finger links on top like a shelf to rest the chin on.
  knuckles: { patch: 'middle.proximal.back', axis: link('middle', 0), along: [-.75, 0, -.65], room: .01, press: .0015, slide: .25, face: .6, from: 'fist',
    lie: [{ patch: 'index.proximal.back', weight: 1 }, { patch: 'ring.proximal.back', weight: .5 }],
    angles: { index: finger(70, 88, 45, 0), middle: finger(74, 90, 46, 0), ring: finger(76, 92, 46, 0), pinky: finger(77, 90, 44, 0), thumb: { abduct: 16, flex: 22, roll: 18, mcp: 32, ip: 34 } } },
};
