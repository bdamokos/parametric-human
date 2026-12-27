// Nobody is the same on both sides. `asymmetry` in a recipe gives a figure its
// own uneven face, a higher shoulder, a head that rests at an angle, a smile
// that pulls to one side and a favourite leg.
import { contract } from './contract.mjs';
import { finite } from './math.mjs';

const { ranges } = contract.asymmetry;

// { shoulders: .4 } checked, with zero for what is missing, or null when both
// sides are alike.
export function readAsymmetry(value = {}) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Expected asymmetry as an object');
  for (const [name, v] of Object.entries(value)) {
    if (name === 'seed') finite(v, 'asymmetry seed');
    else if (!Object.hasOwn(ranges, name)) throw new RangeError('Unknown asymmetry ' + name + ', only ' + Object.keys(ranges).join(', ') + ' and seed');
    else if (finite(v, name) < ranges[name][0] || v > ranges[name][1]) throw new RangeError('Expected ' + name + ' from ' + ranges[name].join(' to '));
  }
  const result = Object.fromEntries(Object.keys(ranges).map(name => [name, value[name] ?? 0]));
  return Object.values(result).some(Boolean) ? { seed: 0, ...value, ...result } : null;
}

// Left minus right, as one standard deviation of a typical adult, in millimetres.
// Upper lids differ by about .6 mm between the eyes (Ju et al. 2024, 301 adults).
// A new part goes last, so that the others keep what their seed draws.
const SIDES = { eye: 1.2, ear: 3, flare: 2.6, nostril: .8, wing: 1.2, cheek: 2.6, front: 2.4, jaw: 4, cant: 2.4, brow: 1.8, fold: .8, lid: .6 };
export const sides = Object.keys(SIDES);

// How far the parts of a face differ between its halves: half the difference,
// in millimetres, positive when the left is higher, wider or further forward.
export function unevenFace({ face, seed }) {
  let state = Math.imul(Math.floor(seed) ^ 0x9e3779b9, 0x85ebca6b) >>> 0;
  const draw = () => {
    state = state + 0x6d2b79f5 >>> 0;
    let t = Math.imul(state ^ state >>> 15, 1 | state);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
  // Close to normal, and never beyond two deviations.
  return Object.fromEntries(Object.entries(SIDES).map(([name, sd]) => {
    const v = 2 * (draw() + draw() + draw() - 1.5);
    return [name, face * sd / 2 * Math.min(Math.max(v, -2), 2)];
  }));
}

// A smile that starts on both sides ends up weaker on one of them. The stronger
// side goes no further than before, so its lips stay off the teeth. A felt smile
// is much more even than a polite one (Ekman et al. 1981, Psychophysiology 18:101),
// and what it loses would be missing round both eyes.
// Written as `function pullSmile`, it gets lost in the minifier of webpack 5.114.
export const pullSmile = (frame, pull) => {
  const name = 'expr_smile_social_' + (pull > 0 ? 'l' : 'r');
  if (!pull || !(name in frame)) return frame;
  for (const [both, most] of [['smile', .35], ['expr_smile_duchenne', .1]]) {
    if (!frame[both]) continue;
    const share = most * Math.abs(pull);
    frame[name] = Math.min(1, frame[name] + share * frame[both]);
    frame[both] *= 1 - share;
  }
  return frame;
};
