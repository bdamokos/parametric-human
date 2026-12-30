import { paintBrows, readBrows } from '../brows.mjs';
import { installOptics } from '../optics.mjs';
import { defineFeature } from '../plugins.mjs';

/** Eyes with a wet cornea and a deep iris, lids that lie on them, and brows and lashes hair by hair. */
export const optics = defineFeature({
  id: 'optics', fields: ['irisHex', 'pupilSize', 'brows'], needs: ['skin'], applies: () => true,
  read: ({ brows }) => ({ brows: readBrows(brows) }),
  dress(object, material, { brows }) {
    if (object.name === 'LOD0_brows') paintBrows(material, brows);
  },
  * surface(figure, { recipe }) {
    const optics = yield* installOptics(figure, recipe);
    // Clothes and finer skin copy the body from here on, and must not take lids along that have moved.
    optics.restore();
    return optics;
  },
});
