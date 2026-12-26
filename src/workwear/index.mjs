// Workwear, uniforms and protective equipment. Nothing here loads with the
// main package: import this module and register the parts in a library.
import { library as standard } from '../library.mjs';
import { includePatterns } from '../wardrobe/patterns.mjs';
import { boots } from './boots.mjs';
import { headgear } from './headgear.mjs';
import { eyewear } from './eyewear.mjs';
import { fitWorkwear, layers } from './layers.mjs';
import { scrubs } from './scrubs.mjs';

// The parts by registry, for a library of your own: createLibrary(workwear).
export const workwear = {
  wardrobe: { ...includePatterns({ ...scrubs, ...boots }), ...layers.wardrobe },
  accessories: { ...layers.accessories, ...headgear, ...eyewear },
};

export { fitWorkwear };

const registered = new WeakSet();

// Add every part to a library, the built-in one unless another is given.
export function registerWorkwear(library = standard) {
  if (registered.has(library)) return library;
  for (const [registry, parts] of Object.entries(workwear)) {
    for (const [id, part] of Object.entries(parts)) library[registry].register(id, part);
  }
  registered.add(library);
  return library;
}
