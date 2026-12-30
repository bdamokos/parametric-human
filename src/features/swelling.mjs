import { SWELLING, applySwelling, readSwelling } from '../physiology/swelling.mjs';
import { defineFeature } from '../plugins.mjs';

/** Swollen feet, lower legs and hands, on children and teenagers too. */
export const swelling = defineFeature({
  id: 'swelling', fields: ['swelling'], applies: () => true,
  read: recipe => ({ amounts: recipe.swelling === undefined ? null : readSwelling(recipe.swelling) }),
  * shape(parts, { meta, identity, own }, { amounts }) {
    const next = yield* applySwelling(parts, meta, identity, amounts, own);
    return next && [SWELLING, next];
  },
  slots: ({ amounts }) => ({ swelling: amounts }),
});
