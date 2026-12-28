// Who dyes their hair, and how it looks on the street. The shares are guesses for a
// European city: the colours one notices, and the plain one that covers the grey.
import { createRandom } from './math.mjs';

// Share of adults with dyed hair at an age, read between the points.
const SHARES = { feminine: [[18, .34], [35, .38], [55, .42], [70, .28], [85, .1]], masculine: [[18, .1], [30, .05], [50, .03], [85, .01]] };
const LONG = ['long_waves', 'long_layers', 'ponytail', 'low_ponytail', 'bun', 'half_up', 'chignon'], MIDDLE = ['bob', 'french_bob', 'wavy_bob', 'lob', 'shag', 'shoulder_layers', 'curtain_bangs', 'curly_bob', 'twist_out', 'locs'];
const TIED = ['ponytail', 'low_ponytail', 'bun', 'chignon'];

const between = (points, x) => {
  const i = points.findIndex(([at]) => x <= at);
  if (i < 1) return points.at(i)[1];
  const [[a, from], [b, to]] = [points[i - 1], points[i]];
  return from + (to - from) * (x - a) / (b - a);
};
const lightness = hex => [1, 3, 5].reduce((sum, k, i) => sum + [.21, .72, .07][i] * parseInt(hex.slice(k, k + 2), 16) / 255, 0);
const choose = (list, x) => {
  const all = list.reduce((sum, [share]) => sum + share, 0);
  let left = x * all;
  return (list.find(([share]) => (left -= share) < 0) ?? list[0])[1];
};
const among = (list, x) => list[Math.floor(x * list.length)];
const whole = (from, to, x) => Math.round(from + (to - from) * x);

const BLONDES = ['#cfae7c', '#d8bd8f', '#c49e68'], REDS = ['#7a3320', '#8c3f24', '#5e2320'], BRIGHT = ['#c4568c', '#3f7fae', '#3f8f7a', '#7d5aa6', '#b03a48'];

/** `hair.dye` of one sampled adult, or nothing. `hash` makes it repeatable. */
export function dyeOf({ sex, age, presentation }, { id, color }, hash) {
  if (!(age >= 18) || id === 'shaved') return undefined;
  // Always the same number of draws, so that one choice leaves the others as they are.
  const next = createRandom(hash), [has, which, tone, more, roots, turn] = Array.from({ length: 6 }, next), seed = 1 + Math.floor(99 * turn);
  const style = presentation === undefined || presentation === 'neutral' && has < .5 ? sex === 'female' ? 'feminine' : 'masculine' : presentation === 'neutral' ? 'masculine' : presentation;
  if (has >= between(SHARES[style], age)) return undefined;
  const young = age < 35, old = age >= 50, long = LONG.includes(id), middle = MIDDLE.includes(id), fair = lightness(color) > .45, light = among(BLONDES, tone);
  const bright = { kind: 'full', color: among(BRIGHT, tone), roots: whole(8, 45, roots), fade: +(.2 + .5 * more).toFixed(2), seed };
  return choose([
    // The colour of youth over the grey, with a line of it at the roots.
    [old ? 5 : age > 38 ? 1.5 : 0, { kind: 'full', color, roots: whole(2, 22, roots), seed }],
    [old ? 2 : 2.5, { kind: 'highlights', ...!fair && more < .4 && { color: light }, share: +(.2 + .25 * tone).toFixed(2), seed }],
    [fair ? 0 : old ? .8 : 1.2, { kind: 'full', color: among(REDS, tone), roots: whole(3, 30, roots), seed }],
    [fair ? .5 : 1, { kind: 'full', color: light, roots: whole(8, 45, roots), seed }],
    [long || middle && !old ? 2.6 : 0, { kind: 'balayage', ...more < .4 && { color: light }, seed }],
    [long && young ? .6 : 0, { kind: 'ombre', color: light, soft: +(.3 + .4 * more).toFixed(2), seed }],
    [young && (long || middle) ? .4 : 0, { kind: 'stripes', color: more < .6 ? light : among(BRIGHT, tone), at: [-35, 35], width: 24, seed }],
    [young && long && !TIED.includes(id) ? .3 : 0, { kind: 'under', color: among(BRIGHT, tone), fade: .3, seed }],
    [young ? .9 : age < 50 ? .3 : .08, bright],
  ], which);
}
