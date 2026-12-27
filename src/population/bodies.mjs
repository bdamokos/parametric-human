// Sampled people as figures: measure one, fit one, dress one.
import { assembleHuman } from '../assemble.mjs';
import { library } from '../library.mjs';
import * as looks from './appearance.mjs';
import { createFitter } from './fit.mjs';

export { measureHuman } from './measure.mjs';
export { sitOnChair } from './chair.mjs';
export { TOLERANCE } from './fit.mjs';
export { piercingRates, piercingsOf } from './piercings.mjs';
export { vaccineCountries, vaccineScarRates } from './vaccines.mjs';
export const { fitPerson, prepareFit } = createFitter({ assemble: assembleHuman });
export const appearanceOf = (person, options) => looks.appearanceOf(person, { library, ...options });
