// Assemblers with the features and parts that a page asks for, and nothing else.
// See docs/modules.md.
import { families } from '../families.mjs';
import { createLibrary } from '../library/create.mjs';
import { checkFeatures } from '../plugins.mjs';
import { finish } from '../shared/pose-grid.mjs';
import { expectNames } from '../shared/pose-names.mjs';
import { inTurn } from '../shared/spare-time.mjs';
import { assembling } from './assemble.mjs';

export { contract } from '../contract.mjs';
export { createFamilyRegistry, families } from '../families.mjs';
export { bindGuest as bindGarment, cutAtRest as cutGarment, fittedAtRest as fittedPositions, hideCovered, skinAtRest as transferSkin } from '../garment.mjs';
export { createGazeDriver } from '../gaze.mjs';
export { definePart, plan as planLevel } from '../ladder.mjs';
export { defineFeature, definePlugin } from '../plugins.mjs';
export { createPoseBridge } from '../pose-bridge.mjs';
export { rebind } from '../rebind.mjs';
export { createHelperDriver } from '../shared/helpers.mjs';
export { groundPose, restingHeight, supportHeights } from '../support-fit.mjs';
export { createLibrary };

/**
 * An assembler of adults. `features` shape and draw parts of the body, `library`
 * has the clothes, hair and accessories that a recipe can name, and `plugins` go on
 * every figure before those of a call. Missing `needs` of a feature throw at once.
 */
export function createAssembler({ features = [], library = createLibrary(), registry = families, plugins = [], ...rest } = {}) {
  expectNames(rest, [], 'the options of an assembler');
  const own = { features: Object.freeze([...features]), library, registry, plugins: Object.freeze([...plugins]) };
  checkFeatures(own.features);
  const start = (base, recipe, { plugins: more = [], library: other = library, registry: people = registry, ...fit } = {}) =>
    assembling('body', base, recipe, { ...fit, features: own.features, library: other, registry: people, plugins: [...own.plugins, ...more] });
  return Object.freeze({
    assemble: (base, recipe, options) => finish(start(base, recipe, options)),
    // The same figure, assembled between frames for up to `budget` milliseconds at a
    // time, so that a page goes on drawing. Figures asked for together come one after
    // the other. Rejects with the reason of `signal` when that is aborted.
    prepare: (base, recipe, { signal, budget, wait, ...options } = {}) => inTurn(start(base, recipe, options), { signal, budget, wait }),
    features: new Set(own.features.map(({ id }) => id)), library, registry,
    /** An assembler with more. A feature takes the place of one with the same id. */
    with({ features: added = [], plugins: more = [], ...others } = {}) {
      const ids = new Set(added.map(({ id }) => id));
      return createAssembler({ ...own, ...others, features: [...own.features.filter(({ id }) => !ids.has(id)), ...added], plugins: [...own.plugins, ...more] });
    },
  });
}
