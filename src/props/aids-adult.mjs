// Light models of the aids that adults lean on, push, sit in or drive.
import { readAid } from '../shared/aids-adult.mjs';
import { modelsOf } from './aid-model.mjs';
import { walking } from './aids-walking.mjs';
import { wheeled } from './wheeled.mjs';

export { aids, readAid } from '../shared/aids-adult.mjs';
export { moveAid } from './aid-model.mjs';
export { wearAid } from './aid-wear.mjs';

export const createAid = modelsOf(readAid, { ...walking, ...wheeled });
