// The built-in clothes, hairstyles, beards and accessories.
import { accessories } from '../accessories.mjs';
import { facialHair } from '../facial-hair.mjs';
import { hair } from '../hair.mjs';
import { library as withWardrobe } from './default-wardrobe.mjs';

function withAppearance(library) {
  for (const [kind, parts] of Object.entries({ hair, facialHair, accessories })) {
    for (const [id, part] of Object.entries(parts)) library[kind].register(id, part);
  }
  return library;
}

/** The library of `assembleHuman`. Register more parts here, or give an assembler one of its own made with `createLibrary`. */
export const library = withAppearance(withWardrobe);
