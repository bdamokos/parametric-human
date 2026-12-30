import { soreNails } from '../hands/nail-sore.mjs';
import { installNails } from '../hands/nail-art.mjs';
import { nailEdges, seatNails } from '../hands/nails.mjs';
import { defineFeature } from '../plugins.mjs';
import { personOf, skinTraits } from '../skin.mjs';

/** Fingernails of any length, shape and polish, set into the skin. */
export const nails = defineFeature({
  id: 'nails', fields: ['nails'], needs: ['skin'], applies: () => true,
  // Bitten and torn nails leave the skin beside them sore.
  read: ({ nails }, { given, paints }) => {
    const sore = soreNails(nails, skinTraits({}, personOf(given)).seed);
    if (sore) paints.push(sore);
  },
  * surface(figure, { recipe }, state) {
    const nails = yield* installNails(figure, recipe.nails);
    state.seats = nails.seats;
    return nails;
  },
  * edges(base, facts, { seats }) {
    return { always: !!seats, edges: seats ? [yield* nailEdges(base)] : [] };
  },
  // The nails of the toes go in with these.
  * seat(skin, { use }, { seats }) {
    const toes = use('feet')?.seats;
    yield* seatNails(skin, toes ? [...seats ?? [], ...toes] : seats);
  },
});
