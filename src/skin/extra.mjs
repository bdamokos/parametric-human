// Paint that plugins add to the skin of an adult. A plugin's `skin` hook returns
// patches; here they become items like those of marks, so every level, the
// exporters and crowds show them, and no material is copied.
import { finite } from '../math.mjs';
import { frameAt, middlePlaces, pairedPlaces } from './places.mjs';
import { item, put } from './marks.mjs';

const chest = { chest_apex_l: 'l', chest_apex_r: 'r' };
/** Every place that a patch can lie on. */
export const skinPlaces = Object.freeze([...middlePlaces, ...pairedPlaces.flatMap(name => [name + '_l', name + '_r']), ...Object.keys(chest)]);
const pigment = ['melanin', 'blood', 'vein', 'height', 'gloss', 'plain'], fields = ['at', 'reach', 'paint', 'shift', 'turn'];

function checked(patch, id) {
  const name = 'Skin patch of ' + id;
  if (!patch || typeof patch !== 'object') throw new TypeError(name + ': expected an object');
  for (const key of Object.keys(patch)) if (!fields.includes(key)) throw new RangeError(name + ' has no ' + key + ', only ' + fields.join(', '));
  const { at, reach, paint, shift = [0, 0], turn = 0 } = patch;
  if (!skinPlaces.includes(at)) throw new RangeError(name + '.at is ' + at + ', not one of ' + skinPlaces.join(', '));
  if (!(finite(reach, name + '.reach') > 0) || reach > 200) throw new RangeError('Expected ' + name + '.reach above 0 and up to 200 mm');
  if (typeof paint !== 'function') throw new TypeError(name + '.paint must be a function');
  if (!Array.isArray(shift) || shift.length !== 2) throw new TypeError(name + '.shift must be two numbers');
  shift.forEach(v => finite(v, name + '.shift'));
  return { at, reach, paint, shift, turn: finite(turn, name + '.turn') };
}

/** The patches of all plugins with a `skin` hook, each asked once. */
export function askPatches(plugins, context) {
  return plugins.flatMap(plugin => {
    const list = plugin.skin?.(context) ?? [];
    if (!Array.isArray(list)) throw new TypeError('The skin hook of ' + plugin.id + ' must return a list of patches');
    return list.map(patch => checked(patch, plugin.id));
  });
}

// A patch this wide shows on a body without pictures of its own.
const LARGE = 15;
export const anyLarge = patches => patches.some(({ reach }) => reach >= LARGE);

/** One item of paint per patch, for `skinLayers`. `apex` gives the middle of the chest on one side. */
export function paintPatches(surface, patches, apex) {
  return patches.map(({ at, reach, paint, shift, turn }) => {
    const place = chest[at] ? apex?.(chest[at]) : at, frame = place && frameAt(surface, place, { shift, turn });
    if (!frame) throw new Error('This base has no ' + at + ' for a skin patch');
    return Object.assign(item(frame, { reach, paint(x, y, out) {
      const given = paint(x, y);
      if (!given) return;
      for (const key of Object.keys(given)) if (!pigment.includes(key)) throw new RangeError('Skin paint has no ' + key + ', only ' + pigment.join(', '));
      put(out, 1, given);
    } }), { large: reach >= LARGE });
  });
}
