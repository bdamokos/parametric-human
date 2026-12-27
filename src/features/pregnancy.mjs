import { defineFeature } from '../plugins.mjs';
import { PREGNANT, applyPregnancy, readPregnancy, setPregnancy } from '../pregnancy.mjs';

/** The body of an adult at any week of a pregnancy. */
export const pregnancy = defineFeature({
  id: 'pregnancy', fields: ['pregnancy'], needs: ['chest', 'proportions'],
  read: (recipe, { meta }) => ({ weeks: readPregnancy(recipe.pregnancy, { family: meta.family, kind: meta.kind, stage: meta.stage, age: recipe.age }) }),
  * shape(parts, { meta, identity, own, use }, { weeks }) {
    const next = yield* applyPregnancy(parts, meta, identity, weeks, own, use('chest')?.formed);
    return next && [PREGNANT, next];
  },
  slots: ({ weeks }) => ({ pregnancy: weeks }),
  // For whoever has only the skeleton.
  rig: ({ skeleton }, facts, { weeks }) => setPregnancy(skeleton, weeks),
});
