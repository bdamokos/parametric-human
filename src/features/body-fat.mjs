import { BODY_FAT, applyBodyFat, checkBodyFat, followHips } from '../body-fat/index.mjs';
import { ownPoints } from '../geometry.mjs';
import { defineFeature } from '../plugins.mjs';
import { skinMeshes } from '../shared/body-shape.mjs';
import { knees } from '../shared/knees.mjs';

/** Where an adult carries fat, the form of the buttocks and skin that has lost its hold. */
export const bodyFat = defineFeature({
  id: 'body-fat', fields: ['bodyFat', 'glutes'],
  applies: ({ adult }) => adult, refuse: 'Body fat, buttocks and cellulite are for adult figures',
  read: recipe => void checkBodyFat(recipe, true),
  * shape(parts, { meta, identity, recipe, years, own }, state) {
    const next = yield* applyBodyFat(parts, meta, identity, recipe, years, own);
    state.shaped = !!next;
    return next && [BODY_FAT, next];
  },
  * surface(figure, { own }, { shaped }) {
    return shaped ? yield* followHips(figure, own) : null;
  },
  * finish(figure, { own }, state, refined) {
    const { all, finest } = skinMeshes(figure.lod.flat());
    // Close-fitting legwear already fits the covered skin to its own fold.
    if (!finest || [...figure.plugins.values()].some(layer => layer.fitsKneeSkin)) return;
    // Share the template until the first bend that needs its own points.
    return knees(figure, [...new Set(all)], mesh => {
      if (!figure.reshape.length && (mesh !== finest || !refined && !mesh.geometry.userData.reshaped)) ownPoints(mesh, own);
    });
  },
});
