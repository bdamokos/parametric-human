// What a garment next to the skin does to the chest of an adult: it lifts, holds
// together, rounds and presses, and it takes away a part of the motion. No
// garment is drawn, so the shape is there under any clothes.
import { contract } from './contract.mjs';

const { underlayers, sides, surgery, adultFrom } = contract.chest;

/**
 * `hold` is the share of the droop that goes, `lift` how much further up it turns,
 * `raise` how far it moves up the ribs, in metres, `gather` how far both sides move to the middle, `round` how much
 * the upper half fills, `press` the share of the depth that is pressed away and
 * `spread` how much wider that makes it. `free` is the share of the motion against
 * the trunk that is left, sideways, up and down, and forward, and `shows` how much of
 * `chest.print` comes through: nothing where it is lined or pressed.
 */
export const SUPPORT = Object.freeze({
  bralette: { hold: .5, lift: .03, raise: .004, gather: .2, round: .1, press: 0, spread: 0, free: [.85, .8, .85], shows: .35 },
  everyday: { hold: 1, lift: .2, raise: .014, gather: .8, round: .55, press: 0, spread: 0, free: [.68, .61, .7], shows: 0 },
  sports: { hold: 1, lift: .12, raise: .011, gather: .5, round: .2, press: .2, spread: .07, free: [.44, .37, .42], shows: 0 },
  binder: { hold: .8, lift: 0, raise: 0, gather: -.1, round: 0, press: .58, spread: .2, free: [.25, .2, .22], shows: 0 },
});
if (underlayers.some(name => name !== 'none' && !SUPPORT[name])) throw new Error('An underlayer has no support');

/** The support of an underlayer by name, or null for none. */
export function readUnderlayer(name = 'none') {
  if (!underlayers.includes(name)) throw new RangeError('Unknown underlayer ' + name + ', not one of ' + underlayers.join(', '));
  return SUPPORT[name] ?? null;
}

// How the tissue of one side differs from that of the breast: what it yields to a
// load, how much of the droop it takes on, and how round its upper half is. An
// implant keeps its form, and tissue from the belly behaves almost like a breast.
const NATURAL = { yield: 1, sinks: 1, round: 0 }, TISSUE = { implant: { yield: .4, sinks: .35, round: .55 }, flap: { yield: .85, sinks: .75, round: .12 }, mastectomy: { yield: 0, sinks: 0, round: 0, flat: true } };

/** The tissue of each side after the operations in `chest`. */
export function readSurgery(chest = {}) {
  const out = { l: NATURAL, r: NATURAL };
  for (const name of surgery) {
    const where = chest[name];
    if (where === undefined) continue;
    if (!sides.includes(where)) throw new RangeError('Expected chest.' + name + ' as one of ' + sides.join(', '));
    for (const side of where === 'both' ? ['l', 'r'] : [where[0]]) {
      if (out[side] !== NATURAL) throw new RangeError('Two operations on one side of the chest');
      out[side] = TISSUE[name];
    }
  }
  return out;
}

/** Refuse an underlayer, operations and a print to an adult body whose recipe names a younger age. */
export function adultFields({ chest, underlayer, age }) {
  const [asked] = [underlayer !== undefined && 'underlayer', ...[...surgery, 'print'].map(name => chest?.[name] !== undefined && 'chest.' + name)].filter(Boolean);
  if (asked && age < adultFrom) throw new RangeError(asked + ' is for adult figures');
}

/**
 * How the tissue swings after a jolt, as turns a second and a share of critical
 * damping. What holds it makes it stiffer and calms it sooner, and so does an implant.
 */
export function swingOf(tissue, support) {
  const soft = tissue ? (tissue.l.yield + tissue.r.yield) / 2 : 1, free = support ? support.free[1] : 1;
  return { frequency: 2.4 * (1 + .45 * (1 - soft)) * (1 + .5 * (1 - free)), damping: .3 + .3 * (1 - free) + .15 * (1 - soft) };
}
