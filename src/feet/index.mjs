// The feet of an adult: how high the arch stands, which toe is the longest, the
// big toe of a bunion and swelling, and the toenails. This is the only entry point.
import { contract } from '../contract.mjs';
import { finite } from '../math.mjs';
import { roundFeet, smoothFeet } from './refine.mjs';
import { shapeFeet } from './shape.mjs';
import { installToenails, onToeEnds, readToenails, toenailSeats } from './toenails.mjs';

export const FEET = 'feet';
const { ranges, toes } = contract.feet;
const sided = ['bunion', 'arch'];

const within = (value, [low, high], name) => {
  if (finite(value, name) < low || value > high) throw new RangeError(`Expected ${name} from ${low} to ${high}`);
  return value;
};

/** `{ arch: .5, toes: 'greek' }` checked and completed, with `arch` and `bunion` for each side. */
export function readFeet(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Expected feet as an object of traits');
  const out = { arch: { l: 0, r: 0 }, bunion: { l: 0, r: 0 }, swelling: 0, toes: null };
  for (const [name, given] of Object.entries(value)) {
    if (given === undefined) continue;
    if (name === 'toes') {
      if (!toes.includes(given)) throw new RangeError('Expected feet.toes as ' + toes.join(', '));
      out.toes = given;
    } else if (!Object.hasOwn(ranges, name)) throw new RangeError('Unknown trait of the feet ' + name + ', not one of ' + [...Object.keys(ranges), 'toes'].join(', '));
    else if (sided.includes(name) && given !== null && typeof given === 'object') for (const [side, one] of Object.entries(given)) {
      if (!Object.hasOwn(out[name], side)) throw new RangeError('Expected feet.' + name + ' for l or r, not ' + side);
      out[name][side] = within(one, ranges[name], 'feet.' + name + '.' + side);
    } else {
      const one = within(given, ranges[name], 'feet.' + name);
      out[name] = sided.includes(name) ? { l: one, r: one } : one;
    }
  }
  return out;
}

/** Check the fields of a recipe that belong to this module, and keep them to adults. */
export function checkFeet({ feet, toenails }, adult) {
  if (!adult && (feet !== undefined || toenails !== undefined)) throw new RangeError('The shape of feet and toenails is for adult figures');
  if (feet !== undefined) readFeet(feet);
  if (toenails !== undefined) readToenails(toenails);
}

/** Shape the feet of a figure in its bind pose. Returns its metadata with one more identity target, or null without `feet`. */
export function* applyFeet(parts, meta, identity, value, own) {
  if (value === undefined) return null;
  return yield* shapeFeet(parts, meta, identity, FEET, readFeet(value), own);
}

export { installToenails, onToeEnds, roundFeet, smoothFeet, toenailSeats };
