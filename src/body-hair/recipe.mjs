// What a recipe says about the hair of the body and how it is shaved.
import { finite } from '../math.mjs';

const { max, min } = Math;

/** Areas of the body that grow hair of their own, and those that a razor can take. */
export const hairAreas = Object.freeze(['chest', 'belly', 'back', 'shoulders', 'arms', 'hands', 'underarms', 'legs', 'feet']);
export const shavingAreas = Object.freeze(['face', 'chest', 'belly', 'back', 'arms', 'underarms', 'legs']);

// How `amount` spreads over the areas of a woman and of a man in the middle of
// the range. An area that a recipe names takes its own value.
const PATTERN = {
  female: { chest: .02, belly: .1, back: 0, shoulders: 0, arms: .5, hands: .1, underarms: .85, legs: .75, feet: .1 },
  male: { chest: .9, belly: .9, back: .4, shoulders: .35, arms: 1, hands: .75, underarms: 1.1, legs: 1.15, feet: .6 },
};

function share(value, name, top = 1) {
  if (finite(value, name) < 0 || value > top) throw new RangeError('Expected ' + name + ' from 0 to ' + top);
  return value;
}
const table = (value, name) => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Expected ' + name + ' as an object');
  return value;
};
function known(value, list, name) {
  for (const key of Object.keys(value)) if (!list.includes(key)) throw new RangeError('Unknown ' + name + ' ' + key + ', not one of ' + list.join(', '));
}

/**
 * The amounts of a recipe, complete: every area from 0 to 1, where 1 is as dense
 * as such hair gets, `down` for the fine fair hair in between, `curl` from
 * straight to coiled, and `color` or null for one that suits the head.
 */
export function readBodyHair(given, family) {
  if (given === undefined || given === null) return null;
  const value = typeof given === 'number' ? { amount: given } : table(given, 'bodyHair');
  known(value, ['amount', ...hairAreas, 'down', 'curl', 'color', 'seed'], 'field of bodyHair');
  const amount = share(value.amount ?? 0, 'bodyHair.amount'), out = {};
  for (const area of hairAreas) out[area] = value[area] === undefined ? min(1, amount * PATTERN[family][area]) : share(value[area], 'bodyHair.' + area);
  if (value.color !== undefined && !/^#[0-9a-f]{6}$/i.test(value.color)) throw new TypeError('Expected bodyHair.color as #rrggbb');
  return { ...out, down: share(value.down ?? .5, 'bodyHair.down'), curl: value.curl === undefined ? null : share(value.curl, 'bodyHair.curl'),
    color: value.color ?? null, seed: share(value.seed ?? 0, 'bodyHair.seed', 2 ** 32) };
}

const MARKS = { missed: 1, burn: 1, bumps: 1, nicks: 12 };
/**
 * Every shaved area as `{ days, missed, burn, bumps, nicks }`: days since the
 * razor, the share of hairs it left standing in hollows and over bones, sore
 * skin, ingrown hairs, and the number of small cuts. A face also has the
 * `density` and `patchy` of the beard that would grow, as in facial-hair.mjs.
 */
export function readShaving(given) {
  if (given === undefined || given === null) return null;
  known(table(given, 'shaving'), shavingAreas, 'area of shaving');
  return Object.fromEntries(Object.entries(given).map(([area, value]) => {
    const name = 'shaving.' + area, entry = typeof value === 'number' ? { days: value } : table(value, name);
    known(entry, ['days', ...Object.keys(MARKS), ...area === 'face' ? ['density', 'patchy'] : []], 'field of ' + name);
    return [area, { days: share(entry.days ?? 0, name + '.days', 60), ...area === 'face' && { density: share(entry.density ?? 1, name + '.density'), patchy: share(entry.patchy ?? 0, name + '.patchy') }, ...Object.fromEntries(Object.entries(MARKS).map(([key, top]) => [key, share(entry[key] ?? 0, name + '.' + key, top)])) }];
  }));
}

/** The hair that is there when a razor meets it: the usual amount where a recipe shaves an area and says nothing of its hair. */
export function beforeShaving(hair, shaving, given, family) {
  const full = hair ?? readBodyHair({ down: 0 }, family);
  for (const area of Object.keys(shaving ?? {})) for (const part of area === 'back' ? ['back', 'shoulders'] : [area]) {
    if (hairAreas.includes(part) && !full[part] && given?.[part] === undefined) full[part] = max(full[part], .5 * PATTERN[family][part]);
  }
  return full;
}
