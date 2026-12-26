// Dressed child figures for street scenes and for studies of reach and
// sightlines. They have their own bases: each one is a head, two hands and a
// set of complete outfits. An outfit is always worn.
import { Color, MathUtils } from 'three';
import { assembling } from '../assemble.mjs';
import { contract } from '../contract.mjs';
import { library as people } from '../library.mjs';
import { finite } from '../math.mjs';
import { finish } from '../shared/pose-grid.mjs';
import { expectNames } from '../shared/pose-names.mjs';
import { inTurn } from '../shared/spare-time.mjs';
import { teenGait } from '../solvers/walker.mjs';
import { textileInSteps } from '../wardrobe/textiles.mjs';
import { CALM, applyCalm } from './face.mjs';
import { childStature } from './sample.mjs';
import survey from './survey-data.mjs';
import { loses, loseTooth, toothPlaces } from './teeth.mjs';
import { youngBrows, youngFace } from './traits.mjs';

export { measureChild, pressButton } from './reach.mjs';
export { childAges, childBase, childRecipe, childRegion, childStature, drawChild, statureRegions, teenBases } from './sample.mjs';
export { survey };

const key = contract.asset.userDataKey;

// Default colours and cloth of each part of an outfit.
export const childOutfits = Object.freeze({
  sweatshirt: { label: 'Sweatshirt, joggers and trainers',
    cloth: { top: ['fleece', '#4f7f8f'], trim: ['rib', '#46717f'], bottom: ['fleece', '#3a4152'], feet: ['canvas', '#e9e6de'], sole: ['calfskin', '#f3f1ec'] } },
  hoodie: { label: 'Hoodie, jeans and trainers',
    cloth: { top: ['fleece', '#8c9299'], trim: ['rib', '#7d838a'], bottom: ['denim', '#3f5a7a'], feet: ['suede', '#2f3b52'], sole: ['calfskin', '#efece4'] } },
  dress: { label: 'Long-sleeved dress, leggings and trainers',
    cloth: { top: ['knit', '#a8485a'], trim: ['rib', '#a8485a'], bottom: ['knit', '#2c3040'], feet: ['canvas', '#d9d3c6'], sole: ['calfskin', '#f3f1ec'] } },
  jacket: { label: 'Padded jacket, trousers and boots',
    cloth: { top: ['nylon', '#c2512f'], trim: ['nylon', '#2d3138'], bottom: ['twill', '#56503f'], feet: ['suede', '#6d4c33'], sole: ['calfskin', '#2b2723'] } },
});

// Hairstyles of the shared library that suit a child's head.
export const childHair = Object.freeze(['textured_crop', 'side_part', 'short', 'pixie', 'bob', 'french_bob', 'lob',
  'ponytail', 'low_ponytail', 'twin_braids', 'side_braid', 'half_up', 'long_straight', 'short_curls', 'curly_bob', 'afro', 'twist_out']);

// A child's skin has finer pores and less shine than an adult's, and round cheeks fold without a sharp line.
// From 13 it turns into the skin of a young adult.
function youngSkin(age) {
  const { smoothstep } = MathUtils, grown = smoothstep(age, 13, 18);
  return { oil: .15 + .18 * grown, pores: .4 + .32 * grown, creases: .05 + .1 * smoothstep(age, 3, 14) + .05 * smoothstep(age, 14, 18), moles: .1 + .15 * grown };
}
// The wide eyes of a child narrow to those of an adult.
const youngEyes = age => age > 13 ? { eye_opening: youngFace.eye_opening * (1 - MathUtils.smoothstep(age, 13, 17)) } : {};

const own = (table, name) => Object.hasOwn(table, name);
const adult = ['wardrobe', 'morphs', 'build', 'age', 'accessories', 'heightScale', 'chest'];
const fields = ['outfit', 'colors', 'lostTooth', 'headwear', ...contract.recipe.filter(name => !adult.includes(name))], options = ['fitSupports', 'floorY', 'seatBox'];

// Options of planFootsteps for the walk of a child of this age. Strides vary
// more from one to the next than an adult's, most in the youngest.
export function childGait(age) {
  if (finite(age, 'age') > 13.5) return teenGait(age);
  return { profile: 'child', variability: age < 9 ? 3 : 2.5 };
}

function childMeta(base) {
  const scene = base?.scene ?? base, meta = scene?.userData?.[key];
  if (meta?.kind !== 'child') throw new TypeError('Expected a decoded child base');
  return { scene, meta };
}

// One child of the age of the base. `stature` in metres scales the whole figure
// and defaults to today's mean in high-income western countries.
export const assembleChild = (base, child, options) => finish(assemblingChild(base, child, options));

// The same child, assembled between frames as prepareHuman does it.
export const prepareChild = (base, child, { signal, budget, wait, ...options } = {}) =>
  inTurn(assemblingChild(base, child, options), { signal, budget, wait });

function* assemblingChild(base, child = {}, fit = {}) {
  const { scene, meta } = childMeta(base);
  expectNames(child, fields, 'the recipe of a child');
  expectNames(fit, options, 'the options of a child');
  let { outfit, colors = {}, hair = 'textured_crop', headwear, stature, skin, face, lostTooth = null, ...recipe } = child;
  outfit ??= meta.outfits[0];
  if (!meta.outfits.includes(outfit)) throw new RangeError('Unknown outfit ' + outfit + '. This base has ' + meta.outfits.join(', '));
  const cloth = childOutfits[outfit].cloth;
  for (const [slot, value] of Object.entries(colors)) {
    if (!own(cloth, slot)) throw new RangeError('Outfit ' + outfit + ' has no part ' + slot);
    if (!/^#[0-9a-f]{6}$/i.test(value)) throw new TypeError('Expected the colour of ' + slot + ' as #rrggbb');
  }
  const style = typeof hair === 'string' ? hair : hair?.id;
  if (!childHair.includes(style)) throw new RangeError('Unknown hairstyle ' + style + ' for a child');
  // Only these shared parts fit the dressed bases. Keep the general accessory
  // and plugin registries out of the recipe.
  if (headwear != null) {
    const id = typeof headwear === 'string' ? headwear : headwear.id;
    if (!['baseball_cap', 'beanie', 'bucket_hat', 'sun_hat', 'fedora'].includes(id)) throw new RangeError('Unknown headwear for a child');
    recipe.accessories = [headwear];
  }
  // The toddler's base stands for two and a half years.
  const mean = meta.nativeHeight, height = finite(stature ?? childStature(Math.max(meta.age, 2.5), meta.sex && { sex: meta.sex === 'female' ? 'girls' : 'boys' }), 'stature');
  if (Math.abs(height / mean - 1) > .25) throw new RangeError('Expected a stature within 25% of ' + mean + ' m for this age');

  if (lostTooth !== null && !toothPlaces.includes(lostTooth)) throw new RangeError('Expected lostTooth as one of ' + toothPlaces.join(', '));
  if (lostTooth !== null && !loses(meta.age)) throw new RangeError('Only the bases of 7 and 10 lose a tooth');

  // Only the chosen outfit goes on.
  const dressed = scene.clone();
  const spare = [];
  dressed.traverse(object => {
    const found = /^LOD[01]_outfit_(\w+?)(?:_\d+)?$/.exec(object.name);
    if (found && found[1] !== outfit && !spare.includes(object.parent)) spare.push(object);
  });
  for (const object of spare) object.removeFromParent();

  const resources = [];
  if (lostTooth) dressed.traverse(object => {
    if (/^LOD0_teeth|^LOD1_mouth/.test(object.name) && object.isMesh) resources.push(object.geometry = loseTooth(object, meta.age, lostTooth));
  });

  const registry = { variant: () => meta.variant, get: () => ({ stage: 'child' }) };
  const library = {
    wardrobe: people.wardrobe,
    resolve: r => people.resolve({ hair: r.hair, accessories: r.accessories }).map(plugin => ({ ...plugin, families: null })),
    * settle(parts, meta, identity, release) {
      const calm = yield* applyCalm(parts, meta, identity, release);
      identity[CALM] = 1;
      return calm;
    },
  };
  const brows = youngBrows(meta.age, meta.sex);
  const figure = yield* assembling('child', dressed, { ...recipe, hair, face: { ...youngFace, ...youngEyes(meta.age), ...meta.sex && { brow_thickness: brows.thickness }, ...face }, ...meta.sex && { brows: { density: brows.density, ...recipe.brows } }, skin: { ...youngSkin(meta.age), ...skin }, heightScale: height / mean }, { ...fit, registry, library });
  const simple = !figure.atLeast('cloth', 'woven');
  const materials = {};
  for (const mesh of new Set(figure.lod.flat())) {
    const slot = /^Garment_(\w+)$/.exec(mesh.material.name)?.[1];
    if (!own(cloth, slot ?? '')) continue;
    materials[slot] ??= yield* textileInSteps(slot, resource => (resources.push(resource), resource), simple, cloth[slot][0],
      new Color(colors[slot] ?? cloth[slot][1]), false);
    mesh.material.dispose();
    mesh.material = materials[slot];
  }
  const dispose = figure.dispose;
  figure.dispose = () => {
    dispose();
    for (const resource of resources.splice(0)) resource.dispose();
  };
  // Clothes flatten on a seat. Poses with a seat do it, and motion that sits
  // down by itself sets `figure.seated` from 0 to 1.
  const clothes = figure.lod.flat().filter(mesh => 'seated' in (mesh.morphTargetDictionary ?? {}));
  let seated = 0;
  Object.defineProperty(figure, 'seated', { enumerable: true, get: () => seated, set(value) {
    seated = Math.min(1, Math.max(0, finite(value, 'seated')));
    for (const mesh of clothes) mesh.morphTargetInfluences[mesh.morphTargetDictionary.seated] = seated;
  } });
  const { setPose } = figure;
  figure.setPose = (entry = {}, level) => {
    figure.seated = entry.seat ? 1 : 0;
    return setPose(entry, level);
  };
  if (recipe.pose?.seat) figure.setPose(recipe.pose);
  return Object.assign(figure, { age: meta.age, outfit, ...meta.sex && { sex: meta.sex } });
}
