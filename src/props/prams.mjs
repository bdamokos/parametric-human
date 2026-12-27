// Light models of a pram and a pushchair.
import { readAid } from '../shared/prams.mjs';
import { modelsOf } from './aid-model.mjs';
import { prams } from './pram-models.mjs';

export { aids, readAid } from '../shared/prams.mjs';
export { moveAid } from './aid-model.mjs';
export { wearAid } from './aid-wear.mjs';
export { strapIn } from './pram-models.mjs';

export const createAid = modelsOf(readAid, prams);
