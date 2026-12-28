import { contract } from '../contract.mjs';
import { defineFeature } from '../plugins.mjs';
import { installSkin, personOf, skinTraits } from '../skin.mjs';
import { askPatches } from '../skin/extra.mjs';
import { tattooing } from '../skin/ink.mjs';
import { isAdultMark } from '../skin/marks.mjs';
import { living } from '../skin/tone.mjs';

/** Pores, lines, blood, marks and veins in the skin. */
export const skin = defineFeature({
  id: 'skin', fields: ['skin'],
  read: {
    marks({ skin, age }, { adult }) {
      const mark = (Array.isArray(skin?.marks) ? skin.marks : []).find(mark => isAdultMark(mark?.id));
      if (mark && (!adult || age < contract.chest.adultFrom)) throw new RangeError(mark.id + ' is for adult figures');
    },
    skin({ skin, age }, facts) {
      const { adult, meta, given } = facts;
      if (!adult && skin?.cellulite) throw new RangeError('Body fat, buttocks and cellulite are for adult figures');
      // Freckles and moles follow from the person, whoever dresses them.
      const traits = skinTraits(skin, personOf(given));
      tattooing.adults(traits.tattoos, meta.stage, age);
      facts.living = living;
      return { traits };
    },
  },
  * surface(figure, { meta, identity, years, recipe, plugins, paints }, { traits }) {
    const patches = askPatches(plugins.filter(plugin => plugin.skin), { figure, recipe, meta });
    const surface = yield* installSkin(figure, {
      traits, identity, years, patches, sore: paints.length ? (mesh, skin) => paints.flatMap(paint => paint(mesh, skin)) : undefined,
      paint: tone => plugins.flatMap(plugin => plugin.paint?.({ figure, recipe, tone }) ?? []),
    });
    if (surface) figure.skin = surface;
    return surface;
  },
  seal: figure => figure.skin?.seal?.(),
});
