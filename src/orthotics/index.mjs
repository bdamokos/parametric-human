// Face masks, braces, splints, an insulin pump and an ostomy pouch. Nothing here loads with the
// main package: import this module and register the parts in a library.
import { library as standard } from '../library/default.mjs';
import { fitOrthotics } from './part.mjs';
import { legParts } from './leg.mjs';
import { maskParts } from './mask.mjs';
import { pouchParts } from './pouch.mjs';
import { pumpParts } from './pump.mjs';
import { wristParts } from './wrist.mjs';

/** The parts by registry, for a library of your own: createLibrary(orthotics). */
export const orthotics = { accessories: { ...maskParts, ...legParts, ...wristParts, ...pumpParts, ...pouchParts } };

export { fitOrthotics };

const registered = new WeakSet();

/** Add every part to a library, the built-in one unless another is given. */
export function registerOrthotics(library = standard) {
  if (registered.has(library)) return library;
  for (const [id, part] of Object.entries(orthotics.accessories)) library.accessories.register(id, part);
  registered.add(library);
  return library;
}
