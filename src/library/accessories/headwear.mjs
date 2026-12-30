import { catalog as wrapsCatalog, parts as wraps } from '../../accessories/headwraps.mjs';
import { catalog as capsCatalog, parts as caps } from '../../accessories/skullcaps.mjs';
import { library as standard } from '../default.mjs';

export { catalog as headwearCatalog, fabrics as headwearFabrics, parts as headwear } from '../../accessories/headwear.mjs';

export const headwraps = { ...wraps, ...caps }, headwrapsCatalog = [...wrapsCatalog, ...capsCatalog];

const registered = new WeakSet();

/** Add the hijab, turban, kippah and kufi to the built-in library or one of your own. */
export function registerHeadwraps(library = standard) {
  if (registered.has(library)) return library;
  for (const [id, piece] of Object.entries(headwraps)) library.accessories.register(id, piece);
  registered.add(library);
  return library;
}
