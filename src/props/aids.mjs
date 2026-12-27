// MIT code · CC0 1.0 procedural geometry. Light models of the aids, for first
// use and for crowds.
import { readAid } from '../shared/aids.mjs';
import { modelsOf } from './aid-model.mjs';
import { walking } from './aids-walking.mjs';
import { prams } from './pram-models.mjs';
import { wheeled } from './wheeled.mjs';

export { aids, readAid } from '../shared/aids.mjs';
export { moveAid } from './aid-model.mjs';
export { wearAid } from './aid-wear.mjs';
export { strapIn } from './pram-models.mjs';

export const createAid = modelsOf(readAid, { ...walking, ...wheeled, ...prams });
