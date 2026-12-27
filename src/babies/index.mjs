// Dressed babies from 3 to 12 months, in a pram, in somebody's arms or in a
// carrier. The base is a head, two hands and a set of complete outfits. An
// outfit is always worn and nothing lies beneath it.
import { Color } from 'three';
import { assembling } from '../assemble.mjs';
import { CALM, applyCalm } from '../children/face.mjs';
import { contract } from '../contract.mjs';
import { finite } from '../math.mjs';
import { finish } from '../shared/pose-grid.mjs';
import { expectNames } from '../shared/pose-names.mjs';
import { inTurn } from '../shared/spare-time.mjs';
import { textileInSteps } from '../wardrobe/textiles.mjs';
import { babyLength, checkMonths, weightAt } from './sample.mjs';
import survey from './survey-data.mjs';

export { BABY_MODES, BABY_MONTHS, babyLength, babyRecipe, babyWeight, drawBaby } from './sample.mjs';
export { evaluateBabyInPram, fitBabyInPram, fitBabyInPushchair } from './pram.mjs';
export { evaluateBabyHold, planBabyHold } from './hold.mjs';
export { createCarrier, evaluateBabySling, planBabySling, wearCarrier } from './carrier.mjs';
export { survey };

const key = contract.asset.userDataKey;

// Default colours and cloth of each part of an outfit.
export const babyOutfits = Object.freeze({
  sleepsuit: { label: 'Footed sleepsuit', cap: false, cloth: { main: ['knit', '#dfe6e2'], trim: ['rib', '#9fb4a8'], cap: ['knit', '#9fb4a8'] } },
  snowsuit: { label: 'Padded snowsuit and cap', cap: true, cloth: { main: ['nylon', '#3f6d86'], trim: ['fleece', '#28495c'], cap: ['fleece', '#28495c'] } },
  swaddle: { label: 'Swaddling blanket and knitted cap', cap: true, cloth: { main: ['fleece', '#d9ccb4'], trim: ['rib', '#bfae92'], cap: ['knit', '#b9a68a'] } },
});

// Weights of the expression targets. A base without one of them does without.
export const babyExpressions = Object.freeze({
  calm: Object.freeze({}),
  sleeping: Object.freeze({ blink: 1, expr_lip_part: .12 }),
  alert: Object.freeze({ expr_upper_lid_raise: .35, expr_brow_raise: .25 }),
  smile: Object.freeze({ expr_smile_duchenne: .5, expr_lip_part: .15 }),
});

// A baby's skin is matt, with fine pores.
const youngSkin = { oil: .12, pores: .25, creases: .03, moles: 0 };

// Fine hair takes its colour from the skin, a few shades darker, and is close to
// black on dark skin. So does the brow, which is hardly more than a shadow yet.
const downy = new Color().setRGB(.52, .43, .35), faint = new Color().setRGB(.50, .40, .32), hairName = 'Hair_baby';
function growth(skin, tint) {
  const color = new Color(skin), light = .21 * color.r + .72 * color.g + .07 * color.b;
  return color.multiply(tint).multiplyScalar(Math.min(1, Math.max(.3, .3 + 2.6 * (light - .1))));
}
const brow = skin => ({ color: '#' + growth(skin, faint).getHexString(), density: .42 });

const fields = ['outfit', 'ageMonths', 'length', 'colors', 'cap', 'expression', 'skinHex', 'irisHex', 'level', 'name'];
const own = (table, name) => Object.hasOwn(table, name);
const oneOf = (table, name, what) => {
  if (typeof name !== 'string' || !own(table, name)) throw new RangeError('Unknown ' + what + ' ' + name + '. Expected ' + Object.keys(table).join(', '));
  return name;
};

function babyMeta(base) {
  const scene = base?.scene ?? base, meta = scene?.userData?.[key];
  if (meta?.kind !== 'baby') throw new TypeError('Expected a decoded baby base');
  return { scene, meta };
}

// One baby. `ageMonths` from 3 to 12 scales the figure to the median length of
// that age, `length` in metres to another one.
export const assembleBaby = (base, baby, options) => finish(assemblingBaby(base, baby, options));

// The same baby, assembled between frames as prepareHuman does it.
export const prepareBaby = (base, baby, { signal, budget, wait, ...options } = {}) =>
  inTurn(assemblingBaby(base, baby, options), { signal, budget, wait });

function* assemblingBaby(base, baby = {}, options = {}) {
  const { scene, meta } = babyMeta(base);
  expectNames(baby, fields, 'the recipe of a baby');
  expectNames(options, ['floorY'], 'the options of a baby');
  const { ageMonths = survey.referenceMonths, colors = {}, expression = 'calm', skinHex, irisHex, level, name } = baby;
  const outfit = oneOf(babyOutfits, baby.outfit === undefined ? meta.outfits[0] : baby.outfit, 'outfit'), { cloth } = babyOutfits[outfit], { cap = babyOutfits[outfit].cap } = baby;
  if (!meta.outfits.includes(outfit)) throw new RangeError('Unknown outfit ' + outfit + '. This base has ' + meta.outfits.join(', '));
  oneOf(babyExpressions, expression, 'expression');
  if (typeof cap !== 'boolean') throw new TypeError('Expected cap as true or false');
  expectNames(colors, Object.keys(cloth), 'the colours of a baby');
  for (const [slot, value] of Object.entries(colors)) if (!/^#[0-9a-f]{6}$/i.test(value)) throw new TypeError('Expected the colour of ' + slot + ' as #rrggbb');
  const mean = babyLength(checkMonths(ageMonths)), length = finite(baby.length ?? mean, 'length');
  if (Math.abs(length / mean - 1) > .2) throw new RangeError('Expected a length within 20% of ' + mean.toFixed(3) + ' m for this age');

  // Only the chosen outfit goes on.
  const dressed = scene.clone(), spare = [];
  let worn = 0;
  dressed.traverse(object => {
    const found = /^LOD[01]_outfit_([a-z]+)(?:_\d+)?$/.exec(object.name), other = found && found[1] !== outfit;
    if (found && !other) worn++;
    if ((other || object.material?.name === (cap ? hairName : 'Garment_cap')) && !spare.includes(object.parent)) spare.push(object);
  });
  if (!worn) throw new Error('This base has no clothes for the outfit ' + outfit);
  for (const object of spare) object.removeFromParent();
  // The rest of the library fits a baby as it fits a child: clothes in one
  // piece that are already fitted to each other.
  dressed.userData = { ...dressed.userData, [key]: { ...meta, kind: 'child' } };

  const registry = { variant: () => meta.variant, get: () => ({ stage: meta.stage }) }, library = {
    wardrobe: [], resolve: () => [],
    // The lips meet up to the corners of the mouth, as in the youngest child.
    * settle(parts, meta, identity, release) {
      if (!parts.meshes.some(({ geometry }) => geometry.attributes.uv1)) return null;
      const settled = yield* applyCalm(parts, { ...meta, age: ageMonths / 12 }, identity, release);
      identity[CALM] = 1;
      return settled;
    },
  };
  const recipe = { skinHex, irisHex, level, name, skin: youngSkin, brows: brow(skinHex ?? '#d9a98c'), heightScale: length / meta.nativeHeight };
  const figure = yield* assembling('child', dressed, Object.fromEntries(Object.entries(recipe).filter(([, value]) => value !== undefined)), { ...options, registry, library });
  figure.meta = { ...figure.meta, kind: 'baby' };
  // Some outfits move the body with them: a swaddling blanket takes the hands
  // in. These targets belong to the clothes, so no pose or expression moves them.
  for (const [target, weight] of Object.entries(meta.outfitTargets?.[outfit] ?? {})) {
    for (const { morphTargetDictionary, morphTargetInfluences } of figure.lod.flat()) {
      if (morphTargetDictionary?.[target] !== undefined) morphTargetInfluences[morphTargetDictionary[target]] = weight;
    }
  }
  // Bent fingers would spread the tucked skin again, so the hands go in whole.
  if (meta.outfitTargets?.[outfit]) for (const side of 'lr') figure.bones['hand_' + side].scale.setScalar(.001);
  const simple = !figure.atLeast('cloth', 'woven'), resources = [], materials = {};
  for (const mesh of new Set(figure.lod.flat())) {
    if (mesh.material.name === hairName) mesh.material.color.copy(growth(figure.skinHex, downy));
    const slot = /^Garment_(\w+)$/.exec(mesh.material.name)?.[1];
    if (!own(cloth, slot ?? '')) continue;
    materials[slot] ??= yield* textileInSteps(slot, resource => (resources.push(resource), resource), simple, cloth[slot][0],
      new Color(colors[slot] ?? cloth[slot][1]), false);
    mesh.material.dispose();
    mesh.material = materials[slot];
  }
  const { dispose, setPose } = figure, known = new Set(meta.targets.expression);
  figure.dispose = () => {
    dispose();
    for (const resource of resources.splice(0)) resource.dispose();
  };
  // The expression stays through every pose, and weights of an entry go on top.
  let face, last = {};
  const wearing = entry => ({ ...entry, morphs: { ...face, ...entry.morphs } });
  figure.setPose = (entry = {}, level) => {
    if (entry.makeup !== undefined) throw new RangeError('Makeup is for adults, not for babies');
    last = entry;
    return setPose(wearing(entry), level);
  };
  figure.setExpression = name => {
    face = Object.fromEntries(Object.entries(babyExpressions[oneOf(babyExpressions, name, 'expression')]).filter(([target]) => known.has(target)));
    figure.expression = name;
    figure.updateOptics(wearing(last));
  };
  figure.setExpression(expression);
  return Object.assign(figure, { ageMonths, outfit, length, weight: weightAt(ageMonths, length) });
}
