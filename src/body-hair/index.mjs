// Hair on the body of an adult, and what a razor leaves of it. A layer of single hairs
// goes on the detailed skin, and a figure without one pays nothing.
//
// The areas of a recipe end at the waist and on the thigh. `growHair` puts
// hair anywhere on the skin of an adult for a plugin that brings its own.
import { Color, Vector3 } from 'three';
import { contract } from '../contract.mjs';
import { beardRootMask } from '../facial-hair.mjs';
import { definePlugin } from '../plugins.mjs';
import { reaches } from '../ladder.mjs';
import { adultsOnly } from '../shared/grown.mjs';
import { beardAfter, bodyGrowth, soreBody, soreFace } from './grow.mjs';
import { hairLayer, hairMaterial, pack } from './material.mjs';
import { greyOf } from './people.mjs';
import { blush, razorPatches } from './razor.mjs';
import { beforeShaving, readBodyHair, readShaving } from './recipe.mjs';
import { curves, scatter } from './scatter.mjs';
import { below, beneath, hidden, shade } from './shade.mjs';

export { hairAreas, shavingAreas } from './recipe.mjs';

const { max, min } = Math, skinName = contract.asset.materials.skin;

/** Hair of the body is for adults only. */
export function expectAdult({ figure: { root, skeleton, lod } = {}, meta, recipe }, what = 'Body hair') {
  adultsOnly({ meta, root, skeleton, lod }, what);
  if (recipe?.age !== undefined && !(recipe.age >= 18)) throw new RangeError(what + ' is for adults of 18 years or more');
}

/**
 * Grow hair on the skin of an adult figure. Call it in the `install` hook of a
 * plugin with the context of that hook, and return what it returns.
 *
 * `grow(spot)` says what grows at one spot, or nothing: `{ density, length,
 * width, flow, lift, curl, tone, white, taper }`, with hairs per square centimetre,
 * millimetres, the way they lie as a Vector3 and shares from 0 to 1. `kinds` takes several
 * at once, `{ grow, coarse }`, where hair that is not `coarse` goes first from further off.
 * `rootMask` can read the skin attributes and return a predicate over three vertex
 * indices and their barycentric shares. A single index asks about that vertex.
 */
export function growHair(context, { grow, kinds = [{ grow, coarse: true }], color = '#3b2a20', seed = 0, name = 'hair', most, rootMask }) {
  expectAdult(context);
  const { figure, own } = context, skin = figure.lod[0].find(mesh => mesh.material.name === skinName);
  if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) throw new TypeError('Expected the colour of body hair as #rrggbb');
  if (kinds.some(kind => typeof kind.grow !== 'function')) throw new TypeError('Expected grow as a function of a spot on the skin');
  const { detail } = figure, room = most ?? (reaches(detail, 'hair', 'dense') ? 110000 : reaches(detail, 'hair', 'cards') ? 45000 : 0);
  if (!room || !kinds.length || detail.body === 'coarse') return {};
  const material = own(hairMaterial(color));
  let hairs, geometry, layer, follow, film;
  return {
    /** The hairs, once the figure is ready. */
    get hairs() { return hairs; },
    /** From 0 to 1, how far cold or a fright stands them up. */
    raise(share) { material.userData.hair.hairRaise.value = max(0, min(1, share)); },
    * ready() {
      const garments = figure.lod[0].filter(mesh => mesh.material.name?.startsWith('Garment_'));
      // No hair grows through a scar.
      const bald = figure.skin?.bald, bare = bald ? kinds.map(kind => ({ ...kind, grow: spot => bald(spot.base, true) ? null : kind.grow(spot) })) : kinds;
      hairs = yield* scatter(skin, figure.skeleton, bare, { seed, most: room, garments, exclude: rootMask?.(skin.geometry.attributes) });
      if (!hairs.count) return;
      yield;
      // Coils need more pieces than waves.
      const coiled = hairs.curl.some(curl => curl > .7), dense = reaches(detail, 'hair', 'dense');
      geometry = own(pack(hairs, coiled ? dense ? 16 : 10 : dense ? 9 : 5));
      geometry.userData.coarse = hairs.coarse;
      layer = hairLayer(skin, geometry, material, 'LOD0_body_' + name);
      follow = following(skin, hairs, geometry);
      film = offline(skin, hairs, material.color);
    },
    afterPose() { follow?.(); },
    // The chest gives way to its weight after the pose, and to a jolt without one.
    follow() { follow?.(); },
    dispose() {
      layer?.removeFromParent();
      film?.();
    },
  };
}

// The joints carry the hairs. What moves the skin besides, such as the shape
// that a hand takes in a pose, moves the roots here.
function following(skin, hairs, geometry) {
  const { corners, share, count } = hairs, first = hairs.points, places = new Int32Array(first.length / 3).fill(-1), used = [];
  for (const i of corners) if (places[i] < 0) places[i] = used.push(i) - 1;
  const now = new Float32Array(3 * used.length), moved = new Uint8Array(used.length), known = Float32Array.from({ length: now.length }, (_, k) => first[3 * used[k / 3 | 0] + k % 3]);
  // Most targets are for the face or the hands and move none of these places.
  const touched = new WeakMap(), moves = (target, relative, position) => {
    if (!touched.has(target)) touched.set(target, used.some(i => [0, 1, 2].some(c => target.getComponent(i, c) !== (relative ? 0 : position.getComponent(i, c)))));
    return touched.get(target);
  };
  let weights = '', version = -1;
  return () => {
    const { geometry: { attributes: { position }, morphAttributes: { position: all = [] }, morphTargetsRelative }, morphTargetInfluences: influences = [] } = skin;
    const targets = all.map((target, m) => [target, influences[m], m]).filter(([target, weight]) => weight && moves(target, morphTargetsRelative, position)), state = targets.map(([, weight, m]) => m + ':' + weight).join();
    if (state === weights && position.version === version) return;
    [weights, version] = [state, position.version];
    used.forEach((i, k) => {
      for (let c = 0; c < 3; c++) now[3 * k + c] = position.getComponent(i, c);
    });
    targets.forEach(([target, weight]) => {
      used.forEach((i, k) => {
        for (let c = 0; c < 3; c++) now[3 * k + c] += weight * (target.getComponent(i, c) - (morphTargetsRelative ? 0 : position.getComponent(i, c)));
      });
    });
    let any = false;
    for (let k = 0; k < used.length; k++) {
      moved[k] = 0;
      for (let c = 3 * k; c < 3 * k + 3; c++) if (Math.abs(now[c] - known[c]) > 2e-6) moved[k] = 1;
      if (moved[k]) any = true;
    }
    if (!any) return;
    const { hairRoot } = geometry.attributes, { root } = hairs;
    for (let i = 0; i < 3 * count; i += 3) {
      const a = places[corners[i]], b = places[corners[i + 1]], c = places[corners[i + 2]];
      if (!moved[a] && !moved[b] && !moved[c]) continue;
      for (let k = 0; k < 3; k++) {
        const step = share[i] * (now[3 * a + k] - known[3 * a + k]) + share[i + 1] * (now[3 * b + k] - known[3 * b + k]) + share[i + 2] * (now[3 * c + k] - known[3 * c + k]);
        root[i + k] += step;
        hairRoot.array[i + k] += step;
      }
    }
    known.set(now);
    hairRoot.needsUpdate = true;
  };
}

// The same hairs as curves for a path tracer, next to those the skin has already.
function offline(skin, hairs, tint) {
  const film = skin.userData.film ??= {}, had = Object.getOwnPropertyDescriptor(film, 'strands'), white = new Color('#e9e4da');
  const set = (from, to, roughness) => {
    const color = new Float32Array(3 * (to - from));
    for (let i = from; i < to; i++) for (const [k, c] of ['r', 'g', 'b'].entries()) color[3 * (i - from) + k] = min(1, tint[c] * hairs.tone[i] * (1 - hairs.white[i]) + white[c] * hairs.white[i]);
    return { ...curves(hairs, { from, to, steps: hairs.curl.subarray(from, to).some(curl => curl > .6) ? 18 : 6 }), skinIndex: hairs.joints.subarray(4 * from, 4 * to), skinWeight: hairs.weights.subarray(4 * from, 4 * to), color, roughness };
  };
  // The skin leaves the down of its forearms out where these hairs bring it.
  const forearm = skin.skeleton.bones.map(bone => /^lowerarm/.test(bone.name));
  let downy = false;
  for (let i = hairs.coarse; i < hairs.count && !downy; i++) downy = forearm[hairs.joints[4 * i]];
  const others = (human, known) => {
    const value = had?.value ?? had?.get?.call(film);
    return [typeof value === 'function' ? value(human, known) : value].flat().filter(Boolean);
  };
  Object.defineProperty(film, 'strands', { configurable: true, enumerable: true, value: (human, known = {}) => [...others(human, { ...known, downy: downy || known.downy }), ...hairs.coarse ? [set(0, hairs.coarse, .3)] : [], ...hairs.count > hairs.coarse ? [set(hairs.coarse, hairs.count, .35)] : []] });
  return () => {
    delete film.strands;
    if (had) Object.defineProperty(film, 'strands', had);
  };
}

// Hair that nobody named a colour for is dark brown, and close to black with much pigment.
const usual = skinHex => '#' + new Color('#15100e').lerp(new Color('#33241c'), max(0, min(1, (luminance(new Color(skinHex)) - .1) / .25))).getHexString();
const luminance = ({ r, g, b }) => .2126 * r + .7152 * g + .0722 * b;

/** The plugin for the `bodyHair` and `shaving` of a recipe, or null without either. */
export function bodyHair(recipe) {
  if (recipe.bodyHair == null && recipe.shaving == null) return null;
  const shaving = readShaving(recipe.shaving);
  return definePlugin({
    id: 'body-hair', families: ['female', 'male'],
    ...shaving && { skin({ figure }) {
      return razorPatches({ shaving, figure, seed: recipe.bodyHair?.seed ?? 0, coiled: (recipe.bodyHair?.curl ?? 0) > .6 });
    } },
    install(context) {
      expectAdult(context);
      const { figure, meta } = context, { family } = meta, hair = beforeShaving(readBodyHair(recipe.bodyHair, family), shaving, recipe.bodyHair, family);
      const white = figure.years?.grey ?? 0, grey = area => white ? greyOf({ area, age: recipe.age, grey: white }) : 0;
      const head = typeof recipe.facialHair === 'object' && recipe.facialHair?.color || typeof recipe.hair === 'object' && recipe.hair?.color, color = hair.color ?? (head || usual(figure.skinHex)), { seed } = hair;
      const lost = figure.hairLoss?.lost.down ?? 0, pale = max(0, min(1, (luminance(new Color(figure.skinHex)) - .08) / .4));
      const layers = [growHair(context, { kinds: bodyGrowth({ hair, shaving, family, grey, pale, lost }), color, seed })];
      const eyes = new Vector3().fromArray(meta.eyes.l).lerp(new Vector3().fromArray(meta.eyes.r), .5), face = shaving?.face;
      const beard = () => beardAfter({ razor: face, eyes, female: family === 'female', seed, curl: hair.curl ?? .2, grey: grey('face') });
      if (face) layers.push(growHair(context, { grow: beard(), color, seed, name: 'stubble', most: 24000, rootMask: beardRootMask }));
      // The flush of a sore face or leg covers more than the few places that show single marks.
      const sore = shaving && [soreBody({ shaving, seed }), face && soreFace({ razor: face, beard: beard(), eyes, seed })].filter(Boolean);
      const undo = [], tint = new Color(color), red = blush(figure.skinHex);
      return {
        get hairs() { return layers[0].hairs; },
        get stubble() { return layers[1]?.hairs; },
        raise(share) { layers[0].raise?.(share); },
        * ready() {
          for (const layer of layers) yield* layer.ready?.() ?? [];
          yield;
          const skins = [...new Set(figure.lod.flat())].filter(mesh => mesh.material.name === skinName);
          for (const mesh of skins) {
            // The detailed body draws its hairs, and only what lies in the skin is missing.
            const drawn = figure.lod[0].includes(mesh) && layers[0].ready, kinds = drawn ? [] : bodyGrowth({ hair: { ...hair, down: 0 }, shaving, family, grey, lost }), shaved = face && beard();
            if (kinds.length) undo.push(shade(mesh, figure.skeleton, tint, spot => kinds.reduce((sum, { grow }) => sum + average(() => hidden(grow(spot) ?? none)), 0)));
            if (shaved) undo.push(shade(mesh, figure.skeleton, beneath(tint), spot => {
              const at = shaved(spot);
              return at ? below(at) + (drawn ? 0 : hidden(at)) : 0;
            }, beardRootMask(mesh.geometry.attributes)));
            if (sore?.length) undo.push(shade(mesh, figure.skeleton, red, spot => .8 * Math.max(...sore.map(at => at(spot)))));
            yield;
          }
        },
        afterPose() { for (const layer of layers) layer.afterPose?.(); },
        follow() { for (const layer of layers) layer.follow?.(); },
        dispose() {
          for (const layer of layers) layer.dispose?.();
          for (const back of undo.reverse()) back();
        },
      };
    },
  });
}

const none = { density: 0, length: 0, width: 0 }, average = one => (one() + one() + one() + one() + one() + one()) / 6;
