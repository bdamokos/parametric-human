import { defineFeature } from '../plugins.mjs';
import { openness, raiseArms, raiseClothes, raisedGuests } from '../shared/raised-arm.mjs';
import { skinMeshes } from '../shared/body-shape.mjs';

/** The deltoid, the armpit and the upper back round a raised arm. */
export const raisedArm = defineFeature({
  id: 'raised-arm',
  * finish(figure, { own }) {
    const { all } = skinMeshes(figure.lod.flat()), done = new Set(), skins = [], shares = [];
    for (const meshes of figure.lod) {
      const skin = meshes.find(mesh => all.includes(mesh));
      if (skin?.morphTargetDictionary.raised_l === undefined) return;
      skins.push(skin);
      // Scarves count as clothes. A garment that serves both levels goes with the detailed skin.
      const worn = meshes.filter(mesh => mesh.isSkinnedMesh && (mesh.userData.soft || mesh.material.name?.startsWith('Garment_'))), clothes = worn.filter(mesh => !done.has(mesh));
      const open = worn.length ? openness(skin) : null;
      if (clothes.length) yield* raiseClothes(skin, clothes, own, open);
      // Trousers say nothing about what lies over the shoulder.
      shares.push(worn.some(mesh => mesh.morphTargetDictionary?.raised_l !== undefined) ? open : null);
      for (const mesh of clothes) done.add(mesh);
    }
    const release = raiseArms(figure, [...new Set(figure.lod.flat())], raisedGuests(figure, skins, shares));
    return { dispose: release };
  },
});
