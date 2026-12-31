import { BODY_FAT, applyBodyFat, checkBodyFat, followHips } from '../body-fat/index.mjs';
import { shapeThighs, softness, stepRoom } from '../body-fat/thighs.mjs';
import { ownPoints } from '../geometry.mjs';
import { defineFeature } from '../plugins.mjs';
import { skinMeshes } from '../shared/body-shape.mjs';
import { jointEdges } from '../shared/joint-edges.mjs';
import { knees } from '../shared/knees.mjs';
import { setStepRoom } from '../shared/step-room.mjs';

/** Where an adult carries fat, the form of the buttocks and skin that has lost its hold. */
export const bodyFat = defineFeature({
  id: 'body-fat', fields: ['bodyFat', 'glutes'],
  refuse: 'Body fat, buttocks and cellulite are for adult figures',
  read: recipe => void checkBodyFat(recipe, true),
  shape: {
    * 'body-fat'(parts, { meta, identity, recipe, years, own }, state) {
      const next = yield* applyBodyFat(parts, meta, identity, recipe, years, own);
      state.shaped = !!next;
      return next && [BODY_FAT, next];
    },
    // Last, because every other shape moves the thighs too.
    * thighs(parts, { meta, identity, recipe, own }) {
      yield* shapeThighs(parts, meta, identity, recipe, own);
    },
  },
  // Thighs that touch need feet further apart to pass each other.
  rig: ({ skeleton }, { meta, identity, recipe }) => { if (meta.mouth) setStepRoom(skeleton, stepRoom(softness(identity, recipe.bodyFat?.distribution))); },
  * surface(figure, { own }, { shaped }) {
    return shaped ? yield* followHips(figure, own) : null;
  },
  * edges(base) {
    return { edges: [jointEdges(base)] };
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
