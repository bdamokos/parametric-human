// What somebody wears on the face, checked and completed. A look is plain data: one
// field for each product, and none of them for a bare face.
import { Color } from 'three';
import { finite } from '../math.mjs';

/** How a product lies on the skin: roughness, how far it covers the gloss of the skin itself, and wet shine. */
export const FINISH = Object.freeze({
  matte: { rough: .68, film: .8, gloss: 0 },
  satin: { rough: .45, film: .75, gloss: 0 },
  dewy: { rough: .33, film: .7, gloss: 0 },
  gloss: { rough: .3, film: .85, gloss: 1 },
});
/** Names of the finishes. */
export const finishes = Object.freeze(Object.keys(FINISH));

const amount = usual => ({ usual, low: 0, high: 1 }), colour = usual => ({ usual, colour: true }), finish = usual => ({ usual, finish: true });
// Every product with its fields and what they are when left out. A colour of null suits the skin or the hair.
const PRODUCTS = {
  foundation: { color: colour(null), shade: { usual: 0, low: -1, high: 1 }, coverage: amount(.45), finish: finish('satin') },
  concealer: { color: colour(null), shade: { usual: .25, low: -1, high: 1 }, coverage: amount(.6), finish: finish('satin') },
  blush: { color: colour(null), amount: amount(.5), finish: finish('satin') },
  bronzer: { color: colour(null), amount: amount(.5), finish: finish('matte') },
  highlighter: { color: colour(null), amount: amount(.5) },
  lipTint: { color: colour(null), coverage: amount(.45), finish: finish('satin') },
  lipstick: { color: colour(null), coverage: amount(.85), finish: finish('satin') },
  lipGloss: { color: colour(null), coverage: amount(.12), shine: amount(.9) },
  eyeshadow: { color: colour('#8d6250'), crease: colour(null), amount: amount(.55), shimmer: amount(.2) },
  eyeliner: { color: colour('#17110f'), amount: amount(.85), width: amount(.35), wing: amount(.2), lower: amount(0) },
  mascara: { color: colour('#0b0908'), amount: amount(.7), length: amount(.5) },
  browFill: { color: colour(null), amount: amount(.5) },
};
/** Names of the products. */
export const makeupProducts = Object.freeze(Object.keys(PRODUCTS));
const STATES = { chapped: amount(0), balm: amount(0), wear: amount(0), smudge: amount(0) };

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function field({ usual, low, high, colour, finish }, value, label) {
  if (value === undefined || (value === null && usual === null)) return usual;
  if (finish) {
    if (!Object.hasOwn(FINISH, value)) throw new RangeError('Unknown ' + label + ' ' + value + '. Use ' + finishes.join(', '));
    return value;
  }
  if (colour) {
    if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) throw new TypeError('Expected ' + label + ' as #rrggbb');
    return value.toLowerCase();
  }
  if (finite(value, label) < low || value > high) throw new RangeError('Expected ' + label + ' from ' + low + ' to ' + high);
  return value;
}

/**
 * Check a look and fill in what it leaves out. A product is an object of its fields, or
 * `true` for the usual ones. What is left out is not worn.
 */
export function readMakeup(given = {}) {
  if (!isObject(given)) throw new TypeError('Expected makeup as an object');
  const out = {};
  for (const [name, value] of Object.entries(given)) {
    if (Object.hasOwn(STATES, name)) {
      out[name] = field(STATES[name], value, 'makeup.' + name);
      continue;
    }
    if (!Object.hasOwn(PRODUCTS, name)) throw new RangeError('Unknown ' + name + ' in makeup. Use ' + [...makeupProducts, ...Object.keys(STATES)].join(', '));
    if (value === undefined || value === false || value === null) continue;
    if (value !== true && !isObject(value)) throw new TypeError('Expected makeup.' + name + ' as an object or true');
    const fields = PRODUCTS[name], own = value === true ? {} : value;
    for (const key of Object.keys(own)) if (!Object.hasOwn(fields, key)) throw new RangeError('Unknown ' + key + ' in makeup.' + name + '. Use ' + Object.keys(fields).join(', '));
    out[name] = Object.fromEntries(Object.entries(fields).map(([key, rule]) => [key, field(rule, own[key], 'makeup.' + name + '.' + key)]));
  }
  for (const [name, rule] of Object.entries(STATES)) out[name] ??= rule.usual;
  return out;
}

const strength = { foundation: 'coverage', concealer: 'coverage', lipTint: 'coverage', lipstick: 'coverage' };
/** The products of a look that show, and whether the lips are chapped or balmed. */
export function worn(look) {
  const on = new Set(makeupProducts.filter(name => look[name] && (look[name][strength[name] ?? 'amount'] ?? 1) > 0));
  if (look.lipGloss && !look.lipGloss.coverage && !look.lipGloss.shine) on.delete('lipGloss');
  for (const name of ['chapped', 'balm']) if (look[name] > 0) on.add(name);
  return on;
}

export const linear = hex => new Color(hex).toArray();
// The usual colours, for the fairest skin and for the darkest.
const USUAL = { blush: ['#d8646e', '#84200f'], highlighter: ['#f3dcc4', '#9a6428'], lipTint: ['#b23a48', '#6a1a2c'], lipstick: ['#a3303b', '#66152a'], lipGloss: ['#c96a6a', '#5e2424'] };
/** The colour of a product, linear, or one that suits skin with this much melanin. */
export function colourOf(name, { color }, melanin) {
  if (color) return linear(color);
  const [fair, dark] = USUAL[name].map(linear), t = Math.min(1, Math.max(0, (melanin - .5) / 1.9));
  return fair.map((c, i) => c + (dark[i] - c) * t);
}
/** Pigment on a dark ground looks deeper than on a fair one, because less light comes back through it. */
export function onGround(rgb, ground) {
  const deep = 1 - .4 * (1 - Math.min(1, (.3 * ground[0] + .6 * ground[1] + .1 * ground[2]) / .3));
  return rgb.map(c => c * deep);
}
