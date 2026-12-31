import { contract } from '../contract.mjs';
import { defineFeature } from '../plugins.mjs';
import { raiseArms, raiseClothes } from '../shared/raised-arm.mjs';
import { skinMeshes } from '../shared/body-shape.mjs';

/** The deltoid, the armpit and the upper back round a raised arm. */
export const raisedArm = defineFeature({
  id: 'raised-arm',
  * finish(figure, { own }) {
    const { all } = skinMeshes(figure.lod.flat()), { garment } = contract.asset.materials;
    for (const meshes of figure.lod) {
      const skin = meshes.find(mesh => all.includes(mesh));
      if (skin?.morphTargetDictionary.raised_l === undefined) return;
      yield* raiseClothes(skin, meshes.filter(mesh => mesh.isSkinnedMesh && mesh.material.name?.startsWith(garment ?? 'Garment_')), own);
    }
    const release = raiseArms(figure, [...new Set(figure.lod.flat())]);
    return { dispose: release };
  },
});
