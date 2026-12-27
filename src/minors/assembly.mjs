// The assembly that babies, children and teenagers have in common. They are always
// dressed, in one of the outfits of their base. Plugins and features for adults are not for them.
import { Color } from 'three';
import { assembling } from '../core/assemble.mjs';
import { textileInSteps } from '../wardrobe/textiles.mjs';

// `cloth` and `colors` are those of the outfit, by the names of its parts, and
// `resources` goes with the figure.
export function* assembleYoung(kind, scene, recipe, { stage, variant, features, form, library, options, cloth, colors, resources = [] }) {
  const registry = { variant: () => variant, get: () => ({ stage }) };
  const figure = yield* assembling(kind, scene, recipe, { ...options, features, plugins: [], registry, library, form });
  const simple = !figure.atLeast('cloth', 'woven'), materials = {};
  for (const mesh of new Set(figure.lod.flat())) {
    const slot = /^Garment_(\w+)$/.exec(mesh.material.name)?.[1];
    if (!Object.hasOwn(cloth, slot ?? '')) continue;
    materials[slot] ??= yield* textileInSteps(slot, resource => (resources.push(resource), resource), simple, cloth[slot][0],
      new Color(colors[slot] ?? cloth[slot][1]), false);
    mesh.material.dispose();
    mesh.material = materials[slot];
  }
  const { dispose } = figure;
  figure.dispose = () => {
    dispose();
    for (const resource of resources.splice(0)) resource.dispose();
  };
  return figure;
}
