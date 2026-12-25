import { contract } from '../../contract.mjs';

/** The refracting eyes of a figure, or undefined where they are painted. */
export const liveEyes = figure => figure.lod[0].find(mesh => mesh.material.userData.layers && mesh.material.name === contract.asset.materials.eyes);

/**
 * Lay `layer` on both eyes (see `patch` in material.mjs). Pictures of the eye, for files and
 * for path tracers, ask its `paint`: `key()` tells whether they are out of date, and
 * `iris(side, place, color)`, `lens(side)` and `white(side, place)` do in numbers what the
 * shader does, for the left eye with side 0 and the right one with 1.
 * Returns what takes the layer off again.
 */
export function layEye(material, layer) {
  const { layers } = material.userData;
  layers.push(layer);
  material.needsUpdate = true;
  return () => {
    const index = layers.indexOf(layer);
    if (index < 0) return;
    layers.splice(index, 1);
    material.needsUpdate = true;
  };
}
