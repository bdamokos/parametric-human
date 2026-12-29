import { applyPostpartum, readPostpartum } from '../physiology/postpartum.mjs';
import { defineFeature } from '../plugins.mjs';
import { PREGNANT, applyPregnancy, readPregnancy, setPregnancy } from '../pregnancy.mjs';

/** The body of an adult at any week of a pregnancy, and in the year after a birth. */
export const pregnancy = defineFeature({
  id: 'pregnancy', fields: ['pregnancy', 'postpartum'], needs: ['chest', 'proportions'],
  refuse: 'Only an adult can be pregnant or postpartum',
  read(recipe, { meta }) {
    const weeks = readPregnancy(recipe.pregnancy, { family: meta.family, kind: meta.kind, stage: meta.stage, age: recipe.age });
    const recovery = recipe.postpartum === undefined ? null : readPostpartum(recipe.postpartum, meta, recipe.age);
    if (weeks && recovery) throw new RangeError('Expected either pregnancy or postpartum');
    return { weeks, recovery };
  },
  shape: {
    // It moves the points themselves, so there is no target to name.
    * postpartum(parts, { meta, identity, own, use }, { recovery }) {
      if (!recovery?.abdomen) return;
      const formed = use('chest')?.formed, volume = yield* applyPostpartum(parts, meta, identity, recovery, formed?.volume, own);
      if (formed) formed.volume = volume;
    },
    * pregnancy(parts, { meta, identity, own, use }, { weeks }) {
      const next = yield* applyPregnancy(parts, meta, identity, weeks, own, use('chest')?.formed);
      return next && [PREGNANT, next];
    },
  },
  slots: ({ weeks, recovery }) => ({ pregnancy: weeks, postpartum: recovery }),
  // For whoever has only the skeleton.
  rig: ({ skeleton }, facts, { weeks }) => setPregnancy(skeleton, weeks),
});
