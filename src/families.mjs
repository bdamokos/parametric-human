import { contract } from './contract.mjs';

function definition(id, value) {
  const { stage, variants, defaultVariant, identity } = value ?? {};
  if (!/^[a-z][a-z0-9_]*$/.test(id)) throw new TypeError('Invalid family id ' + id);
  if (stage !== 'adult') throw new RangeError('Family ' + id + ' needs stage adult');
  if (!variants?.[defaultVariant]) throw new RangeError('Family ' + id + ' needs its default variant');
  if (!Array.isArray(identity)) throw new TypeError('Family ' + id + ' needs a list of identity targets');
  for (const [name, variant] of Object.entries(variants)) {
    if (!(variant.nativeHeight > 0)) throw new RangeError('Variant ' + id + '/' + name + ' needs a nativeHeight');
  }
  return Object.freeze({ id, ...structuredClone(value) });
}

// An open registry. Later body families only add entries here and an asset.
export function createFamilyRegistry(definitions = {}) {
  const entries = new Map();
  const registry = {
    register(id, value) {
      if (entries.has(id)) throw new RangeError('Family ' + id + ' already exists');
      entries.set(id, definition(id, value));
      return registry;
    },
    has: id => entries.has(id),
    ids: () => [...entries.keys()],
    get(id) {
      if (!entries.has(id)) throw new RangeError('Unknown family ' + id);
      return entries.get(id);
    },
    variant(id, name) {
      const family = registry.get(id), key = name ?? family.defaultVariant;
      if (!Object.hasOwn(family.variants, key)) throw new RangeError('Unknown variant ' + id + '/' + key);
      return { id: key, ...family.variants[key] };
    },
  };
  for (const [id, value] of Object.entries(definitions)) registry.register(id, value);
  return Object.freeze(registry);
}

export const families = createFamilyRegistry(contract.families);
