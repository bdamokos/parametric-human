import { AGED, STANCE, ageAmounts, applyAge, applyAgedHands, applyStance, readAgeing } from '../ageing.mjs';
import { readFace } from '../face-shape.mjs';
import { defineFeature } from '../plugins.mjs';

/** The face, hair, skin and stance of the age in the recipe. */
export const ageing = defineFeature({
  id: 'ageing', fields: ['ageing'], needs: ['face', 'proportions'],
  applies: ({ adult }) => adult, refuse: 'Ageing is for adult figures',
  read({ age, ageing }, facts) {
    if (ageing !== undefined) readAgeing(ageing, age);
    if (age !== undefined) facts.years = ageAmounts({ age, sex: facts.family, ageing });
  },
  shape: {
    * age(parts, { meta, identity, recipe, years, own }) {
      // Eyes that are narrow already have less to lose before the lid covers the pupil.
      const lids = years && { ...years, upperLid: years.upperLid * (1 + .7 * Math.min(0, recipe.face && readFace(recipe.face)?.eye_opening || 0)) };
      const next = yield* applyAge(parts, meta, identity, lids, own);
      if (!next) return;
      yield* applyAgedHands(parts, next, { ...identity, [AGED]: 1 }, years, own);
      return [AGED, next];
    },
    * stance(parts, { meta, identity, years, own }) {
      const next = yield* applyStance(parts, meta, identity, years, own);
      return next && [STANCE, next];
    },
  },
});
