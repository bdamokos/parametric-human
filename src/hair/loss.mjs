// Hair lost to illness, treatment or a tight style. Like the years, a loss is a
// share of the hairs at a direction from the middle of the scalp, so it works on
// the finished shape of any style. Brows, lashes, beard and down go with it as
// far as they do in people.
import { MathUtils, Vector3 } from 'three';
import { generator } from '../strands.mjs';
import { finite } from '../math.mjs';

const { abs, acos, atan2, cos, exp, floor, hypot, max, min, PI, sin } = Math, { clamp, smoothstep } = MathUtils;

// What is gone of the scalp, brows, lashes, beard and down when `strength` is 1.
const KINDS = {
  // Round patches, on the scalp in nine of ten people and in the beard or the
  // brows of some (Strazzulla et al. 2018, J Am Acad Dermatol 78:1).
  alopecia_areata: { strength: .5, patches: true },
  // All of the scalp, and all of the body (same review).
  alopecia_totalis: { strength: 1, scalp: 1 },
  alopecia_universalis: { strength: 1, scalp: 1, brows: 1, lashes: 1, beard: 1, down: 1 },
  // Hair that grows fast goes first. Brows and lashes follow after some months
  // and seldom go entirely (Trueb 2009, Semin Cutan Med Surg 28:11).
  chemotherapy: { strength: 1, scalp: 1, brows: .9, lashes: .85, beard: .9, down: .9, months: true },
  // Pulled out along the front and over the ears by braids, buns and weaves. A
  // thin fringe stays in front of the bare band (Samrao et al. 2011, Dermatol Online J 17:1).
  traction_alopecia: { strength: .5, line: true },
};
export const hairLosses = Object.freeze(Object.keys(KINDS));

/** `{ id: 'alopecia_areata' }` checked and completed, or null. */
export function readHairLoss(value) {
  if (value == null) return null;
  const given = typeof value === 'string' ? { id: value } : value;
  if (typeof given !== 'object' || Array.isArray(given)) throw new TypeError('Expected hairLoss as an id or an object with one');
  if (!Object.hasOwn(KINDS, given.id)) throw new RangeError('hairLoss.id is ' + given.id + ', not one of ' + hairLosses.join(', '));
  const kind = KINDS[given.id], loss = { id: given.id, strength: kind.strength, seed: 1, ...kind.months && { months: 0 } };
  for (const [name, v] of Object.entries(given)) {
    if (name === 'id') continue;
    if (!Object.hasOwn(loss, name)) throw new RangeError('Unknown hairLoss.' + name + ' for ' + given.id + ', not one of id, ' + Object.keys(loss).slice(1).join(', '));
    const top = { strength: 1, months: 1200, seed: 2 ** 32 }[name];
    if (finite(v, 'hairLoss.' + name) < 0 || v > top) throw new RangeError('Expected hairLoss.' + name + ' from 0 to ' + top);
    loss[name] = v;
  }
  // What the face and the body lose, each from 0 to 1. Brows and lashes come back a month after the scalp.
  const share = late => loss.strength ** .8 * (1 - back((loss.months ?? 0) - late));
  loss.lost = Object.fromEntries(['brows', 'lashes', 'beard', 'down'].map((part, i) => [part, share(i < 2 ? 1 : 0) * (kind[part] ?? 0)]));
  return loss;
}

// Hair comes back three to six weeks after the last treatment and grows a
// centimetre a month.
const back = months => smoothstep(months ?? 0, .7, 3);

// Beyond this share of a loss all over, long hair would be a few single strands.
const VEIL = .55;

/**
 * The hairstyle that is left. Hair that has lost more than half of its number is
 * cut down to short fuzz, as most people do. For the first months after
 * chemotherapy it is as short as it has grown by then, whatever style the recipe
 * names. A wig stays.
 */
export function hairAfter(hair, loss) {
  if (!hair || hair.wig || !loss || !KINDS[loss.id].scalp || loss.months >= 4 || loss.strength < (loss.months ? .5 : VEIL)) return hair;
  const { color, mirror } = typeof hair === 'string' ? {} : hair, keep = { ...color && { color }, ...mirror && { mirror } };
  if (!loss.months) return { id: 'shaved', ...keep, length: 3 };
  if (loss.months < 1.6) return { id: 'shaved', ...keep, length: clamp(10 * (loss.months - 1), 0, 3) };
  return (hair.id ?? hair) === 'shaved' ? hair : { id: 'buzz', ...keep };
}

/** The share of hairs lost at a direction from the middle of the scalp, as a function, or null. */
export function scalpLoss(loss, hairline) {
  if (!loss || !(loss.strength > 0)) return null;
  const kind = KINDS[loss.id], { strength } = loss;
  if (kind.scalp) {
    const all = strength * (1 - back(loss.months));
    // Before all of it is gone, hair thins out unevenly.
    return all > .01 ? Object.assign(d => all >= .97 ? 1 : clamp(all * (1 + .7 * (1 - all) * (sin(7 * d.x + 3 * d.z) * sin(6 * d.y - 4 * d.z) + .4 * sin(17 * d.x - 9 * d.y) * sin(15 * d.z + 5 * d.x))), 0, 1), { even: all, fuzz: all < .97 ? .3 : 0 }) : null;
  }
  if (kind.line) return Object.assign(d => {
    const side = abs(atan2(d.x, d.z)), above = d.y - hairline(side);
    // The hairline is steep at the temple, so take the nearest point of it.
    let inside = abs(above);
    for (let k = -8; k <= 8; k++) inside = min(inside, hypot(.06 * k, d.y - hairline(abs(side + .06 * k))));
    if (above < 0) inside = -inside;
    // Widest over the temples. Its inner edge is uneven and thins out over centimetres.
    const wide = (.05 + .22 * strength) * (.45 + .75 * smoothstep(side, .35, 1.1)) * (1 - smoothstep(side, 1.5, 1.95)) * (1 + .2 * sin(5.3 * side + 1) + .12 * sin(13 * side + 2));
    if (wide < .01) return 0;
    return min(.96, .5 + .8 * strength) * smoothstep(inside, .015, .06) * (1 - smoothstep(inside, .3 * wide, 1.9 * wide + .05));
  }, { edge: 2.5, fuzz: .28 });
  // Patches of one to five centimetres that keep apart, some running together.
  const random = generator(9011 + 31 * loss.seed), many = 1 + floor(7 * strength), spots = [];
  for (let tries = 0; spots.length < many && tries < 200; tries++) {
    const polar = acos(1 - random() * 1.15), turn = 2 * PI * random(), at = new Vector3(sin(polar) * sin(turn), cos(polar), sin(polar) * cos(turn));
    const size = (.1 + .16 * random() ** 1.5) * (.8 + .5 * strength);
    if (at.y - hairline(turn > PI ? turn - 2 * PI : turn) < -.02 || spots.some(s => s.at.angleTo(at) < .75 * (s.size + size))) continue;
    spots.push({ at, size, phase: 2 * PI * random() });
  }
  return Object.assign(d => {
    let lost = 0;
    for (const { at, size, phase } of spots) {
      const angle = d.angleTo(at);
      if (angle < 1.4 * size) lost = max(lost, 1 - smoothstep(angle / size + .08 * sin(3 * atan2(d.x - at.x, d.z - at.z) + phase) + .05 * sin(8 * atan2(d.x - at.x, d.z - at.z) + 2 * phase), .74, 1.14));
    }
    return lost;
  }, { roots: true, edge: 1.7, fuzz: .1 });
}
