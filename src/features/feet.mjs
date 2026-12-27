import { FEET, applyFeet, checkFeet, installToenails, onToeEnds, toenailSeats } from '../feet/index.mjs';
import { nailEdges } from '../hands/nails.mjs';
import { defineFeature } from '../plugins.mjs';

/** The shape of an adult's feet, and toenails. */
export const feet = defineFeature({
  id: 'feet', fields: ['feet', 'toenails'], needs: ['skin', 'nails'],
  applies: ({ adult }) => adult, refuse: 'The shape of feet and toenails is for adult figures',
  read: recipe => void checkFeet(recipe, true),
  * shape(parts, { meta, identity, recipe, own }) {
    const next = yield* applyFeet(parts, meta, identity, recipe.feet, own);
    return next && [FEET, next];
  },
  * surface(figure, { recipe, library }, state) {
    // Nobody sees toenails in a shoe.
    if (!recipe.toenails || [recipe.wardrobe ?? []].flat().some(part => library.wardrobe.get(part.id ?? part).slots.includes('feet'))) return;
    const toenails = yield* installToenails(figure, recipe);
    state.seats = toenails.seats;
    return toenails.mesh && toenails;
  },
  * edges(base, facts, { seats }) {
    return seats && { always: true, ends: [yield* nailEdges(base, toenailSeats(base))], near: onToeEnds(base) };
  },
});
