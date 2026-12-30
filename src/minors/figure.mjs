// One child or teenager, of the age of its base: a head, two hands and one outfit.
import { MathUtils } from 'three';
import { parts as hats } from '../accessories/headwear.mjs';
import { contract } from '../contract.mjs';
import { hair as styles } from '../hair/index.mjs';
import { createLibrary } from '../library/create.mjs';
import { finite } from '../math.mjs';
import { definePlugin } from '../plugins.mjs';
import { checkNailForce, expectNames } from '../shared/pose-names.mjs';
import { assembleYoung } from './assembly.mjs';
import { childFeatures } from './features.mjs';
import { childFields, childOptions } from './fields.mjs';
import { refuseMakeup } from './guards.mjs';
import { childHair, childHeadwear, childOutfits } from './outfits.mjs';
import { childStature } from './stature.mjs';
import { youngBrows, youngFace } from './traits.mjs';

// Of the accessories only the hats fit a dressed base.
const pick = (parts, names) => Object.fromEntries(names.map(id => [id, parts[id]]));
const people = createLibrary({ hair: pick(styles, childHair), accessories: pick(hats, childHeadwear) });
const library = {
  wardrobe: people.wardrobe,
  resolve: ({ hair, accessories }) => people.resolve({ hair, accessories }).map(plugin => definePlugin({ ...plugin, families: null, stages: ['adult', 'child'] })),
};

// A child's skin has finer pores and less shine than an adult's, and round cheeks fold without a sharp line.
// From 13 it turns into the skin of a young adult.
function youngSkin(age) {
  const { smoothstep } = MathUtils, grown = smoothstep(age, 13, 18);
  return { oil: .15 + .18 * grown, pores: .4 + .32 * grown, creases: .05 + .1 * smoothstep(age, 3, 14) + .05 * smoothstep(age, 14, 18), moles: .1 + .15 * grown };
}
// The wide eyes of a child narrow to those of an adult.
const youngEyes = age => age > 13 ? { eye_opening: youngFace.eye_opening * (1 - MathUtils.smoothstep(age, 13, 17)) } : {};

const own = (table, name) => Object.hasOwn(table, name);
// A part of a recipe is its ID alone or an object with one.
function idOf(part, what) {
  const id = typeof part === 'string' ? part : part?.id;
  if (typeof id !== 'string') throw new TypeError('Expected ' + what + ' as an ID or { id, ...options }');
  return id;
}

// The scene and the metadata of a base.
export function childMeta(base) {
  const scene = base?.scene ?? base, meta = scene?.userData?.[contract.asset.userDataKey];
  if (meta?.kind !== 'child') throw new TypeError('Expected a decoded child base');
  return { scene, meta };
}

// `form` is that of the age, and `manner(age)` how it walks and waits. `teeth` checks the tooth that is missing, if
// one is, and returns a function that gives a mesh of teeth without it.
export function* assembleDressed({ scene, meta }, child, fit, { form, manner, teeth }) {
  expectNames(child, childFields, 'the recipe of a child');
  expectNames(fit, childOptions, 'the options of a child');
  let { outfit, colors = {}, hair = 'textured_crop', headwear, stature, skin, face, lostTooth = null, ...recipe } = child;
  outfit ??= meta.outfits[0];
  if (!meta.outfits.includes(outfit)) throw new RangeError('Unknown outfit ' + outfit + '. This base has ' + meta.outfits.join(', '));
  const { cloth } = childOutfits[outfit];
  for (const [slot, value] of Object.entries(colors)) {
    if (!own(cloth, slot)) throw new RangeError('Outfit ' + outfit + ' has no part ' + slot);
    if (!/^#[0-9a-f]{6}$/i.test(value)) throw new TypeError('Expected the colour of ' + slot + ' as #rrggbb');
  }
  const style = idOf(hair, 'hair');
  if (!childHair.includes(style)) throw new RangeError('Unknown hairstyle ' + style + ' for a child');
  if (headwear != null) {
    const hat = idOf(headwear, 'headwear');
    if (!childHeadwear.includes(hat)) throw new RangeError('Unknown headwear ' + hat + ' for a child');
    recipe.accessories = [headwear];
  }
  // The toddler's base stands for two and a half years.
  const mean = meta.nativeHeight, height = finite(stature ?? childStature(Math.max(meta.age, 2.5), meta.sex && { sex: meta.sex === 'female' ? 'girls' : 'boys' }), 'stature');
  if (Math.abs(height / mean - 1) > .25) throw new RangeError('Expected a stature within 25% of ' + mean + ' m for this age');
  const lose = lostTooth === null ? null : teeth(lostTooth, meta.age);

  // Only the chosen outfit goes on.
  const dressed = scene.clone(), spare = [];
  dressed.traverse(object => {
    const found = /^LOD[01]_outfit_(\w+?)(?:_\d+)?$/.exec(object.name);
    if (found && found[1] !== outfit && !spare.includes(object.parent)) spare.push(object);
  });
  for (const object of spare) object.removeFromParent();

  const resources = [];
  if (lose) dressed.traverse(object => {
    if (/^LOD0_teeth|^LOD1_mouth/.test(object.name) && object.isMesh) resources.push(object.geometry = lose(object));
  });

  const brows = youngBrows(meta.age, meta.sex);
  const figure = yield* assembleYoung('child', dressed, { ...recipe, hair, face: { ...youngFace, ...youngEyes(meta.age), ...meta.sex && { brow_thickness: brows.thickness }, ...face }, ...meta.sex && { brows: { density: brows.density, ...recipe.brows } }, skin: { ...youngSkin(meta.age), ...skin }, heightScale: height / mean },
    { stage: 'child', variant: meta.variant, features: childFeatures, form, library, options: fit, cloth, colors, resources });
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
    refuseMakeup(entry, 'children and teenagers');
    checkNailForce(figure, entry);
    figure.seated = entry.seat ? 1 : 0;
    return setPose(entry, level);
  };
  if (recipe.pose?.seat) figure.setPose(recipe.pose);
  return Object.assign(figure, { age: meta.age, outfit, ...manner(meta.age), ...meta.sex && { sex: meta.sex } });
}
