// Fixed orthodontic braces: a bracket on every tooth up to the second premolars,
// rings or bonded tubes on the first molars, an archwire through the slots and
// ties that hold it. They are laid on the crowns of the fitted face, and move
// with the head and the jaw.
import { MeshPhysicalMaterial, SkinnedMesh } from 'three';
import { definePlugin } from '../plugins.mjs';
import { adultsOnly } from '../shared/grown.mjs';
import { fitBraces } from './braces/fit.mjs';
import { readBraces } from './braces/options.mjs';
import { readCrowns } from './dentition/crowns.mjs';
import { fitted } from './fitted.mjs';

/** Stages of life whose detailed teeth braces fit. */
export const BRACES_STAGES = Object.freeze(['adult']);
const MM = .001;

const SURFACES = {
  // Polished steel under a film of saliva.
  metal: { metalness: 1, roughness: .27, clearcoat: .6, clearcoatRoughness: .12, envMapIntensity: 1.15 },
  plain: { metalness: 0, roughness: .34, ior: 1.5, clearcoat: 1, clearcoatRoughness: .07 },
};
SURFACES.elastics = { ...SURFACES.plain, roughness: .5, clearcoat: .7 };
// The same film for a path tracer.
const film = { surface: { coat_weight: 1, coat_ior: 1.336, coat_roughness: .06 } };

/**
 * Braces on the teeth of an adult. They show on the detailed figure (LOD0) only.
 *
 * @param {object} [options]
 * @param {'both'|'upper'|'lower'} [options.jaws] which row wears them
 * @param {'metal'|'ceramic'} [options.brackets]
 * @param {string|string[]} [options.ties] '#rrggbb' for elastic rings, a list of colours that repeats along the row, or 'steel'
 * @param {'niti'|'steel'|'tooth'} [options.wire] thin and round, rectangular, or coated in the colour of teeth
 * @param {boolean} [options.bands] steel rings on the first molars instead of bonded tubes
 * @param {'class2'|'class3'|null} [options.elastics] rubber bands from the canines of the upper or the lower row to the molars of the other
 */
export const braces = options => {
  const look = readBraces(options);
  return definePlugin({
    id: 'mouth/braces',
    install({ figure, meta, addMesh, own }) {
      adultsOnly(figure, 'Braces', BRACES_STAGES);
      const teeth = figure.lod[0].find(mesh => mesh.material.name === 'Human_teeth');
      if (!teeth) return {};
      const positions = fitted(teeth, meta.targets.identity).map(value => value / MM), joint = name => figure.skeleton.bones.indexOf(figure.bones[name]);
      const parts = fitBraces(readCrowns(teeth, positions), look, { 1: joint('head'), [-1]: joint('jaw') }, 7), meshes = [];
      for (const [name, part] of Object.entries(parts)) {
        if (!part.index.length) continue;
        const material = own(new MeshPhysicalMaterial({ name: 'Braces_' + name, vertexColors: true, ...SURFACES[name] }));
        material.userData.mouthPart = 'teeth';
        const mesh = new SkinnedMesh(own(part.geometry().scale(MM, MM, MM)), material);
        mesh.name = 'LOD0_braces_' + name;
        mesh.castShadow = mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        Object.assign(mesh.userData, { contact: false, underLips: name !== 'elastics', film });
        meshes.push(addMesh(mesh, { lod: 0 }));
      }
      return { meshes, dispose: () => meshes.forEach(mesh => mesh.removeFromParent()) };
    },
  });
};
