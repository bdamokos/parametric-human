// Put a figure together from a decoded base, a recipe and the features of an
// assembler. The core brings the skeleton, the pose, clothes and motion. Whatever
// shapes or draws a part of the body is a feature, which takes its turn in
// the phases below. See docs/modules.md.
import { Color, Vector3 } from 'three';
import { attachMesh } from '../attach.mjs';
import { checkFormat, contract } from '../contract.mjs';
import { detailSettings, faceMaterial, refineSkin, skinMaterial } from '../detail.mjs';
import { CLOTHED } from '../garment.mjs';
import { adultForm, families } from '../families.mjs';
import { ownPoints } from '../geometry.mjs';
import { costOf, reaches, replan } from '../ladder.mjs';
import { finite, positive, resolveGravity } from '../math.mjs';
import { checkFields, checkNeeds, edgesAsked, resolveTargets } from '../plugins.mjs';
import { createPoseBridge, restingHands } from '../pose-bridge.mjs';
import { rebind } from '../rebind.mjs';
import { calibrate } from '../shared/arm-clearance.mjs';
import { registerMotion } from '../shared/cloth.mjs';
import { onHand } from '../shared/fingertips.mjs';
import { markStage } from '../shared/grown.mjs';
import { setRestingHands } from '../shared/hand-library.mjs';
import { createHeld } from '../shared/held.mjs';
import { restHanging } from '../shared/hanging.mjs';
import { lightInside } from '../shared/shader-edit.mjs';
import { shareMorphs } from '../shared/morphs.mjs';
import { dents, faces, rememberFigure } from '../shared/own-geometry.mjs';
import { finish, hurried, hurrying, made } from '../shared/pose-grid.mjs';
import { checkNailForce, expectNames, reflexOf } from '../shared/pose-names.mjs';
import { createSockets } from '../sockets.mjs';

const { asset } = contract;

// What comes first decides what the later steps find, down to the single vertex.
// So the order is fixed here, whatever the order of the features. A step
// that isn't named here comes after the others of its phase.
const ORDER = {
  read: ['chest', 'marks', 'body-fat', 'feet', 'hair-loss', 'ageing', 'pregnancy', 'swelling', 'skin', 'optics', 'mouth', 'navel'],
  shape: ['face', 'age', 'chest', 'body-fat', 'feet', 'postpartum', 'stance', 'pregnancy', 'swelling', 'proportions', 'thighs'],
  surface: ['arms', 'skin', 'optics', 'nails', 'feet', 'body-fat'],
  seat: ['relief', 'nails', 'knuckles', 'navel'],
  finish: ['body-fat', 'mouth', 'hands'],
};

function refuseReflex(entry, stage) {
  const kind = reflexOf(entry);
  if (kind !== undefined && stage !== 'adult') throw new RangeError('The reflex ' + kind + ' is for adult figures only, and this one is a ' + stage);
}

// The steps of a phase as `{ id, run }` in their order. A feature gives one function, or several under names of their own.
function steps(features, phase) {
  const order = ORDER[phase] ?? [], rank = ({ name }) => order.includes(name) ? order.indexOf(name) : order.length;
  return features.flatMap(({ id, [phase]: given }) => !given ? [] : typeof given === 'function' ? [{ id, name: id, run: given }]
    : Object.entries(given).map(([name, run]) => ({ id, name, run }))).sort((a, b) => rank(a) - rank(b));
}

function readAsset(source, kind) {
  const scene = source?.scene ?? source, meta = scene?.userData?.[asset.userDataKey];
  if (kind === 'body' && meta?.stage && meta.stage !== 'adult') throw new TypeError('Expected a decoded parametric human base of an adult, and this one is of kind ' + meta.kind);
  if (!scene?.isObject3D || meta?.kind !== kind) {
    throw new TypeError(kind === 'body' ? 'Expected a decoded parametric human base' : 'Expected a decoded base of kind ' + kind);
  }
  checkFormat(meta);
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

/**
 * Assemble a base of any `kind` step by step. `features` is the frozen list of an
 * assembler, `library` holds the parts a recipe can name, and `form` how the
 * figures of this kind differ from adults.
 */
export function* assembling(kind, source, recipe = {}, { features: installable, library, registry = families, plugins = [], form = adultForm, gravity, ...fit }) {
  expectNames(fit, contract.options, 'the options');
  const { scene, meta: native, sewn } = readAsset(source, kind);
  resolveTargets(native, plugins);
  let r = { family: native.family, variant: native.variant, heightScale: 1, morphs: {}, ...recipe };
  for (const plugin of plugins) r = plugin.recipe?.(r, { meta: native }) ?? r;
  expectNames(r, contract.recipe, 'the recipe');
  checkNailForce({ meta: native, recipe: r }, r.pose);
  const { detail, level } = detailSettings(r, native), mapped = reaches(detail, 'skin', 'mapped');
  const given = r;
  // Explicit weights override the named identity. Resolve stature after fitting.
  r = { ...r, morphs: { ...preset('build', r.build), ...r.morphs } };
  // Whoever writes in the metadata later does not change whose the figure is.
  const { stage } = native, claim = parts => { for (const part of parts) markStage(part, stage); };
  refuseReflex(r.pose ?? {}, stage);
  const adult = stage === 'adult', identity = {}, states = new Map(), cleanup = [];
  if (!adult && gravity !== undefined) throw new RangeError('Configurable gravity is for adult figures');
  const worldGravity = gravity === undefined ? undefined : Object.freeze(resolveGravity(gravity).vector);
  // What the features read and what they tell each other. `use(id)` is what
  // another one has read, or undefined where it isn't there.
  const facts = {
    meta: native, adult, family: native.family, recipe: r, given, identity, form, library, detail, scene,
    years: null, paints: [], living: rgb => rgb, use: id => states.get(id), own: release => void cleanup.push(release),
  };
  const features = installable.filter(feature => Boolean(feature.applies ? feature.applies(facts) : adult)), active = new Set(features.map(({ id }) => id));
  checkFields(r, installable, active, adult);
  for (const { id } of features) states.set(id, {});
  for (const { id, run } of steps(features, 'read')) states.set(id, run(r, facts) ?? states.get(id));
  // Also without the feature that shows it: nobody under age goes on the base of an adult.
  const [youngest, oldest] = contract.ageing.age;
  if (adult && r.age !== undefined && (finite(r.age, 'age') < youngest || r.age > oldest)) throw new RangeError('Expected age from ' + youngest + ' to ' + oldest);
  const requestedHeight = preset('stature', r.stature);
  // Library parts are plugins too. They go on after the caller's own plugins, and what features grow after them.
  const all = [...plugins, ...library.resolve(r), ...features.flatMap(feature => feature.plugins?.(r, facts) ?? [])], allowed = resolveTargets(native, all);
  checkNeeds(all, active);
  for (const { expressions } of features) for (const name of expressions?.(native) ?? []) allowed.expression.add(name);
  library.select?.(r);
  if (!adult && all.some(plugin => plugin.skin)) throw new RangeError('Plugins that paint the skin are for adult figures');
  registry.variant(r.family, r.variant);
  if (registry.get(native.family).stage !== native.stage) throw new RangeError('Wrong stage for ' + native.family);
  if (r.family !== native.family || r.variant !== native.variant) {
    throw new RangeError('Recipe asks for ' + r.family + '/' + r.variant + ' but the base is ' + native.family + '/' + native.variant);
  }
  positive(r.heightScale, 'heightScale');
  const resting = Object.fromEntries([...allowed.expression].map(name => [name, 0]));
  for (const [name, value] of Object.entries(r.morphs)) {
    if (allowed.identity.has(name)) identity[name] = weight(name, value, allowed.signed.has(name));
    else if (allowed.expression.has(name)) resting[name] = weight(name, value);
    else throw new RangeError('Unknown morph ' + name + ' for ' + native.family);
  }
  const skin = r.skinHex && new Color().fromArray(facts.living(color(r.skinHex, 'skinHex').toArray()));
  if (r.irisHex) color(r.irisHex, 'irisHex');

  let drawn;
  const root = scene.clone(), bones = {}, meshes = [], lod = [[], []], remove = [];
  const leave = steps(features, 'leave'), dress = steps(features, 'dress');
  root.name = r.name ?? native.family;
  root.traverse(object => {
    if (object.isBone) bones[object.name] = object;
    if (!object.isSkinnedMesh) return;
    // The loader leaves these out on meshes without targets.
    object.morphTargetDictionary ??= {};
    object.morphTargetInfluences ??= [];
    const mouth = object.material.name === asset.materials.mouth;
    if (!mapped && !mouth && asset.features.includes(object.name.slice(5)) || leave.some(({ id, run }) => run(object, states.get(id)))) {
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
    object.castShadow = object.receiveShadow = true;
    object.frustumCulled = false;
    // A step may put a geometry on the mesh that all figures of the base share.
    const { geometry } = object;
    for (const { id, run } of dress) run(object, material, states.get(id));
    const { geometry: shared } = object;
    if (shared !== geometry) cleanup.push(() => { if (object.geometry === shared) object.geometry = geometry; });
    if (material.transparent && material.map) material.alphaTest = .08;
    if (!mapped) {
      material.map = material.normalMap = material.roughnessMap = material.metalnessMap = null;
      if (body) material.roughness = .65;
    }
    if (body) {
      const reference = native.appearance?.albedoReference ?? 1;
      if (skin) material.color.copy(skin).multiplyScalar(material.map ? 1 / reference : 1);
      else if (!material.map) material.color.multiplyScalar(reference);
      drawn ??= '#' + material.color.clone().multiplyScalar(material.map ? reference : 1).getHexString();
    }
  });
  for (const object of remove) object.removeFromParent();
  claim([root, ...lod.flat()]);
  // The skin as all people of this base have it, before any of them gets a body of their own.
  const { attributes: first, userData: { fullPosition } = {} } = lod[0].find(object => object.material.name === asset.materials.skin)?.geometry ?? {};
  const untouched = first && { position: fullPosition ?? first.position, normal: first.normal };
  yield;
  const parts = { root, bones, meshes, form }, calmed = yield* form.settle?.(parts, facts.meta, identity, facts.own) ?? [];
  yield;
  if (calmed) facts.meta = calmed;
  // Each step moves the body in its bind pose and gives the name of its target and the metadata with that target, or nothing.
  for (const { id, run } of steps(features, 'shape')) {
    const shaped = yield* run(parts, facts, states.get(id));
    yield;
    if (shaped) [facts.meta, identity[shaped[0]]] = [shaped[1], 1];
  }
  const { meta } = facts;
  const joints = meshes[0]?.skeleton, skeleton = rebind(parts, meta.jointOffsets, identity);
  claim([skeleton]);
  cleanup.push(() => skeleton.dispose());
  setWeights(meshes, { ...identity, ...resting });

  const stature = Object.entries(identity).reduce((sum, [name, w]) => sum + w * (meta.statureOffsets[name] ?? 0), meta.nativeHeight);
  const scale = requestedHeight ? requestedHeight / stature : 1;
  facts.stature = stature;
  const figure = {
    root, bones, skeleton, lod, meta, form, level, detail, atLeast: (part, name) => reaches(detail, part, name), recipe: r, features: active, skinHex: drawn,
    years: facts.years, pregnancy: 0, postpartum: null, swelling: null, hairLoss: null, ...Object.assign({}, ...steps(features, 'slots').map(({ id, run }) => run(states.get(id)))),
    nativeHeight: stature, reshape: [], finer: [], plugins: new Map(), state: null, get disposed() { return disposed; },
  };
  if (worldGravity) figure.gravity = worldGravity;
  const clothes = new Set(), motion = registerMotion(figure, clothes);
  const jointShift = name => Object.entries(meta.jointOffsets).reduce((sum, [target, offsets]) =>
    offsets[name] && identity[target] ? sum.addScaledVector(new Vector3().fromArray(offsets[name]), identity[target]) : sum, new Vector3());
  figure.socket = createSockets(figure, identity);
  // A hook that brings clothes takes up the pose before the others.
  const installed = [];
  facts.follow = () => { for (const hook of installed) hook.follow?.(); };
  for (const { id, run } of steps(features, 'rig')) run(figure, facts, states.get(id));
  const garments = () => lod.flat().filter(mesh => mesh.material.name?.startsWith('Garment_')).length;
  let shown = detail.body === 'coarse' ? 1 : 0, disposed = false, refinement, optics;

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
  const settled = laying => {
    motion.prepare();
    return hurried() ? laying() : motion.first(laying);
  };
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
  const uneven = steps(features, 'expression');
  function shapeFace(entry) {
    refuseReflex(entry, stage);
    let frame = { ...resting };
    // A played expression goes on top of the one the person has at rest.
    for (const [name, value] of Object.entries(entry.morphs ?? {})) {
      if (!allowed.expression.has(name)) throw new RangeError('Not an expression target: ' + name);
      frame[name] += (1 - frame[name]) * weight(name, value);
    }
    // A wink on top of a blink must not push the lid past closed.
    for (const name of ['blink_l', 'blink_r']) if (frame[name]) frame[name] = Math.min(frame[name], 1 - (frame.blink ?? 0));
    for (const { id, run } of uneven) frame = run(frame, states.get(id));
    for (const hook of installed) if (hook.express) frame = hook.express(frame, entry, still);
    return frame;
  }
  // For whoever turns the joints after a pose, as between two clips.
  figure.followJoints = () => {
    let moved = false;
    for (const hook of installed) if (hook.posed?.()) moved = true;
    // What lies on the skin comes along.
    if (moved) facts.follow();
  };
  figure.updateControls = entry => {
    checkNailForce(figure, entry);
    // Take back the still's own corrections before the lips move.
    refinement?.update();
    dents.get(figure)?.lift();
    const frame = shapeFace(entry);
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
    Object.assign(facts, { figure, plugins: all, done: () => done });
    for (const { id, run } of steps(features, 'surface')) {
      const hook = yield* run(figure, facts, states.get(id));
      if (hook) installed.push(hook);
      if (id === 'optics') optics = hook;
      yield;
    }
    // Refresh a posed skeleton without resetting its limbs or cloth. Start
    // from absolute expressions so repeated downward gaze cannot stack.
    figure.updateOptics = (entry, gaze = pose.look(entry).gaze) => {
      faces.set(figure, () => figure.updateOptics(entry, gaze));
      dents.get(figure)?.lift();
      const frame = shapeFace(entry);
      const state = optics?.update(entry);
      setWeights(meshes, frame);
      optics?.afterPose({ gaze });
      facts.follow();
      dents.get(figure)?.press();
      return state;
    };
    // Hair and accessories sit on the finished skin, clothes on the plain one.
    const skin = lod[0].find(object => object.material.name === asset.materials.skin), round = reaches(detail, 'body', 'round');
    let refined = false;
    // Plugins may ask for finer skin: `edges(base)` picks the edges to divide, like
    // those of the knuckles, the rounds in `again` pick some of what that leaves, and
    // `shape(mesh)` moves the points once they are there.
    const refine = function* () {
      if (refined) return;
      refined = true;
      for (const { id, run } of steps(features, 'under')) {
        installed.push(yield* run(figure, facts, states.get(id)));
        yield;
      }
      // The untouched base decides where the skin is divided, so that every
      // recipe has the same vertices.
      const base = { geometry: skin.geometry, bindMatrix: skin.bindMatrix, skeleton: joints }, wanted = [];
      for (const { id, run } of steps(features, 'edges')) wanted.push((yield* run(base, facts, states.get(id))) ?? {});
      const picked = name => wanted.flatMap(given => given[name] ?? []);
      const asked = [...picked('edges'), ...figure.finer.map(({ edges }) => edges(base)), ...edgesAsked(all, base, figure)], ends = picked('ends');
      // The round ends of toes take one pass more than hands.
      const also = (attributes, pass) => {
        const each = (pass < 2 ? [...asked, ...ends] : ends).map(ask => ask(attributes));
        return (a, b) => each.some(ask => ask(a, b));
      };
      // Whoever moves the skin of one figure needs a mesh that is its own.
      const always = picked('always').some(Boolean);
      const seat = function* (fine) {
        for (const { id, run } of steps(features, 'seat')) {
          yield* run(skin, facts, states.get(id), fine);
          yield;
        }
      };
      const hands = [onHand(base), ...picked('near')], [often] = picked('often'), [feet] = picked('feet');
      const last = figure.finer.filter(({ again }) => again).map(({ again }) => again.map(round => round(base)));
      const more = Array.from({ length: Math.max(0, ...last.map(rounds => rounds.length)) }, (_, k) => attributes => {
        const each = last.flatMap(rounds => rounds[k]?.(attributes) ?? []);
        return (a, b) => each.some(ask => ask(a, b));
      });
      const divide = (all, often) => refineSkin(skin, meta.eyes, {
        all, hands: i => hands.some(on => on(i)), also, often, more, feet, common: untouched, passes: ends.length || feet ? 3 : 2,
      });
      if (round) {
        installed.push(refinement = yield* divide(reaches(detail, 'body', 'smooth'), often));
        yield;
        yield* seat(true);
        for (const { shape } of figure.finer) {
          shape(skin);
          yield;
        }
      } else if (always) {
        // Shape the fine skin and keep what its own vertices do, so that
        // hands are the same at every level.
        const fine = yield* divide(false);
        yield* seat(false);
        const { attributes: { position, normal }, userData: { fullPosition, reshaped, fingertips } } = skin.geometry;
        fine.dispose();
        ownPoints(skin, facts.own);
        const { geometry } = skin, own = i => i < geometry.attributes.position.count;
        for (const i of new Set([...reshaped.keys(), ...fingertips].filter(own))) {
          geometry.attributes.position.copyAt(i, position, i);
          geometry.attributes.normal.copyAt(i, normal, i);
          if (geometry.userData.fullPosition && fullPosition) geometry.userData.fullPosition.copyAt(i, fullPosition, i);
        }
        geometry.userData.reshaped = new Map([...reshaped].filter(([i]) => own(i)));
      }
      // Plugins shape the skin of this one figure, at every level, before anything
      // is laid on it: each function in `figure.reshape` takes one mesh.
      if (Object.freeze(figure.reshape).length) for (const mesh of new Set(lod.flat())) if (mesh.material.name === asset.materials.skin) {
        if (mesh !== skin || !round && !always) ownPoints(mesh, facts.own);
        for (const change of figure.reshape) yield* change(mesh);
      }
    };
    const held = createHeld(figure);
    for (const plugin of all) {
      if (/^(hair|accessories)\//.test(plugin.id)) yield* refine();
      yield;
      const worn = garments(), changes = figure.finer.length + figure.reshape.length, hook = (yield* made(plugin.install?.({
        figure, recipe: r, meta, sewn,
        addMesh: (mesh, options) => attachMesh(figure, mesh, options, jointShift),
        own(resource) {
          cleanup.push(() => resource.dispose());
          return resource;
        },
      }))) ?? {};
      if (!adult && figure.finer.length + figure.reshape.length > changes) throw new RangeError('Plugin ' + plugin.id + ' shapes the skin, which is for adult figures');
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
    // Last, because it moves the lips of the meshes as they will be drawn. While
    // the figure is put together, its hands take shape once the joints are set.
    const making = [];
    for (const { id, run } of steps(features, 'finish')) {
      const { making: last, ...hook } = (yield* run(figure, facts, states.get(id), !!refinement)) ?? {};
      if (last) making.push(last);
      installed.push(hook);
      yield;
    }
    // No vertex comes or goes from here on.
    for (const { id, run } of steps(features, 'seal')) run(figure, facts, states.get(id));
    const shapeLast = function* () { for (const shape of making) yield* shape(); };
    for (const mesh of lod.flat()) if (mesh.material.name === asset.materials.skin) {
      delete mesh.geometry.attributes[CLOTHED];
      shareMorphs(mesh, facts.own);
      yield;
    }
    for (const mesh of lod.flat()) [mesh.material].flat().forEach(lightInside);
    show(0);
    if (r.restingHands !== undefined) setRestingHands(figure.skeleton, finite(r.restingHands, 'restingHands'));
    const others = installed.filter(hook => !clothes.has(hook) && hook !== optics), stance = Object.assign({}, ...steps(features, 'stand').map(({ id, run }) => run(facts, states.get(id))));
    const fitted = { ...fit, heightScale: r.heightScale * scale, ...stance };
    const pose = createPoseBridge(figure, fitted, yield* restingHands(figure));
    for (const { id, run } of steps(features, 'poseBridge')) run(figure, fitted, states.get(id));
    // Aim the eyes of a posed figure and leave the rest as it is.
    figure.look = pose.look;
    posing = function* (entry) {
      checkNailForce(figure, entry);
      refuseReflex(entry, stage);
      const start = performance.now();
      figure.chest?.clear();
      // Contact is always measured on LOD0, whichever level is on display.
      if (shown) show(0);
      try {
        figure.state = motion.quietly(() => pose(entry));
        figure.entry = entry;
        faces.set(figure, () => figure.updateOptics(entry, figure.state.gaze));
        ground = root.position.y;
        figure.followJoints();
        yield;
        if (!done) yield* shapeLast();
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
        for (const hook of [optics ?? {}, ...others]) if (hook.afterPose) {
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
    // For a planner whose figure nobody else touches meanwhile. Whoever wraps
    // `setPose` hands on steps of their own, or has none.
    figure.setPose.inSteps = entry => hurrying(posing(entry));
    // The joints alone, for whoever looks through many poses. Clothes keep the folds they
    // have, and the fingers their round skin, until they are asked for.
    figure.poseJoints = entry => {
      const was = still, { userData } = skin, { stillness } = userData;
      still = true;
      userData.stillness = Infinity;
      try { return finish(posing(entry)); } finally {
        still = was;
        userData.stillness = stillness;
      }
    };
    yield;
    // Arms are measured against the clothes as they were cut, before anything drapes them.
    yield* calibrate(figure.skeleton);
    yield* settleOnce();
    for (const hook of clothes) yield* hook.fit?.() ?? [];
    for (const hook of installed) yield* hook.ready?.() ?? [];
    yield* settled(() => posing(r.pose ?? {}));
    yield* shapeLast();
    yield;
    motion.guard();
    rememberFigure(figure);
    claim(lod.flat());
    done = true;
    return figure;
  } finally {
    if (!done) figure.dispose();
  }
}
