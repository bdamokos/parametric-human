import { FEET, applyFeet, checkFeet, installToenails, onToeEnds, roundFeet, smoothFeet, toenailSeats } from '../feet/index.mjs';
import { nailEdges } from '../hands/nails.mjs';
import { reaches } from '../ladder.mjs';
import { defineFeature } from '../plugins.mjs';

const shod = ({ recipe, library }) => [recipe.wardrobe ?? []].flat()
  .some(part => library.wardrobe.get(part.id ?? part).slots.includes('feet'));

/** The shape of an adult's feet, and toenails. */
export const feet = defineFeature({
  id: 'feet', fields: ['feet', 'toenails'], needs: ['skin', 'nails'],
  applies: ({ adult }) => adult, refuse: 'The shape of feet and toenails is for adult figures',
  read: recipe => void checkFeet(recipe, true),
  * shape(parts, { meta, identity, recipe, own }) {
    const next = yield* applyFeet(parts, meta, identity, recipe.feet, own);
    return next && [FEET, next];
  },
  * surface(figure, facts, state) {
    // Nobody sees toenails in a shoe.
    if (!facts.recipe.toenails || shod(facts)) return;
    const toenails = yield* installToenails(figure, facts.recipe);
    state.seats = toenails.seats;
    return toenails.mesh && toenails;
  },
  * edges(base, facts, state) {
    const { seats } = state;
    if (reaches(facts.detail, 'body', 'round') && !shod(facts)) state.round = roundFeet(base);
    return {
      feet: state.round,
      ...seats && { always: true, ends: [yield* nailEdges(base, toenailSeats(base))], near: onToeEnds(base) },
    };
  },
  * seat(skin, facts, { round }, fine) {
    if (fine && round) yield* smoothFeet(skin, FEET);
  },
});
