// Dressed child figures for street scenes and for studies of reach and
// sightlines. They have their own bases: each one is a head, two hands and a
// set of complete outfits. An outfit is always worn.
import { Color } from 'three';
import { assembleFigure } from '../assemble.mjs';
import { contract } from '../contract.mjs';
import { library as people } from '../library.mjs';
import { finite } from '../math.mjs';
import { textile } from '../wardrobe/textiles.mjs';
import { statures } from './stature-data.mjs';
import survey from './survey-data.mjs';

export { measureChild, pressButton } from './reach.mjs';
export { survey };
export const statureRegions = Object.freeze(Object.keys(statures));
export const childAges = Object.freeze([4, 7, 10, 13]);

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

const own = (table, name) => Object.hasOwn(table, name);

// Mean stature in metres today. Leave out the sex for the mean of both. The
// source starts at five years. Younger children keep their survey share of a
// five-year-old's stature.
export function childStature(age, { sex, region = 'western' } = {}) {
  if (!childAges.includes(age)) throw new RangeError('Expected an age of ' + childAges.join(', '));
  if (!own(statures, region)) throw new RangeError('Unknown region ' + region + '. Expected ' + statureRegions.join(', '));
  if (sex !== undefined && !['boys', 'girls'].includes(sex)) throw new RangeError("Expected sex as 'boys' or 'girls'");
  const mean = at => (sex ? [sex] : ['boys', 'girls']).reduce((sum, key, _, { length }) => sum + statures[region][key][at] / length, 0);
  if (age >= 5) return mean(age);
  const [four, seven] = [4, 7].map(at => survey.dimensions[at].stature[0]);
  return mean(5) * four / (four + (seven - four) / 3);
}

// Options of planFootsteps for the walk of a child of this age. Strides vary
// more from one to the next than an adult's, most in the youngest.
export function childGait(age) {
  return { profile: 'child', variability: finite(age, 'age') < 9 ? 3 : 2.5 };
}

function childMeta(base) {
  const scene = base?.scene ?? base, meta = scene?.userData?.[key];
  if (meta?.kind !== 'child') throw new TypeError('Expected a decoded child base');
  return { scene, meta };
}

// One child of the age of the base. `stature` in metres scales the whole figure
// and defaults to today's mean in high-income western countries.
export function assembleChild(base, { outfit, colors = {}, hair = 'textured_crop', stature, ...recipe } = {}, options = {}) {
  const { scene, meta } = childMeta(base);
  for (const name of ['wardrobe', 'morphs', 'build', 'age', 'accessories']) {
    if (recipe[name] !== undefined) throw new RangeError('A child figure takes no ' + name);
  }
  if (options.plugins?.length) throw new RangeError('A child figure takes no plugins');
  outfit ??= meta.outfits[0];
  if (!meta.outfits.includes(outfit)) throw new RangeError('Unknown outfit ' + outfit + '. This base has ' + meta.outfits.join(', '));
  const cloth = childOutfits[outfit].cloth;
  for (const [slot, value] of Object.entries(colors)) {
    if (!own(cloth, slot)) throw new RangeError('Outfit ' + outfit + ' has no part ' + slot);
    if (!/^#[0-9a-f]{6}$/i.test(value)) throw new TypeError('Expected the colour of ' + slot + ' as #rrggbb');
  }
  const style = typeof hair === 'string' ? hair : hair?.id;
  if (!childHair.includes(style)) throw new RangeError('Unknown hairstyle ' + style + ' for a child');
  const mean = meta.nativeHeight, height = finite(stature ?? childStature(meta.age), 'stature');
  if (Math.abs(height / mean - 1) > .2) throw new RangeError('Expected a stature within 20% of ' + mean + ' m for this age');

  // Only the chosen outfit goes on.
  const dressed = scene.clone();
  const spare = [];
  dressed.traverse(object => {
    const found = /^LOD[01]_outfit_(\w+?)(?:_\d+)?$/.exec(object.name);
    if (found && found[1] !== outfit && !spare.includes(object.parent)) spare.push(object);
  });
  for (const object of spare) object.removeFromParent();

  const registry = { variant: () => meta.variant, get: () => ({ stage: 'child' }) };
  const library = { wardrobe: people.wardrobe, resolve: r =>
    people.resolve({ hair: r.hair }).map(plugin => ({ ...plugin, families: null })) };
  const figure = assembleFigure('child', dressed, { ...recipe, hair, heightScale: height / mean }, { ...options, registry, library });
  const resources = [], simple = !figure.detail.textures;
  const materials = {};
  for (const mesh of new Set(figure.lod.flat())) {
    const slot = /^Garment_(\w+)$/.exec(mesh.material.name)?.[1];
    if (!own(cloth, slot ?? '')) continue;
    materials[slot] ??= textile(slot, resource => (resources.push(resource), resource), simple, cloth[slot][0],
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
  return Object.assign(figure, { age: meta.age, outfit });
}
