// What every part of this module has in common: its options, and fitting again
// after each pose.
import { Color } from 'three';
import { motionStates } from '../shared/cloth.mjs';
import { adultsOnly } from '../shared/grown.mjs';
import { dents } from '../shared/own-geometry.mjs';
import { made } from '../shared/pose-grid.mjs';

const fittings = new WeakMap();

// Clothes that a solver has moved are laid anew as soon as someone reads them.
// That is done here first, free of all straps. Then they stay as they are while
// the parts are fitted.
function still(figure, work) {
  const clothes = motionStates.get(figure);
  if (!clothes) return work();
  if (!clothes.layers.settled(clothes.level())) dents.get(figure)?.lift();
  for (const mesh of figure.lod.flat()) void mesh.geometry?.attributes.position;
  return clothes.quietly(work);
}

/** One of a list of names, or a RangeError. */
export function choose(value, names, label) {
  if (!names.includes(value)) throw new RangeError('Expected ' + label + ' as ' + names.join(', '));
  return value;
}
export const colour = (value, usual) => new Color(value ?? usual);

/**
 * An accessory for the library. `make` builds its pieces and returns fit(), which
 * lays them on the wearer in the present pose.
 */
export function orthosis(make, options, sockets = ['waist']) {
  return {
    sockets, options: ['color', ...options],
    * install({ figure, socket, options: given, addMesh, own }) {
      const side = options.includes('side') ? choose(given.side ?? 'l', ['l', 'r', 'both'], 'side') : null;
      adultsOnly(figure, 'Orthotics');
      const lay = yield* made(make({ figure, socket, options: given, addMesh, own, sides: side === 'both' ? ['l', 'r'] : [side] }));
      const fit = () => still(figure, lay);
      const list = fittings.get(figure) ?? fittings.set(figure, new Set()).get(figure);
      list.add(fit);
      return { afterPose: () => fit(), dispose: () => list.delete(fit) };
    },
  };
}

/** Fit all parts of a figure again after its joints, face or clothes moved without setPose. */
export function fitOrthotics(figure) {
  adultsOnly(figure, 'Orthotics');
  for (const fit of fittings.get(figure) ?? []) fit();
  return figure;
}
