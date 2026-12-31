import data from './contract-data.mjs';

const freeze = value => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(freeze);
  }
  return value;
};
export const contract = freeze(data);

/** Refuse a base of another format than this release reads. `meta` is what the file says about itself. */
export function checkFormat({ schema, packed }) {
  const { schema: ours } = contract;
  if (schema === ours) return;
  throw new RangeError(`This base has format ${schema} and parametric-human ${contract.version} reads format ${ours}. `
    + (schema > ours ? 'Update parametric-human.' : (packed ? 'Build the base again and pack it again.' : 'Build the base again.') + ' Recipes and poses stay as they are. See docs/moving-to-0.4.md'));
}
