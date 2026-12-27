// Adults with every feature and the built-in library.
import { createAssembler } from './core/index.mjs';
import { assembling as put } from './core/assemble.mjs';
import { families } from './families.mjs';
import { adultFeatures } from './features/adult.mjs';
import { library } from './library/adult.mjs';

const people = /* @__PURE__ */ createAssembler({ features: adultFeatures, library });
export const assembleHuman = (base, recipe, options) => people.assemble(base, recipe, options);
export const prepareHuman = (base, recipe, options) => people.prepare(base, recipe, options);

// The same assembly step by step for any kind of base.
export const assembling = (kind, source, recipe, options) => put(kind, source, recipe, { features: adultFeatures, library, registry: families, ...options });
