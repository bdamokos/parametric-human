/**
 * Refuse a part that is made for adults on a figure of another stage. `stages` names
 * more that may have it, and `minAge` the least age, where a recipe gives one.
 */
export function adultsOnly({ meta, recipe }, what, stages = [], minAge = 0) {
  if (meta.stage !== 'adult' && !stages.includes(meta.stage)) throw new RangeError(what + ' is for adult figures only, and this one is a ' + meta.stage);
  if (recipe?.age < minAge) throw new RangeError(what + ' is for adults only: age ' + recipe.age + ' is below ' + minAge);
}
