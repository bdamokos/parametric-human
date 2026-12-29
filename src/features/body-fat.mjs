import { BODY_FAT, applyBodyFat, checkBodyFat, followHips } from '../body-fat/index.mjs';
import { shapeThighs, softness, stepRoom } from '../body-fat/thighs.mjs';
import { defineFeature } from '../plugins.mjs';
import { setStepRoom } from '../shared/step-room.mjs';

/** Where an adult carries fat, the form of the buttocks and skin that has lost its hold. */
export const bodyFat = defineFeature({
  id: 'body-fat', fields: ['bodyFat', 'glutes'],
  applies: ({ adult }) => adult, refuse: 'Body fat, buttocks and cellulite are for adult figures',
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
});
