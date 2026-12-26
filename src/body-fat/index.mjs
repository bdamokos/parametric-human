// Where an adult carries fat, the form of the buttocks, and skin that has lost its
// hold. Three fields of a recipe meet here: `bodyFat`, `glutes` and the age. This is the only entry point.
import { contract } from '../contract.mjs';
import { finite } from '../math.mjs';
import { shapeBodyFat } from './shape.mjs';
import { followHips as follow } from './hips.mjs';

export const BODY_FAT = 'body_fat';
const read = (value, ranges, field) => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Expected ' + field + ' as an object of traits');
  const out = Object.fromEntries(Object.keys(ranges).map(name => [name, 0]));
  for (const [name, v] of Object.entries(value)) {
    if (v === undefined) continue;
    if (!Object.hasOwn(ranges, name)) throw new RangeError('Unknown trait ' + field + '.' + name + ', not one of ' + Object.keys(ranges).join(', '));
    const [low, high] = ranges[name];
    if (finite(v, field + '.' + name) < low || v > high) throw new RangeError(`Expected ${field}.${name} from ${low} to ${high}`);
    out[name] = v;
  }
  return out;
};
/** `{ distribution: .5 }` checked and completed. */
export const readBodyFat = (value = {}) => read(value, contract.bodyFat.ranges, 'bodyFat');
/** `{ fullness: .5 }` checked and completed. */
export const readGlutes = (value = {}) => read(value, contract.glutes.ranges, 'glutes');

/** Check the fields of a recipe that belong to this module, and keep them to adults. */
export function checkBodyFat({ bodyFat, glutes, skin }, adult) {
  if (!adult && (bodyFat !== undefined || glutes !== undefined || skin?.cellulite)) throw new RangeError('Body fat, buttocks and cellulite are for adult figures');
  if (bodyFat !== undefined) readBodyFat(bodyFat);
  if (glutes !== undefined) readGlutes(glutes);
}

/**
 * Shape a figure in its bind pose. `years` are the amounts of its age. Returns the
 * metadata with one more identity target, or null for the body of the base.
 */
export function* applyBodyFat(parts, meta, identity, { bodyFat, glutes, wardrobe }, years, own) {
  const fat = readBodyFat(bodyFat), seat = readGlutes(glutes), age = { seat: 0, arms: 0, bend: years?.headForward ?? 0, ...years?.skin };
  if (![...Object.values(fat), ...Object.values(seat)].some(Boolean) && age.seat < .02 && age.arms < .02) return null;
  return yield* shapeBodyFat(parts, meta, identity, BODY_FAT, { fat, seat, age, dressed: wardrobe?.length > 0 }, own);
}

/** What follows the pose of the hips: a part for `installed`, or null for a figure without its own buttocks. */
export const followHips = (figure, own) => follow(figure, readGlutes(figure.recipe.glutes), figure.years?.skin ?? { seat: 0 }, own);
