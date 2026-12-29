import { readAsymmetry } from '../asymmetry.mjs';
import { CHEST, applyChest, chestPlan, createChest } from '../chest.mjs';
import { createPrint, readPrint } from '../chest-print.mjs';
import { adultFields, readSurgery, readUnderlayer } from '../chest-support.mjs';
import { defineFeature } from '../plugins.mjs';

/** The chest of an adult and what supports it. */
export const chest = defineFeature({
  id: 'chest', fields: ['chest', 'asymmetry.chest', 'underlayer'],
  applies: ({ adult }) => adult, refuse: 'The shape of the chest is for adult figures',
  read(recipe) {
    adultFields(recipe);
    return { support: readUnderlayer(recipe.underlayer) };
  },
  * shape(parts, { meta, identity, recipe, years, own }, state) {
    const traits = { droop: years?.chest, uneven: recipe.asymmetry ? readAsymmetry(recipe.asymmetry)?.chest : undefined, support: state.support };
    state.plan = chestPlan(parts.bones, meta, identity, { value: recipe.chest, ...traits });
    // Pregnancy fills the breasts that are there.
    state.formed = yield* applyChest(parts, meta, identity, recipe.chest, traits, own);
    return state.formed && [CHEST, state.formed.meta];
  },
  rig(figure, { recipe, scene, own, follow }, { plan, formed, support }) {
    figure.chest = createChest(figure, scene, { ...plan, volume: formed?.volume, moved: follow }, own);
    const print = readPrint(recipe.chest), { l, r } = readSurgery(recipe.chest);
    if (print) figure.chest.print = createPrint(figure, { print, share: support?.shows, flat: { l: l.flat, r: r.flat } });
  },
  * surface(figure) {
    return figure.chest.print;
  },
});
