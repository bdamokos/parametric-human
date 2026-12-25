// Handshapes in the words of a signer: how each finger is bent, how the
// fingers stand to each other and what the thumb does. The bends follow
// HamNoSys. readSignShape turns them into the angles and contacts that
// planHandshape takes.
import { HANDSHAPES, LETTERS } from './hand-library.mjs';
import { FINGERS } from './hand-model.mjs';

// Degrees of flexion at the knuckle, the middle and the end joint.
export const BENDS = {
  straight: [3, 4, 2],
  lean: [22, 10, 5],
  bent: [72, 6, 3],
  round: [38, 44, 24],
  ring: [52, 48, 26],
  hooked: [14, 84, 52],
  double_bent: [66, 72, 34],
  closed: [92, 104, 72],
};
const apart = { index: 13, middle: 1, ring: -12, pinky: -24 }, natural = { index: 4, middle: 0, ring: -5, pinky: -11 };
const together = { index: -4, middle: 0, ring: 3, pinky: 6 }, folded = { index: -4, middle: 0, ring: 4, pinky: 8 };

export const THUMBS = {
  across: { abduct: 22, flex: 34, roll: 26, mcp: 40, ip: 40 },
  tucked: { abduct: 28, flex: 32, roll: 20, mcp: 40, ip: 20 },
  folded: { abduct: 24, flex: 38, roll: 16, mcp: 34, ip: 12 },
  up: { abduct: -6, flex: -18, roll: 0, mcp: 0, ip: 0 },
  beside: { abduct: 0, flex: 8, roll: 4, mcp: 0, ip: 4 },
  out: { abduct: -20, flex: -22, roll: 0, mcp: 0, ip: 0 },
  forward: { abduct: 36, flex: -14, roll: 14, mcp: 0, ip: 0 },
  opposed: { abduct: 32, flex: 14, roll: 46, mcp: 14, ip: 18 },
  round: { abduct: 34, flex: -6, roll: 38, mcp: 12, ip: 24 },
};

export function readSignShape(shape) {
  const { like, fingers = 'straight', thumb = 'beside', spread, lead, contacts, via, squeeze, ...own } = shape;
  // One of the handshapes of the library.
  if (like) return LETTERS[like] ?? HANDSHAPES[like];
  const angles = {}, bend = name => {
    if (!BENDS[name]) throw new RangeError('Unknown bend ' + name);
    return BENDS[name];
  };
  const asked = digit => { const of = own[digit] ?? fingers; return typeof of === 'object' ? { bend: 'straight', ...of } : { bend: of }; };
  const up = FINGERS.filter(digit => asked(digit).bend !== 'closed');
  for (const digit of FINGERS) {
    const { bend: name, ...exact } = asked(digit), [mcp, pip, dip] = bend(name);
    const side = up.includes(digit) ? { apart, together }[spread] ?? natural : folded;
    angles[digit] = { mcp, pip, dip, spread: side[digit], ...(name === 'closed' && { ring: { cup: 5 }, pinky: { cup: 14 } }[digit]), ...exact };
  }
  if (typeof thumb === 'string' && !THUMBS[thumb]) throw new RangeError('Unknown thumb ' + thumb);
  angles.thumb = typeof thumb === 'string' ? { ...THUMBS[thumb] } : { ...THUMBS[thumb.as ?? 'beside'], ...thumb };
  delete angles.thumb.as;
  // Fingers that close all the way squeeze each other and sink into the palm.
  if (!up.length && thumb === 'across' && !contacts) return HANDSHAPES.fist;
  const { angles: tight, ...press } = HANDSHAPES.fist.press;
  if (up.length < FINGERS.length) press.angles = Object.fromEntries(FINGERS.filter(digit => !up.includes(digit)).map(digit => [digit, tight[digit]]));
  // Crossed fingers squeeze each other at their roots.
  if (squeeze) press.digits = squeeze;
  const over = thumb === 'across' ? FINGERS.find(digit => !up.includes(digit) && digit !== 'index') ?? 'middle' : null;
  return {
    angles,
    lead: lead ?? (thumb === 'across' || thumb === 'beside' ? FINGERS : undefined),
    via,
    press: press.angles && press,
    contacts: contacts ?? (over ? [{ a: 'thumb.pad', b: over + '.middle.back', slide: .15, face: .5 }] : []),
  };
}
