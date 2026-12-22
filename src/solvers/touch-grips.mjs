// Ways to touch: which part of the hand meets the place, the hand's own shape,
// and which way the fingers point (figure directions, x towards the outside of
// the hand's own side).
import { Vector3 } from 'three';

const finger = (mcp, pip, dip, spread) => ({ mcp, pip, dip, ...(spread === undefined ? {} : { spread }) });
const palm = model => model.palm.along;
const link = (digit, at = 2) => model => new Vector3(0, 1, 0).applyQuaternion(model.digits[digit].slice(-3)[at].q);
const pads = (weight, ...digits) => digits.flatMap(digit => [{ patch: digit + '.distal.pad', weight }, ...(digit === 'thumb' ? [] : [{ patch: digit + '.middle.pad', weight: .6 * weight }])]);

export const GRIPS = {
  // One fingertip, the others half closed behind it.
  index: { patch: 'index.tip', axis: link('index'), along: [0, .5, -1], room: .008, press: .0012,
    angles: { index: finger(38, 28, 14, 0), middle: finger(48, 52, 28, 0), ring: finger(52, 58, 32, -3), pinky: finger(52, 56, 30, -8), thumb: { abduct: 10, flex: 6, roll: 8, mcp: 14, ip: 18 } } },
  // The pads of index and middle finger side by side.
  fingers: { patch: 'middle.tip', axis: link('middle'), along: [0, .6, -.8], room: .009, press: .0012, lie: [{ patch: 'index.tip', weight: 1.5 }, { patch: 'ring.tip', weight: .4 }],
    angles: { index: finger(34, 30, 14, 1), middle: finger(38, 32, 15, 0), ring: finger(42, 38, 20, -2), pinky: finger(42, 42, 24, -8), thumb: { abduct: 6, flex: 4, roll: 6, mcp: 8, ip: 14 } } },
  // The whole hand laid flat.
  palm: { patch: 'palm', axis: palm, along: [-1, .35, 0], room: .012, press: .0015, slide: .3, face: 1, loose: 1.6,
    lie: [...pads(1, 'index', 'middle', 'ring', 'pinky'), { patch: 'thumb.distal.pad', weight: .4 }],
    angles: { index: finger(8, 8, 4, 4), middle: finger(9, 9, 4, 0), ring: finger(10, 10, 5, -6), pinky: finger(11, 11, 5, -12), thumb: { abduct: -12, flex: -8, roll: 2, mcp: 2, ip: 8 } } },
  // The backs of loosely closed fingers, to rest the chin on.
  knuckles: { patch: 'middle.middle.back', axis: palm, along: [-.6, .5, -.4], room: .01, press: .0015, slide: .25, face: .6,
    lie: [{ patch: 'index.middle.back', weight: 1 }, { patch: 'ring.middle.back', weight: .5 }],
    angles: { index: finger(58, 82, 40, 0), middle: finger(62, 86, 42, 0), ring: finger(66, 88, 42, 0), pinky: finger(68, 86, 40, -2), thumb: { abduct: 6, flex: 14, roll: 10, mcp: 18, ip: 24 } } },
};
