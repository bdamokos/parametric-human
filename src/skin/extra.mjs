// Paint that plugins add to the skin of an adult. A plugin's `skin` hook returns
// patches; here they become items like those of marks, so every level, the
// exporters and crowds show them, and no material is copied.
import { Vector2, Vector3, Vector4 } from 'three';
import { finite } from '../math.mjs';
import { frameAt, middlePlaces, pairedPlaces } from './places.mjs';
import { item, put } from './marks.mjs';

const chest = { chest_apex_l: 'l', chest_apex_r: 'r' };
/** Every place that a patch can lie on. */
export const skinPlaces = Object.freeze([...middlePlaces, ...pairedPlaces.flatMap(name => [name + '_l', name + '_r']), ...Object.keys(chest)]);
const pigment = ['melanin', 'blood', 'vein', 'height', 'gloss', 'plain'], fields = ['at', 'frame', 'reach', 'paint', 'sheen', 'shift', 'turn'];
/** Most patches with a changing sheen that one figure can have. */
export const SHEENS = 8;

function checked(patch, id, landmarks) {
  const name = 'Skin patch of ' + id;
  if (!patch || typeof patch !== 'object') throw new TypeError(name + ': expected an object');
  for (const key of Object.keys(patch)) if (!fields.includes(key)) throw new RangeError(name + ' has no ' + key + ', only ' + fields.join(', '));
  const { at, frame, reach, paint, sheen, shift = [0, 0], turn = 0 } = patch;
  if (frame !== undefined) {
    if (typeof frame !== 'function') throw new TypeError(name + '.frame must be a function');
    for (const key of ['at', 'shift', 'turn']) if (key in patch) throw new RangeError(name + ' has a frame, so it takes no ' + key);
  } else if (!skinPlaces.includes(at) && !Object.hasOwn(landmarks, at)) throw new RangeError(name + '.at is ' + at + ', not one of ' + [...skinPlaces, ...Object.keys(landmarks)].join(', '));
  if (!(finite(reach, name + '.reach') > 0) || reach > 200) throw new RangeError('Expected ' + name + '.reach above 0 and up to 200 mm');
  if (typeof paint !== 'function') throw new TypeError(name + '.paint must be a function');
  if (sheen !== undefined) {
    if (!sheen || typeof sheen !== 'object') throw new TypeError(name + '.sheen must be an object with roughness and coat');
    for (const key of Object.keys(sheen)) {
      if (key !== 'roughness' && key !== 'coat') throw new RangeError(name + '.sheen has no ' + key + ', only roughness and coat');
      finite(sheen[key], name + '.sheen.' + key);
    }
  }
  if (!Array.isArray(shift) || shift.length !== 2) throw new TypeError(name + '.shift must be two numbers');
  shift.forEach(v => finite(v, name + '.shift'));
  return { id, at, frame, reach, paint, sheen, shift, turn: finite(turn, name + '.turn') };
}

/** The patches of all plugins with a `skin` hook, each asked once. */
export function askPatches(plugins, context) {
  const patches = plugins.flatMap(plugin => {
    const list = plugin.skin?.(context) ?? [];
    if (!Array.isArray(list)) throw new TypeError('The skin hook of ' + plugin.id + ' must return a list of patches');
    return list.map(patch => checked(patch, plugin.id, context.meta.landmarks ?? {}));
  });
  if (patches.filter(({ sheen }) => sheen).length > SHEENS) throw new RangeError('A figure can have ' + SHEENS + ' skin patches with a sheen');
  return patches;
}

// A patch this wide shows on a body without pictures of its own.
const LARGE = 15;
export const anyLarge = patches => patches.some(({ reach }) => reach >= LARGE);

// The vertex next to a point, among `points` of any space.
function nearest(points, { x, y, z }) {
  let best = Infinity, found = 0;
  for (let i = 0; i < points.length; i += 3) {
    const d = (points[i] - x) ** 2 + (points[i + 1] - y) ** 2 + (points[i + 2] - z) ** 2;
    if (d < best) [best, found] = [d, i];
  }
  return found;
}

// A landmark belongs to the skin of the base. It goes where the skin beside it goes.
function landmarkOn({ points, position: { array } }, { position }) {
  const [x, y, z] = position, i = nearest(array, { x, y, z });
  return new Vector3(points[i] + x - array[i], points[i + 1] + y - array[i + 1], points[i + 2] + z - array[i + 2]);
}

const axes = ['point', 'n', 'x', 'y'];
function ownFrame({ id, frame }, surface, figure) {
  const name = 'The frame of a skin patch of ' + id, found = frame(surface, figure);
  for (const key of axes) if (!found?.[key]?.isVector3 || !found[key].toArray().every(Number.isFinite)) throw new TypeError(name + ' must return { point, n, x, y } as Vector3');
  const { n, x, y } = found;
  if ([n, x, y].some(v => Math.abs(v.length() - 1) > .01) || [[n, x], [n, y], [x, y]].some(([a, b]) => Math.abs(a.dot(b)) > .01)) throw new RangeError(name + ' needs n, x and y of length one, at right angles');
  return found;
}

/** One item of paint per patch, for `skinLayers`. A `sheen` also gets the place it lies on, on the skin of the base. */
export function paintPatches(surface, patches, figure) {
  const { landmarks = {} } = figure.meta;
  return patches.map(patch => {
    const { at, frame: own, reach, paint, sheen, shift, turn } = patch, apex = chest[at];
    const place = own ? null : apex ? figure.chest?.middle(apex) : skinPlaces.includes(at) ? at : landmarkOn(surface, landmarks[at]);
    const frame = own ? ownFrame(patch, surface, figure) : place && frameAt(surface, place, { shift, turn });
    if (!frame) throw new Error('This base has no ' + at + ' for a skin patch');
    const known = sheen ? [...pigment, 'sheen'] : pigment, made = item(frame, { reach, paint(x, y, out) {
      const given = paint(x, y);
      if (!given) return;
      for (const key of Object.keys(given)) if (!known.includes(key)) throw new RangeError('Skin paint has no ' + key + ', only ' + known.join(', '));
      put(out, 1, given);
      if (sheen) out[6] = Math.max(out[6], given.sheen ?? 1);
    } });
    if (!sheen) return Object.assign(made, { large: reach >= LARGE });
    const { array } = surface.position, i = nearest(surface.points, frame.point);
    return Object.assign(made, { large: reach >= LARGE, sheen, home: new Vector4(array[i], array[i + 1], array[i + 2], 1000 / reach) });
  });
}

const within = (v, low) => Math.min(Math.max(Number(v) || 0, low), 1);
/** The uniforms of the patches with a sheen, read anew for each picture. */
export function sheenUniforms(items) {
  const own = items.filter(({ sheen }) => sheen), values = own.map(() => new Vector2());
  return own.length ? { skinSheenAt: { value: own.map(({ home }) => home) }, skinSheens: { get value() {
    own.forEach(({ sheen }, i) => values[i].set(within(sheen.roughness, -1), within(sheen.coat, 0)));
    return values;
  } } } : null;
}
