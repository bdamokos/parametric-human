import { navelEdges, readNavel, seatNavel } from '../navel.mjs';
import { defineFeature } from '../plugins.mjs';

/** The navel of an adult. */
export const navel = defineFeature({
  id: 'navel', fields: ['navel'],
  applies: ({ adult }) => adult, refuse: 'Only adult figures have a navel to shape',
  read: (recipe, { family }) => ({ traits: readNavel(recipe.navel, family) }),
  * edges(base) {
    return { often: navelEdges(base) };
  },
  * seat(skin, { figure, identity, years, use }, { traits }, fine) {
    if (traits && fine) seatNavel(skin, traits, {
      fat: Math.max(0, Math.min(1, .75 * (identity.weight ?? 0) + .35 * (identity.body_fat_soft ?? 0))),
      slack: years ? Math.min(1, years.sag) : 0, seed: use('skin')?.traits.seed ?? 0, colour: figure.skinHex,
    });
  },
});
