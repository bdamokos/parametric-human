import { catalog, parts } from '../../accessories/headwear.mjs';
import { catalog as wrapsCatalog, parts as wraps } from '../../accessories/headwraps.mjs';

export { fabrics as headwearFabrics } from '../../accessories/headwear.mjs';
export const headwear = { ...parts, ...wraps };
export const headwearCatalog = [...catalog, ...wrapsCatalog];
