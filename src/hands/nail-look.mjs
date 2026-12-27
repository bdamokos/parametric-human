// What nails wear: the recipe field `nails`, checked and worked out for each of
// the ten. Every option but `seed` takes one value for all nails, or values by
// name: `thumb` for both hands, `thumb_l` for one, `all` for the rest.
import { finite } from '../math.mjs';
import { DIGITS } from '../shared/hand-model.mjs';
import { readPicture } from './nail-pictures.mjs';

export const NAILS = ['l', 'r'].flatMap(side => DIGITS.map(digit => digit + '_' + side));
export const NAIL_SHAPES = Object.freeze(['natural', 'square', 'round', 'almond', 'coffin', 'stiletto']);

const span = (low, high, unit = '') => (value, name) => {
  if (finite(value, name) < low || value > high) throw new RangeError(`Expected ${name} from ${low} to ${high}${unit}`);
  return value;
};
const colour = (value, name) => {
  if (typeof value !== 'string' || !/^#[\da-f]{6}$/i.test(value)) throw new RangeError(`Expected ${name} as #rrggbb`);
  return value.toLowerCase();
};
const options = {
  length: span(0, 20, ' mm'),
  shape(value, name) {
    if (!NAIL_SHAPES.includes(value)) throw new RangeError(`Expected ${name} as ${NAIL_SHAPES.join(', ')}`);
    return value;
  },
  built(value, name) {
    if (typeof value !== 'boolean') throw new TypeError(`Expected ${name} as true or false`);
    return value;
  },
  color: colour,
  tip: colour,
  gloss: span(0, 1),
  metal: span(0, 1),
  pictures: readPicture,
  chips: span(0, 1),
  grown: span(0, 6, ' mm'),
  worn: span(0, 1),
  bitten: span(0, 1),
  broken: span(0, 1),
};

// Whose nails they are: the field of the recipe, the digits and every nail by name.
const FINGERS = { field: 'nails', digits: DIGITS, names: NAILS, options };
export const nailOptions = options, upTo = span;

const named = value => value !== null && typeof value === 'object' && !value.isTexture && !value.image;

export function readNails(given = {}, seed = 0, { field, digits, names, options } = FINGERS) {
  if (given === null || typeof given !== 'object' || Array.isArray(given)) throw new TypeError(`Expected ${field} as an object`);
  const { seed: own = seed, ...rest } = given, each = Object.fromEntries(names.map(name => [name, {}]));
  finite(own, field + '.seed');
  for (const [key, value] of Object.entries(rest)) {
    if (!Object.hasOwn(options, key)) throw new RangeError(`Unknown option ${field}.${key}. Expected ${Object.keys(options).join(', ')} or seed`);
    if (value === undefined) continue;
    const values = named(value) ? value : { all: value }, read = {};
    for (const [name, one] of Object.entries(values)) {
      if (name !== 'all' && !digits.includes(name) && !names.includes(name)) throw new RangeError(`Unknown nail ${name} in ${field}.${key}`);
      read[name] = options[key](one, field + '.' + key + (values === value ? '.' + name : ''));
    }
    for (const name of names) {
      const found = read[name] ?? read[name.slice(0, -2)] ?? read.all;
      if (found !== undefined) each[name][key] = found;
    }
  }
  for (const nail of Object.values(each)) {
    const { length = 0, shape = 'natural', color, tip, pictures } = nail, painted = Boolean(color || tip || pictures);
    Object.assign(nail, { length, shape, painted, built: nail.built ?? (length >= 6 && shape !== 'natural'), gloss: nail.gloss ?? (painted ? 1 : .4),
      metal: nail.metal ?? 0, chips: nail.chips ?? 0, grown: nail.grown ?? 0, worn: nail.worn ?? 0, bitten: nail.bitten ?? 0, broken: nail.broken ?? 0 });
  }
  return { seed: own, each };
}

// The options as plain data that makes the same nails again. Pictures keep only
// the name of their texture.
export function describeNails(given = {}, seed) {
  const { pictures, ...rest } = given, bare = picture => picture.isTexture ? { image: picture.name } : { ...picture, image: picture.image.name };
  return structuredClone({ ...rest, seed: given.seed ?? seed,
    ...(pictures && { pictures: named(pictures) ? Object.fromEntries(Object.entries(pictures).map(([name, one]) => [name, bare(one)])) : bare(pictures) }) });
}
