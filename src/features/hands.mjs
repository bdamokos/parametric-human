import { raiseKnuckles } from '../hands/knuckles.mjs';
import { installHandRelief, refineHandRelief } from '../hands/relief.mjs';
import { knuckleEdges, roundHands } from '../hands/round.mjs';
import { tieThumbs } from '../hands/thumb-root.mjs';
import { defineFeature } from '../plugins.mjs';

/** Creases and prints of the hands, knuckles that stand out, and fingers that press flat. */
export const hands = defineFeature({
  id: 'hands', needs: ['nails'], applies: () => true,
  dress(object) {
    if (object.material.name === 'Human_skin') tieThumbs(object);
  },
  under: figure => installHandRelief(figure),
  * edges(base) {
    return { edges: [knuckleEdges(base)] };
  },
  seat: {
    * relief(skin, facts, state, fine) {
      if (fine) refineHandRelief(skin.geometry);
    },
    * knuckles(skin, { use }) {
      if (use('nails').seats) yield* raiseKnuckles(skin, 1 - .9 * (use('swelling')?.amounts?.hands ?? 0));
    },
  },
  * finish(figure, { use, done }, state, fine) {
    if (!fine && !use('nails').seats) return;
    return { making: yield* roundHands(figure, figure.lod[0].find(mesh => mesh.material.name === 'Human_skin'), done) };
  },
});
