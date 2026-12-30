import { readAsymmetry } from '../asymmetry.mjs';
import { contract } from '../contract.mjs';
import { defineFeature } from '../plugins.mjs';
import { PROPORTIONS, applyProportions } from '../proportions.mjs';

const { referenceHipHeight, referenceHeight } = contract.pose;

/** Longer or shorter limbs, one shoulder above the other and a head that rests at an angle. */
export const proportions = defineFeature({
  id: 'proportions', fields: ['proportions', 'asymmetry.shoulders', 'asymmetry.head'], applies: () => true,
  * shape(parts, { meta, identity, recipe, own }, state) {
    const uneven = recipe.asymmetry ? readAsymmetry(recipe.asymmetry) : null;
    state.head = uneven?.head;
    const next = yield* applyProportions(parts, meta, identity, recipe.proportions, uneven, own);
    state.shaped = !!next;
    return next && [PROPORTIONS, next];
  },
  // Longer legs lift the hips of an ungrounded figure instead of sinking its feet.
  stand: ({ meta, stature }, { shaped, head }) => ({
    hipHeight: shaped && referenceHipHeight * (stature - meta.statureOffsets[PROPORTIONS]) / referenceHeight + meta.jointOffsets[PROPORTIONS].thigh_l[1],
    headTilt: head,
  }),
});
