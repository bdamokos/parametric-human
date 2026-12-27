import { Color, Vector3 } from 'three';
import { AGED, STANCE, ageAmounts, applyAge, applyAgedHands, applyStance, readAgeing } from './ageing.mjs';
import { pullSmile, readAsymmetry } from './asymmetry.mjs';
import { attachMesh } from './attach.mjs';
import { BODY_FAT, applyBodyFat, checkBodyFat, followHips } from './body-fat/index.mjs';
import { paintBrows, readBrows } from './brows.mjs';
import { CHEST, applyChest, chestPlan, createChest } from './chest.mjs';
import { adultsOnly, readUnderlayer } from './chest-support.mjs';
import { contract } from './contract.mjs';
import { detailSettings, faceMaterial, refineSkin, skinMaterial } from './detail.mjs';
import { FACE, applyFace } from './face-shape.mjs';
import { families } from './families.mjs';
import { FEET, applyFeet, checkFeet, installToenails, onToeEnds, toenailSeats } from './feet/index.mjs';
import { CLOTHED } from './garment.mjs';
import { ownPoints } from './geometry.mjs';
import { costOf, reaches, replan } from './ladder.mjs';
import { library as defaultLibrary } from './library.mjs';
import { finite, positive } from './math.mjs';
import { createMouth } from './mouth.mjs';
import { HALVES } from './mouth/lips.mjs';
import { navelEdges, readNavel, seatNavel } from './navel.mjs';
import { installOptics } from './optics.mjs';
import { raiseKnuckles } from './hands/knuckles.mjs';
import { installNails } from './hands/nail-art.mjs';
import { nailEdges, seatNails } from './hands/nails.mjs';
import { installHandRelief, refineHandRelief } from './hands/relief.mjs';
import { soreNails } from './hands/nail-sore.mjs';
import { knuckleEdges, roundHands } from './hands/round.mjs';
import { onHand } from './shared/fingertips.mjs';
import { lightInside } from './shared/inside.mjs';
import { shareMorphs } from './shared/morphs.mjs';
import { expectNames } from './shared/pose-names.mjs';
import { selectPatterns } from './wardrobe/patterns.mjs';
import { edgesAsked, resolveTargets } from './plugins.mjs';
import { PREGNANT, applyPregnancy, readPregnancy, setPregnancy } from './pregnancy.mjs';
import { createPoseBridge, restingHands } from './pose-bridge.mjs';
import { PROPORTIONS, applyProportions } from './proportions.mjs';
import { SWELLING, applySwelling, readSwelling } from './physiology/swelling.mjs';
import { rebind } from './rebind.mjs';
import { hairAfter, readHairLoss } from './hair/loss.mjs';
import { tattooing } from './skin/ink.mjs';
import { installSkin, personOf, skinTraits } from './skin.mjs';
import { living } from './skin/tone.mjs';
import { askPatches } from './skin/extra.mjs';
import { isAdultMark } from './skin/marks.mjs';
import { registerMotion } from './shared/cloth.mjs';
import { setRestingHands } from './shared/hand-library.mjs';
import { calibrate } from './shared/arm-clearance.mjs';
import { finish, hurried, made } from './shared/pose-grid.mjs';
import { inTurn } from './shared/spare-time.mjs';
import { dents } from './shared/own-geometry.mjs';
import { createSockets } from './sockets.mjs';
import { createHeld } from './shared/held.mjs';
import { restHanging } from './shared/hung.mjs';
import { readSpeaking } from './shared/speaking.mjs';

const { asset } = contract;

function readAsset(source, kind) {
  const scene = source?.scene ?? source, meta = scene?.userData?.[asset.userDataKey];
  if (!scene?.isObject3D || meta?.kind !== kind) {
    throw new TypeError(kind === 'body' ? 'Expected a decoded parametric human base' : 'Expected a decoded base of kind ' + kind);
  }
  if (meta.schema !== contract.schema) throw new RangeError('Unsupported base schema ' + meta.schema + '. Rebuild with the current builder.');
  // Clothes that were sewn for this base lie in a scene beside it.
  const clothes = source.scenes?.find(s => s.name === asset.clothes.scene);
  return { scene, meta, sewn: name => clothes?.getObjectByName(name) };
}

function preset(kind, key) {
  if (key === undefined) return;
  const entries = contract.presets[kind];
  if (typeof key !== 'string' || !Object.hasOwn(entries, key)) throw new RangeError('Unknown ' + kind + ' preset ' + key);
  return entries[key];
}

function weight(name, value, signed) {
  const [low, high] = [signed ? -1 : 0, 1];
  if (finite(value, 'weight for ' + name) < low || value > high) throw new RangeError('Expected ' + name + ' from ' + low + ' to ' + high);
  return value;
}

function color(value, label) {
  if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) throw new TypeError('Expected ' + label + ' as #rrggbb');
  return new Color(value);
}

function setWeights(meshes, weights) {
  for (const { morphTargetDictionary: names, morphTargetInfluences: influences } of meshes) {
    for (const name in names) if (name in weights) influences[names[name]] = weights[name];
  }
}

export const assembleHuman = (source, recipe, options) => finish(assembling('body', source, recipe, options));

// The same figure, assembled between frames for up to `budget` milliseconds at a
// time, so that a page goes on drawing. Figures asked for together come one after
// the other. Rejects with the reason of `signal` when that is aborted.
export const prepareHuman = (source, recipe, { signal, budget, wait, ...options } = {}) =>
  inTurn(assembling('body', source, recipe, options), { signal, budget, wait });

// The same assembly for any kind of base. src/children passes its own registry and library.
export function* assembling(kind, source, recipe = {}, { plugins = [], registry = families, library = defaultLibrary, ...fit } = {}) {
  expectNames(fit, contract.options, 'the options');
  const { scene, meta: native, sewn } = readAsset(source, kind);
  let meta = native;
  resolveTargets(meta, plugins);
  let r = { family: meta.family, variant: meta.variant, heightScale: 1, morphs: {}, ...recipe };
  for (const plugin of plugins) r = plugin.recipe?.(r, { meta }) ?? r;
  expectNames(r, contract.recipe, 'the recipe');
  const { detail, level } = detailSettings(r, meta), mapped = reaches(detail, 'skin', 'mapped');
  const person = personOf(r);
  // Explicit weights override the named identity. Resolve stature after fitting.
  r = { ...r, morphs: { ...preset('build', r.build), ...r.morphs } };
  const adult = native.stage === 'adult';
  if (!adult && (r.chest !== undefined || r.asymmetry?.chest !== undefined)) throw new RangeError('The shape of the chest is for adult figures');
  if (!adult && (r.bodyHair !== undefined || r.shaving !== undefined)) throw new RangeError('Body hair and shaving are for adult figures');
  adultsOnly(r, adult, isAdultMark);
  const support = readUnderlayer(r.underlayer);
  checkBodyFat(r, adult);
  checkFeet(r, adult);
  if (!adult && (r.age !== undefined || r.ageing !== undefined)) throw new RangeError('The years of age and ageing are for adult figures');
  const loss = readHairLoss(r.hairLoss);
  if (loss) r.hair = hairAfter(r.hair, loss);
  if (r.ageing !== undefined) readAgeing(r.ageing, r.age);
  const pregnancy = readPregnancy(r.pregnancy, { family: meta.family, kind: meta.kind, stage: meta.stage, age: r.age });
  const years = r.age === undefined ? null : ageAmounts({ age: r.age, sex: meta.family, ageing: r.ageing });
  const swelling = r.swelling === undefined ? null : readSwelling(r.swelling);
  const requestedHeight = preset('stature', r.stature);
  // Library parts are plugins too. They go on after the caller's own plugins.
  const all = [...plugins, ...library.resolve(r)], allowed = resolveTargets(meta, all);
  if (meta.mouth) for (const name of HALVES) allowed.expression.add(name);
  selectPatterns(r, library.wardrobe);
  if (!adult && all.some(plugin => plugin.skin)) throw new RangeError('Plugins that paint the skin are for adult figures');
  registry.variant(r.family, r.variant);
  if (registry.get(meta.family).stage !== meta.stage) throw new RangeError('Wrong stage for ' + meta.family);
  if (r.family !== meta.family || r.variant !== meta.variant) {
    throw new RangeError('Recipe asks for ' + r.family + '/' + r.variant + ' but the base is ' + meta.family + '/' + meta.variant);
  }
  positive(r.heightScale, 'heightScale');
  const identity = {}, resting = Object.fromEntries([...allowed.expression].map(name => [name, 0]));
  for (const [name, value] of Object.entries(r.morphs)) {
    if (allowed.identity.has(name)) identity[name] = weight(name, value, allowed.signed.has(name));
    else if (allowed.expression.has(name)) resting[name] = weight(name, value);
    else throw new RangeError('Unknown morph ' + name + ' for ' + meta.family);
  }
  const traits = skinTraits(r.skin, person), lost = loss?.lost ?? {};
  tattooing.adults(traits.tattoos, meta.stage, r.age);
  const skin = r.skinHex && new Color().fromArray(living(color(r.skinHex, 'skinHex').toArray()));
  if (r.irisHex) color(r.irisHex, 'irisHex');
  const brows = readBrows(r.brows);
  // Children stay as smooth as their bases.
  if (meta.stage !== 'adult' && r.navel !== undefined) throw new RangeError('Only adult figures have a navel to shape');
  const navel = meta.stage === 'adult' ? readNavel(r.navel, meta.family) : null;

  let drawn;
  const root = scene.clone(), bones = {}, meshes = [], lod = [[], []], cleanup = [], remove = [];
  root.name = r.name ?? meta.family;
  root.traverse(object => {
    if (object.isBone) bones[object.name] = object;
    if (!object.isSkinnedMesh) return;
    const mouth = object.material.name === asset.materials.mouth;
    if (!mapped && !mouth && asset.features.includes(object.name.slice(5))) {
      remove.push(object);
      return;
    }
    const bare = lost[/_(brows|lashes)$/.exec(object.name)?.[1]] ?? 0;
    if (bare > .97) {
      remove.push(object);
      return;
    }
    const level = /^LOD([01])_/.exec(object.name) ?? /^LOD([01])_/.exec(object.parent.name);
    if (!level) throw new Error('Mesh ' + object.name + ' has no LOD');
    meshes.push(object);
    lod[level[1]].push(object);
    // The light mouth also stands in for the detailed features.
    if (mouth && !mapped) lod[0].push(object);
    const body = object.material.name === asset.materials.skin;
    const material = object.material = body ? skinMaterial(object.material, detail) : faceMaterial(object.material, detail);
    cleanup.push(() => material.dispose());
    if (bare) material.opacity *= 1 - bare;
    object.castShadow = object.receiveShadow = true;
    object.frustumCulled = false;
    if (material.transparent && material.map) material.alphaTest = .08;
    if (!mapped) {
      material.map = material.normalMap = material.roughnessMap = material.metalnessMap = null;
      if (body) material.roughness = .65;
    }
    if (object.name === 'LOD0_brows') paintBrows(material, brows);
    if (body) {
      const reference = meta.appearance?.albedoReference ?? 1;
      if (skin) material.color.copy(skin).multiplyScalar(material.map ? 1 / reference : 1);
      else if (!material.map) material.color.multiplyScalar(reference);
      drawn ??= '#' + material.color.clone().multiplyScalar(material.map ? reference : 1).getHexString();
    }
  });
  for (const object of remove) object.removeFromParent();
  readSpeaking(r.speaking);
  yield;
  const asymmetry = r.asymmetry ? readAsymmetry(r.asymmetry) : null;
  const calmed = yield* library.settle?.({ root, bones, meshes }, meta, identity, release => cleanup.push(release)) ?? [];
  yield;
  if (calmed) meta = calmed;
  const faced = yield* applyFace({ root, bones, meshes }, meta, identity, r.face, asymmetry, release => cleanup.push(release));
  yield;
  if (faced) [meta, identity[FACE]] = [faced, 1];
  // Eyes that are narrow already have less to lose before the lid covers the pupil.
  const lids = years && { ...years, upperLid: years.upperLid * (1 + .7 * Math.min(0, r.face?.eye_opening ?? 0)) };
  const aged = yield* applyAge({ root, bones, meshes }, meta, identity, lids, release => cleanup.push(release));
  yield;
  if (aged) [meta, identity[AGED]] = [aged, 1];
  yield* applyAgedHands({ root, bones, meshes }, meta, identity, years, release => cleanup.push(release));
  yield;
  const chest = adult && chestPlan(bones, meta, identity, { value: r.chest, droop: years?.chest, uneven: asymmetry?.chest, support });
  const formed = adult && (yield* applyChest({ root, bones, meshes }, meta, identity, r.chest, { droop: years?.chest, uneven: asymmetry?.chest, support }, release => cleanup.push(release)));
  yield;
  if (formed) [meta, identity[CHEST]] = [formed.meta, 1];
  const fatter = adult && (yield* applyBodyFat({ root, bones, meshes }, meta, identity, r, years, release => cleanup.push(release)));
  yield;
  if (fatter) [meta, identity[BODY_FAT]] = [fatter, 1];
  const footed = adult && (yield* applyFeet({ root, bones, meshes }, meta, identity, r.feet, release => cleanup.push(release)));
  yield;
  if (footed) [meta, identity[FEET]] = [footed, 1];
  const stooped = yield* applyStance({ root, bones, meshes }, meta, identity, years, release => cleanup.push(release));
  if (stooped) [meta, identity[STANCE]] = [stooped, 1];
  const carrying = yield* applyPregnancy({ root, bones, meshes }, meta, identity, pregnancy, release => cleanup.push(release), formed);
  if (carrying) [meta, identity[PREGNANT]] = [carrying, 1];
  const swollen = yield* applySwelling({ root, bones, meshes }, meta, identity, swelling, release => cleanup.push(release));
  if (swollen) [meta, identity[SWELLING]] = [swollen, 1];
  const shaped = yield* applyProportions({ root, bones, meshes }, meta, identity, r.proportions, asymmetry, release => cleanup.push(release));
  yield;
  if (shaped) [meta, identity[PROPORTIONS]] = [shaped, 1];
  const joints = meshes[0]?.skeleton, skeleton = rebind({ root, bones, meshes }, meta.jointOffsets, identity);
  cleanup.push(() => skeleton.dispose());
  setPregnancy(skeleton, pregnancy);
  setWeights(meshes, { ...identity, ...resting });

  const stature = Object.entries(identity).reduce((sum, [name, w]) => sum + w * (meta.statureOffsets[name] ?? 0), meta.nativeHeight);
  const scale = requestedHeight ? requestedHeight / stature : 1;
  const figure = { root, bones, skeleton, lod, meta, level, detail, atLeast: (part, name) => reaches(detail, part, name), recipe: r, skinHex: drawn, years, pregnancy, swelling, hairLoss: loss, nativeHeight: stature, reshape: [], finer: [], plugins: new Map(), state: null, get disposed() { return disposed; } };
  const clothes = new Set(), motion = registerMotion(figure, clothes);
  const jointShift = name => Object.entries(meta.jointOffsets).reduce((sum, [target, offsets]) =>
    offsets[name] && identity[target] ? sum.addScaledVector(new Vector3().fromArray(offsets[name]), identity[target]) : sum, new Vector3());
  figure.socket = createSockets(figure, identity);
  if (adult) figure.chest = createChest(figure, scene, { ...chest, volume: formed?.volume, moved() { for (const hook of installed) hook.follow?.(); } }, release => cleanup.push(release));
  // A hook that brings clothes takes up the pose before the others.
  const installed = [];
  const garments = () => lod.flat().filter(mesh => mesh.material.name?.startsWith('Garment_')).length;
  let shown = detail.body === 'coarse' ? 1 : 0, disposed = false, refinement, mouth;

  function show(level) {
    for (const mesh of new Set(lod.flat())) mesh.visible = lod[level].includes(mesh);
    for (const hook of installed) hook.setLOD?.(level, shown);
  }
  figure.setLOD = level => {
    if (!lod[level]) throw new RangeError('Unknown LOD ' + level);
    if (level === shown) return;
    shown = level;
    show(level);
    if (!still) motion.show(level);
  };
  // With joints alone, clothes and what is worn over them settle once, on the
  // standing figure, and move with its joints from there.
  let still = false, posing, ground;
  const spent = [];
  // Take up a pose, or whatever else lays the clothes. Workers solve their folds
  // for a figure in the making, unless somebody waits for it.
  const settled = laying => hurried() ? laying() : motion.first(laying);
  function* lay(level) {
    yield* motion.draping(level);
    yield;
    motion.sleeves(level);
  }
  function* settleOnce() {
    const entry = figure.state?.pose, wanted = figure.level.parts.motion === 'joints';
    if (wanted === still) return;
    // A solver may have moved the joints since the last setPose.
    const joints = [root, ...Object.values(bones)].map(joint => [joint, joint.position.clone(), joint.quaternion.clone(), joint.scale.clone()]);
    const grounded = root.position.y === ground;
    still = false;
    if (wanted) {
      yield* settled(function* () {
        yield* posing({});
        for (const level of [0, 1]) yield* lay(level);
      });
    }
    still = wanted;
    spent.length = 0;
    if (!entry) return;
    yield* posing(entry);
    for (const [joint, position, quaternion, scale] of joints) {
      joint.position.copy(position);
      joint.quaternion.copy(quaternion);
      joint.scale.copy(scale);
    }
    // Other clothes are under a sitter now, so the height of the pose is another one.
    if (grounded) root.position.y = ground;
    root.updateMatrixWorld(true);
  }
  // Move to a cheaper level and back, without building anything again.
  figure.setLevel = (next = level) => {
    figure.level = next === level ? level : replan(next, figure, level);
    finish(settleOnce());
    figure.setLOD(figure.level.parts.body === 'coarse' ? 1 : 0);
    return figure.level;
  };
  figure.cost = () => costOf(figure, spent);
  figure.refinePaused = () => {
    if (disposed || shown !== 0 || !refinement) return false;
    root.updateMatrixWorld(true);
    refinement.refine();
    return true;
  };
  function expressionFrame(entry) {
    const frame = { ...resting };
    // A played expression goes on top of the one the person has at rest.
    for (const [name, value] of Object.entries(entry.morphs ?? {})) {
      if (!allowed.expression.has(name)) throw new RangeError('Not an expression target: ' + name);
      frame[name] += (1 - frame[name]) * weight(name, value);
    }
    // A wink on top of a blink must not push the lid past closed.
    for (const name of ['blink_l', 'blink_r']) if (frame[name]) frame[name] = Math.min(frame[name], 1 - (frame.blink ?? 0));
    return pullSmile(frame, asymmetry?.smile ?? 0);
  }
  const shapeMouth = entry => {
    const frame = expressionFrame(entry);
    return mouth ? mouth.pose(frame, entry.tongue, entry.mouth) : frame;
  };
  // For whoever turns the joints after a pose, as between two clips.
  figure.followJoints = () => {
    let moved = false;
    for (const hook of installed) if (hook.posed?.()) moved = true;
    // What lies on the skin comes along.
    if (moved) for (const hook of installed) hook.follow?.();
  };
  figure.updateControls = entry => {
    // Take back the still's own corrections before the lips move.
    refinement?.update();
    dents.get(figure)?.lift();
    const frame = shapeMouth(entry);
    if (!still) motion.restore();
    setWeights(meshes, frame);
    const state = Object.assign({}, ...installed.map(hook => still && hook.drape ? null : hook.update?.(entry)));
    // Pieces of skin take over what the others gave to the body.
    for (const hook of installed) hook.match?.();
    return state;
  };
  figure.dispose = () => {
    if (disposed) return;
    disposed = true;
    motion.dispose();
    root.removeFromParent();
    for (const hook of installed.reverse()) hook.dispose?.();
    for (const release of cleanup.reverse()) release();
  };

  let done = false;
  try {
    const patches = askPatches(all.filter(plugin => plugin.skin), { figure, recipe: r, meta });
    const surface = yield* installSkin(figure, { traits, identity, years, patches, sore: soreNails(r.nails, skinTraits({}, person).seed), paint: tone => all.flatMap(plugin => plugin.paint?.({ figure, recipe: r, tone }) ?? []) });
    yield;
    if (surface) {
      figure.skin = surface;
      installed.push(surface);
    }
    const optics = yield* installOptics(figure, r);
    // Clothes and finer skin copy the body from here on, and must not take lids along that have moved.
    optics.restore();
    yield;
    const nails = yield* installNails(figure, r.nails);
    installed.push(optics, nails);
    // Nobody sees toenails in a shoe.
    const shod = [r.wardrobe ?? []].flat().some(part => library.wardrobe.get(part.id ?? part).slots.includes('feet'));
    const toenails = r.toenails && !shod ? yield* installToenails(figure, r) : {};
    if (toenails.mesh) installed.push(toenails);
    const hips = fatter && (yield* followHips(figure, release => cleanup.push(release)));
    if (hips) installed.push(hips);
    // Refresh a posed skeleton without resetting its limbs or cloth. Start
    // from absolute expressions so repeated downward gaze cannot stack.
    figure.updateOptics = (entry, gaze = pose.look(entry).gaze) => {
      dents.get(figure)?.lift();
      const frame = shapeMouth(entry);
      const state = optics.update(entry);
      setWeights(meshes, frame);
      optics.afterPose({ gaze });
      for (const hook of installed) hook.follow?.();
      dents.get(figure)?.press();
      return state;
    };
    // Hair and accessories sit on the finished skin, clothes on the plain one.
    const skin = lod[0].find(object => object.material.name === asset.materials.skin);
    let refined = false;
    // Plugins shape the skin of this one figure, at every level, before anything
    // is laid on it: each function in `figure.reshape` takes one mesh.
    const reshape = function* () {
      if (Object.freeze(figure.reshape).length) for (const mesh of new Set(lod.flat())) if (mesh.material.name === asset.materials.skin) {
        if (mesh !== skin || !reaches(detail, 'body', 'round') && !nails.seats && !toenails.seats) ownPoints(mesh, release => cleanup.push(release));
        for (const change of figure.reshape) yield* change(mesh);
      }
    };
    // Plugins may ask for finer skin: `edges(base)` picks the edges to divide, like
    // those of the knuckles, the rounds in `again` pick some of what that leaves, and
    // `shape(mesh)` moves the points once they are there.
    const refine = function* () {
      if (refined) return;
      refined = true;
      installed.push(yield* installHandRelief(figure));
      yield;
      // The resting base decides where the skin is divided, so that every
      // recipe has the same vertices.
      const base = { geometry: skin.geometry, bindMatrix: skin.bindMatrix, skeleton: joints };
      const asked = [knuckleEdges(base), ...nails.seats ? [yield* nailEdges(base)] : [], ...figure.finer.map(({ edges }) => edges(base)), ...edgesAsked(all, base, figure)], ends = toenails.seats ? [yield* nailEdges(base, toenailSeats(base))] : [];
      // The round ends of toes take one pass more than hands.
      const also = (attributes, pass) => {
        const each = (pass < 2 ? [...asked, ...ends] : ends).map(ask => ask(attributes));
        return (a, b) => each.some(ask => ask(a, b));
      };
      const shape = function* () {
        yield* seatNails(skin, toenails.seats ? [...nails.seats ?? [], ...toenails.seats] : nails.seats);
        yield;
        if (nails.seats) yield* raiseKnuckles(skin, 1 - .9 * (swelling?.hands ?? 0));
        yield;
      };
      const hand = onHand(base), toe = toenails.seats && onToeEnds(base);
      const last = figure.finer.filter(({ again }) => again).map(({ again }) => again.map(round => round(base)));
      const more = Array.from({ length: Math.max(0, ...last.map(rounds => rounds.length)) }, (_, k) => attributes => {
        const each = last.flatMap(rounds => rounds[k]?.(attributes) ?? []);
        return (a, b) => each.some(ask => ask(a, b));
      });
      const divide = (all, often) => refineSkin(skin, meta.eyes, { all, hands: toe ? i => hand(i) || toe(i) : hand, also, often, more, passes: toe ? 3 : 2 });
      if (reaches(detail, 'body', 'round')) {
        installed.push(refinement = yield* divide(reaches(detail, 'body', 'smooth'), meta.stage === 'adult' && navelEdges(base) || undefined));
        yield;
        refineHandRelief(skin.geometry);
        yield;
        yield* shape();
        if (navel) seatNavel(skin, navel, { fat: Math.max(0, Math.min(1, .75 * (identity.weight ?? 0) + .35 * (identity.body_fat_soft ?? 0))), slack: years ? Math.min(1, years.sag) : 0, seed: traits.seed, colour: drawn });
        for (const { shape } of figure.finer) {
          shape(skin);
          yield;
        }
      } else if (nails.seats || toenails.seats) {
        // Shape the fine skin and keep what its own vertices do, so that
        // hands are the same at every level.
        const fine = yield* divide(false);
        yield* shape();
        const { attributes: { position, normal }, userData: { fullPosition, reshaped } } = skin.geometry;
        fine.dispose();
        ownPoints(skin, release => cleanup.push(release));
        const { geometry } = skin, own = new Map([...reshaped].filter(([i]) => i < geometry.attributes.position.count));
        for (const i of own.keys()) {
          geometry.attributes.position.copyAt(i, position, i);
          geometry.attributes.normal.copyAt(i, normal, i);
          if (geometry.userData.fullPosition && fullPosition) geometry.userData.fullPosition.copyAt(i, fullPosition, i);
        }
        geometry.userData.reshaped = own;
      }
      yield* reshape();
    };
    const held = createHeld(figure);
    for (const plugin of all) {
      if (/^(hair|accessories)\//.test(plugin.id)) yield* refine();
      yield;
      const worn = garments(), hook = (yield* made(plugin.install?.({
        figure, recipe: r, meta, sewn,
        addMesh: (mesh, options) => attachMesh(figure, mesh, options, jointShift),
        own(resource) {
          cleanup.push(() => resource.dispose());
          return resource;
        },
      }))) ?? {};
      installed.push(hook);
      if (garments() > worn) {
        clothes.add(hook);
        for (const mesh of lod.flat()) if (mesh.material.name?.startsWith('Garment_')) mesh.userData.garment ??= plugin.id;
      }
      figure.plugins.set(plugin.id, hook);
    }
    installed.push(held);
    yield;
    yield* refine();
    yield;
    // Last, because it moves the lips of the meshes as they will be drawn.
    mouth = yield* createMouth(figure);
    if (mouth) {
      figure.mouth = mouth.state;
      installed.push({ dispose: mouth.dispose });
    }
    yield;
    // While the figure is put together, its hands take shape once the joints are set.
    const shapeHands = refinement || nails.seats ? yield* roundHands(figure, skin, () => done) : () => [];
    yield;
    for (const mesh of lod.flat()) if (mesh.material.name === asset.materials.skin) {
      delete mesh.geometry.attributes[CLOTHED];
      shareMorphs(mesh, release => cleanup.push(release));
      yield;
    }
    for (const mesh of lod.flat()) [mesh.material].flat().forEach(lightInside);
    show(0);
    // Longer legs lift the hips of an ungrounded figure instead of sinking its feet.
    const hipHeight = shaped && contract.pose.referenceHipHeight * (stature - meta.statureOffsets[PROPORTIONS]) / contract.pose.referenceHeight
      + meta.jointOffsets[PROPORTIONS].thigh_l[1];
    if (r.restingHands !== undefined) setRestingHands(figure.skeleton, finite(r.restingHands, 'restingHands'));
    const others = installed.filter(hook => !clothes.has(hook) && hook !== optics);
    const pose = createPoseBridge(figure, { ...fit, heightScale: r.heightScale * scale, hipHeight, headTilt: asymmetry?.head }, yield* restingHands(figure));
    // Aim the eyes of a posed figure and leave the rest as it is.
    figure.look = pose.look;
    posing = function* (entry) {
      const start = performance.now();
      figure.chest?.clear();
      // Contact is always measured on LOD0, whichever level is on display.
      if (shown) show(0);
      try {
        figure.state = motion.quietly(() => pose(entry));
        figure.entry = entry;
        ground = root.position.y;
        figure.followJoints();
        yield;
        if (!done) yield* shapeHands();
        if (still) {
          pose.settleArms(() => {});
          motion.reach(entry.pockets, true);
          for (const hook of installed) if (!clothes.has(hook) && !hook.contact) yield* made(hook.afterPose?.(figure.state, entry));
          restHanging(figure);
          return figure.state;
        }
        motion.quietly(() => {
          motion.pose(figure.state.pose);
          for (const hook of clothes) hook.afterPose?.(figure.state, entry);
        });
        yield;
        // What is worn over the clothes measures the detailed level.
        const read = others.some(hook => hook.afterPose) ? 0 : shown;
        yield* motion.draping(read);
        yield;
        // Free arms come to rest on the settled clothes. The skeleton is final then.
        motion.quietly(() => pose.settleArms(() => read));
        yield;
        for (const level of new Set([read, shown])) {
          yield* lay(level);
          yield;
        }
        for (const hook of [optics, ...others]) if (hook.afterPose) {
          yield* made(hook.afterPose(figure.state, entry));
          yield;
        }
      } finally {
        if (shown) show(shown);
        if (hurried() && spent.push(performance.now() - start) > 5) spent.shift();
      }
      // Hands go into pockets from the finished pose, on the level in view.
      motion.reach(entry.pockets);
      figure.chest?.settle();
      // What hangs loose comes to rest on the final shape.
      restHanging(figure);
      return figure.state;
    };
    figure.setPose = entry => finish(posing(entry));
    yield;
    // Arms are measured against the clothes as they were cut, before anything drapes them.
    yield* calibrate(figure.skeleton);
    yield* settleOnce();
    for (const hook of clothes) yield* hook.fit?.() ?? [];
    for (const hook of installed) yield* hook.ready?.() ?? [];
    yield* settled(() => posing(r.pose ?? {}));
    yield* shapeHands();
    yield;
    motion.guard();
    done = true;
    return figure;
  } finally {
    if (!done) figure.dispose();
  }
}

