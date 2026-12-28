/**
 * Refuse a part that is made for adults on a figure of another stage. `stages` names
 * more that may have it, and `minAge` the least age, where a recipe gives one.
 */
export function adultsOnly({ meta, recipe }, what, stages = [], minAge = 0) {
  if (meta.stage !== 'adult' && !stages.includes(meta.stage)) throw new RangeError(what + ' is for adult figures only, and this one is a ' + meta.stage);
  if (recipe?.age < minAge) throw new RangeError(what + ' is for adults only: age ' + recipe.age + ' is below ' + minAge);
}

// The stage of the figure that a root or a mesh belongs to, on the object itself and
// under a name that every copy of this library knows. A clone does not take it along.
const STAGE = Symbol.for('parametric-human.stage');
export function claimParts(root, lod, stage) {
  for (const part of [root, ...lod.flat()]) if (!part[STAGE]) Object.defineProperty(part, STAGE, { value: stage });
}

/** Refuse a mesh unless it is of an adult figure. Nobody can tell whose a copied or loaded one is. */
export function adultMesh(mesh, what) {
  const stage = mesh?.[STAGE];
  if (!stage) throw new RangeError(what + ' is for adult figures only, and this mesh is of no assembled figure');
  adultsOnly({ meta: { stage } }, what);
}

/** Refuse an object that hangs on a figure of another stage. */
export function adultParents(object, what) {
  for (let o = object; o; o = o.parent) if (o[STAGE]) adultMesh(o, what);
}

// What a reflex does to a pose carries its name along, in every part of it.
export const REFLEX = Symbol.for('parametric-human.reflex');
/** Refuse a pose with a reflex on a figure that is not an adult. */
export function refuseReflex({ reflex, morphs, joints }, meta) {
  const kind = reflex ?? morphs?.[REFLEX] ?? joints?.[REFLEX];
  if (kind !== undefined) adultsOnly({ meta }, 'The reflex ' + kind);
}
