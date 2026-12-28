// The built-in clothes, hairstyles, beards and accessories.
import { accessories } from '../accessories.mjs';
import { basics } from '../basics.mjs';
import { facialHair } from '../facial-hair.mjs';
import { hair } from '../hair.mjs';
import { addParts } from './create.mjs';
import { library } from './default.mjs';

/** The library of `assembleHuman`. Register more parts here, or give an assembler one of its own made with `createLibrary`. */
export { library };

addParts(library, { ...basics, accessories, hair, facialHair });
