import { contract } from '../contract.mjs';

// Whose a figure is, on its root, its skeleton and its meshes and under a name that every
// copy of this library knows. `meta` can be written over in a copy, and this cannot.
const STAGE = Symbol.for('parametric-human.stage'), { userDataKey } = contract.asset;

/** Mark a part of a figure with its stage, once. Copies that three.js makes of an object carry it along. */
export function markStage(part, stage) {
  if (part[STAGE]) return;
  Object.defineProperty(part, STAGE, { value: stage });
  if (part.isObject3D) Object.defineProperty(part, 'clone', { configurable: true, writable: true, value: cloneMarked });
}

function cloneMarked(...given) {
  const copy = Object.getPrototypeOf(this).clone.apply(this, given);
  markStage(copy, this[STAGE]);
  return copy;
}

// How far a belly stands out in a pregnancy, 0 to 1, by the skeleton. It is noted here for
// the clothes, which every page loads, so that a page without pregnancies has none of its tables.
export const bellies = new WeakMap();

// The scene of a base that nobody has assembled yet has only its metadata.
const markOf = part => part?.[STAGE] ?? part?.userData?.[userDataKey]?.stage;

// The first stage on it that is not an adult's, or what `meta` says if there is none. A figure without any mark is nobody's.
function stageOf({ meta, root, skeleton, lod = [] }) {
  const marks = [root, skeleton, ...lod.flat()].map(markOf).filter(Boolean);
  return marks.find(stage => stage !== 'adult') ?? (marks.length || !root && !skeleton ? meta?.stage : undefined);
}

/** Whether a figure is an adult by its marks, its metadata and the age in its recipe. */
export const isAdult = figure => Boolean(figure) && stageOf(figure) === 'adult' && !(figure.recipe?.age < 18);

/**
 * Refuse a part that is made for adults on a figure of another stage. `stages` names
 * more that may have it, and `minAge` the least age, where a recipe gives one.
 */
export function adultsOnly(figure, what, stages = [], minAge = 0) {
  const stage = stageOf(figure), { recipe } = figure;
  if (stage !== 'adult' && !stages.includes(stage)) throw new RangeError(what + ' is for adult figures only, and this one is ' + (stage ? 'a ' + stage : 'no assembled figure'));
  if (recipe?.age < minAge) throw new RangeError(what + ' is for adults only: age ' + recipe.age + ' is below ' + minAge);
}

/** Refuse a mesh unless it is of an adult figure. */
export function adultMesh(mesh, what) {
  const stage = mesh?.[STAGE];
  if (!stage) throw new RangeError(what + ' is for adult figures only, and this mesh is of no assembled figure');
  adultsOnly({ meta: { stage } }, what);
}

/** Refuse an object that hangs on a figure of another stage, or on a copy or the base of one. */
export function adultParents(object, what) {
  for (let o = object; o; o = o.parent) {
    const stage = markOf(o);
    if (stage) adultsOnly({ meta: { stage } }, what);
  }
}
