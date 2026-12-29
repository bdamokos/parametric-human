// Loading the base of a baby in Node.
import { loadDressed } from './glb.mjs';

export const loadBaby = (path, options) => loadDressed(path, 'baby', options);
