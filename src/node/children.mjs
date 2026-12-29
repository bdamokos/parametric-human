// Loading the bases of children and teenagers in Node.
import { loadDressed } from './glb.mjs';

export const loadChild = (path, options) => loadDressed(path, 'child', options);
