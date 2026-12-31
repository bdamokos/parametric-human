// What nobody under age gets, on the bases of real figures, and that whoever asks for
// adults alone gets the same adults. The figures need HUMAN_BASES with the bases of
// children, teenagers and babies, and female_base.glb.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { Group, Mesh } from 'three';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';
import { assembleHuman, library } from 'parametric-human';
import { assembleBaby } from 'parametric-human/babies';
import { assembleChild, prepareChild } from 'parametric-human/children';
import { loadBaby, loadChild, loadHuman } from 'parametric-human/node';
import { OBJECTS } from 'parametric-human/props/objects';
import { samplePeople } from 'parametric-human/population';
import { samplePeople as sampleAdults } from '../src/population/adults.mjs';
import { sunburn } from 'parametric-human/sunburn';
import { sweating } from 'parametric-human/sweat';
import { bodyHair } from 'parametric-human/body-hair';
import { earShape } from 'parametric-human/ears';
import { eyeConditions } from 'parametric-human/eyes/conditions';
import { babyHairs } from 'parametric-human/hair/hairline';
import { handDetails } from 'parametric-human/hands/wear';
import { makeup } from 'parametric-human/makeup';
import { braces } from 'parametric-human/mouth/braces';
import { dentition } from 'parametric-human/mouth/dentition';
import { cold } from 'parametric-human/physiology';
import { createFluidMesh, figureOpenings, figureSurface } from 'parametric-human/physiology/fluid-mesh';
import { planReflex, REFLEXES, sampleReflex, withReflex } from 'parametric-human/physiology/reflexes';
import { createChannelMixer, createIdleLife, evaluatePassenger, planFluid, planFootsteps, planPassenger, shiver } from 'parametric-human/solvers';
import { evaluateDriving, fitCarDriver, planDriving } from 'parametric-human/solvers/driving';
import { evaluateGuiding, planGuiding, planHandshake } from 'parametric-human/solvers/encounters';
import { evaluateScooterRide, fitScooterRider, planScooterRide } from 'parametric-human/solvers/scooter';
import { crying } from 'parametric-human/tears';
import { fitOrthotics, orthotics } from 'parametric-human/accessories/orthotics';
import { variety as accessoriesVariety } from 'parametric-human/accessories/variety';
import { createCatch, createJump, createStepDown, createStretch, createThrow } from 'parametric-human/solvers/athletic';
import { evaluateClosePose, planClosePose } from 'parametric-human/solvers/close-pose';
import { planDeskWork } from 'parametric-human/solvers/desk-work';
import { evaluateDoor, planDoor } from 'parametric-human/solvers/doors';
import { planFixture } from 'parametric-human/solvers/fixtures';
import { createFloorPosture, floorToStand, standToFloor } from 'parametric-human/solvers/floor-postures';
import { planGesture } from 'parametric-human/solvers/gestures-physio';
import { planPacketOpening } from 'parametric-human/solvers/packets';
import { planHabit } from 'parametric-human/solvers/habits';
import { planSitting } from 'parametric-human/solvers';
import { planLounging } from 'parametric-human/solvers/lounging';
import { planLying } from 'parametric-human/solvers/lying';
import { createQueueActor, describeQueuer, planClip } from 'parametric-human/solvers/queue';
import { evaluateBalanceRecovery, planBalanceRecovery } from 'parametric-human/solvers/recovery';
import { createTerrainStance, createTerrainWalk } from 'parametric-human/solvers/terrain';
import { adaptive } from 'parametric-human/wardrobe/adaptive';
import { cultural } from 'parametric-human/wardrobe/cultural';
import { wardrobeVariety } from 'parametric-human/wardrobe/variety';
import { world } from 'parametric-human/wardrobe/world';
import { headwraps } from 'parametric-human/accessories/headwear';
import { createContactIndent } from 'parametric-human/solvers/contact-indent';
import { createFootBiomechanics, raiseHeels } from 'parametric-human/solvers/foot-biomechanics';
import { createLandmarkContact } from 'parametric-human/solvers/landmark-contact';
import { createHangingMotion } from '../src/solvers/hanging-motion.mjs';
import { createLean } from '../src/solvers/lean.mjs';
import { planManipulation } from 'parametric-human/solvers/manipulation';
import { createFootwear } from 'parametric-human/wardrobe/footwear';
import { legwear } from 'parametric-human/wardrobe/legwear';
import { createAssembler, defineFeature, definePlugin } from '../src/core/index.mjs';
import { assembling } from '../src/core/assemble.mjs';
import { adultFeatures } from '../src/features/adult.mjs';
import { createLibrary } from '../src/library/create.mjs';
import { childFeatures } from '../src/minors/features.mjs';
import { childForm } from '../src/minors/form.mjs';
import { finish } from '../src/shared/pose-grid.mjs';
import { measureLegLength } from '../src/solvers/footstep-pose.mjs';
import { cutIds } from '../src/population/cuts.mjs';
import { assembleTeenager, drawTeenager, prepareTeenager, teenRecipe } from '../src/teenagers/index.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const folder = process.env.HUMAN_BASES, file = id => join(folder, id + '.glb');
const without = id => !folder ? 'set HUMAN_BASES to the folder with the GLB files' : !existsSync(file(id)) && 'no ' + id + '.glb';
const contract = JSON.parse(readFileSync(new URL('../contract.json', import.meta.url))), { recipe, options } = contract;

// Every field of the recipe of adults, and whether a child or a teenager may have it. A new
// field of adults is refused, and goes to the second list only by a decision.
const forYoung = ['family', 'variant', 'skinHex', 'irisHex', 'pose', 'name', 'hair', 'hairLoss', 'brows', 'swelling', 'stature', 'nails',
  'skin', 'proportions', 'face', 'asymmetry', 'speaking', 'restingHands', 'level', 'pupilSize'];
const forBabies = ['skinHex', 'irisHex', 'level', 'name'];
// A value that an adult could have, so that nothing but the field can be wrong.
const value = { morphs: {}, wardrobe: [], accessories: [], build: 'lean', age: 30, heightScale: 1, pregnancy: 20 };
const refusesTheRest = (assemblers, base, allowed) => {
  for (const assemble of assemblers) {
    for (const field of recipe.filter(name => !allowed.includes(name))) assert.throws(() => assemble(base, { [field]: value[field] ?? true }), { name: 'RangeError', message: new RegExp('^Unknown ' + field + ' in') }, field);
    for (const option of ['plugins', 'library', 'registry']) assert.throws(() => assemble(base, {}, { [option]: [] }), { name: 'RangeError', message: new RegExp('^Unknown ' + option + ' in') }, option);
  }
};
const noMakeup = figure => {
  assert.throws(() => figure.setPose({ makeup: {} }), { name: 'RangeError', message: /^Makeup is for adults/ });
  assert.equal(figure.createPoser, undefined);
  figure.setPose({ expression: {} });
};
const refusesAdultControllers = figure => {
  for (const controller of [planPacketOpening, createContactIndent, createLandmarkContact, createFootwear, createFootBiomechanics]) {
    assert.throws(() => controller(figure), /adult/i, controller.name);
  }
  assert.throws(() => raiseHeels(figure, { l: 12 }), /adult/i);
  for (const garment of Object.values(legwear)) {
    assert.throws(() => garment.install({ figure, recipe: figure.recipe, meta: figure.meta }), /adult/i);
  }
  const pose = { fingerForce: { right: { index: 1 } } }, before = figure.state;
  assert.throws(() => figure.setPose(pose), /Nail force.*adult/i);
  assert.throws(() => figure.updateControls(pose), /Nail force.*adult/i);
  assert.equal(figure.state, before);
};

function refusesOtherFigures(young) {
  const adult = assembleHuman(syntheticHuman(), { level: 'crowd' });
  const indentation = createContactIndent(adult), own = adult.lod[0].find(mesh => mesh.isSkinnedMesh);
  const footprint = { point: [0, 0, 0], normal: [0, 0, 1], radii: [.012, .015], penetration: .003 };
  try {
    for (const layer of young.lod) {
      const clothing = layer.find(mesh => mesh.material.name?.startsWith('Garment_'));
      assert.ok(clothing, 'the test figure is dressed');
      for (const mesh of [clothing, layer.find(mesh => mesh.material.name === 'Human_skin')].filter(Boolean)) {
        const geometry = mesh.geometry;
        assert.throws(() => indentation.apply([{ ...footprint, mesh }]), /own meshes/);
        assert.throws(() => indentation.apply([{ ...footprint, mesh: own, under: [mesh] }]), /own meshes/);
        assert.equal(mesh.geometry, geometry);
      }
    }
    assert.throws(() => createFootwear(adult, { parent: young.root }), /another figure/);
    assert.throws(() => legwear.sheer_tights.install({ figure: young, meta: adult.meta, recipe: adult.recipe }), /adult base/);
  } finally {
    indentation.dispose();
    adult.dispose();
  }
}

// Plugins opt into non-adult stages explicitly; core still forbids skin and mesh changes on minors.
const refusesPlugins = (kind, base) => {
  const { stage, variant } = base.scene.userData[contract.asset.userDataKey], registry = { variant: () => variant, get: () => ({ stage }) };
  const touched = () => assert.fail('A refused plugin hook ran on a ' + stage + ' base');
  const common = { library: createLibrary(), registry, form: childForm };
  const blocked = [
    definePlugin({ id: 'default-adult', recipe: touched, paint: touched, install: touched }),
    { id: 'without-stages', targets: { identity: [], signed: [], expression: [] }, recipe: touched, install: touched },
  ];
  for (const plugin of blocked) {
    for (const features of [childFeatures, adultFeatures]) assert.throws(() => finish(assembling(kind, base, {}, { ...common, features, plugins: [plugin] })), { name: 'RangeError', message: /adult|stages/ }, plugin.id);
    assert.throws(() => createAssembler({ features: adultFeatures, plugins: [plugin] }).assemble(base), { name: 'TypeError', message: /of an adult/ }, plugin.id);
  }
  let seen = 0;
  const optedIn = definePlugin({ id: 'child-ok', stages: ['adult', 'child'], recipe: r => (seen++, r), install: () => void seen++ });
  if (stage === 'child') {
    const figure = finish(assembling(kind, base, { level: 'crowd' }, { ...common, features: childFeatures, plugins: [optedIn] }));
    assert.equal(seen, 2);
    figure.dispose();
  } else {
    assert.throws(() => finish(assembling(kind, base, {}, { ...common, features: childFeatures, plugins: [definePlugin({ id: 'child-only', stages: ['adult', 'child'], recipe: touched, paint: touched, install: touched })] })), { name: 'RangeError', message: /adult, child.*baby/ });
  }
  const forbidden = [
    definePlugin({ id: 'patches', stages: ['adult', 'child', 'baby'], recipe: touched, skin: () => [] }),
    definePlugin({ id: 'finer', stages: ['adult', 'child', 'baby'], recipe: touched, refineEdges: () => null }),
    definePlugin({ id: 'reshape', stages: ['adult', 'child', 'baby'], install({ figure }) { figure.reshape.push(function* () {}); } }),
    definePlugin({ id: 'pits', stages: ['adult', 'child', 'baby'], install({ figure }) { figure.finer.push({ edges: () => () => () => false, shape() {} }); } }),
  ];
  for (const plugin of forbidden) {
    assert.throws(() => finish(assembling(kind, base, { level: 'crowd' }, { ...common, features: childFeatures, plugins: [plugin] })), { name: 'RangeError', message: /adult/ }, plugin.id);
  }
};
// And features opt into minors explicitly: adult features refuse their fields and custom defaults stay inactive.
const refusesFeatures = (kind, base) => {
  const { stage, variant } = base.scene.userData[contract.asset.userDataKey], registry = { variant: () => variant, get: () => ({ stage }) };
  const common = { library: createLibrary(), registry, form: childForm };
  const adults = { ageing: {}, chest: {}, underlayer: 'none', asymmetry: { chest: .5 }, bodyFat: {}, glutes: {}, feet: {}, toenails: {}, navel: {}, pregnancy: 20, postpartum: { weeks: 4 }, bodyHair: {}, shaving: {}, skin: { cellulite: .5 } };
  for (const [field, given] of [...Object.entries(adults), ...['healed_self_harm_scars', 'bruise', 'scrape', 'cut'].map(id => ['skin', { marks: [{ id }] }]), ['skin', { tattoos: [{ art: 'rose' }] }]]) {
    assert.throws(() => finish(assembling(kind, base, { [field]: given }, { ...common, features: adultFeatures })), { name: 'RangeError', message: /adult/i }, field);
  }
  const touched = () => assert.fail('A default adult-only feature ran on a ' + stage + ' base');
  const adultDefault = defineFeature({ id: 'custom-adult', fields: ['navel'], read: touched, surface: touched });
  assert.throws(() => finish(assembling(kind, base, { navel: { depth: .5 } }, { ...common, features: [adultDefault] })), { name: 'RangeError', message: /adult/i });
  let ran = 0;
  const optedIn = defineFeature({ id: 'custom-young', applies: () => true, read() { ran++; } });
  const figure = finish(assembling(kind, base, { level: 'crowd' }, { ...common, features: [adultDefault, optedIn] }));
  assert.equal(ran, 1);
  assert.ok(!figure.features.has('custom-adult') && figure.features.has('custom-young'));
  figure.dispose();
};

// Water, blood and reflexes, on whatever a caller can take hold of.
const refusal = { name: 'RangeError', message: /adult figures only/ };
const drop = () => createFluidMesh(planFluid({ fluid: 'water', at: [0, 1, 0], speed: 1, duration: .05, settle: .1 }));
const retching = planReflex('vomit', { strength: 1 }), sick = retching.bursts[0].t + .05;
// What a renderer asks of each mesh before it draws it.
const drawn = object => object.traverse(mesh => mesh.isMesh && mesh.material.onBeforeRender(null, null, null, mesh.geometry, mesh, null));
const posing = figure => ({ ...figure, meta: { ...figure.meta, stage: 'adult' } });
const refusesFluids = (figure, base) => {
  assert.throws(() => figureOpenings(figure), refusal);
  assert.throws(() => figureSurface(figure), refusal);
  // Posing as an adult, as a mesh by itself, and as one whose owner nobody knows.
  assert.throws(() => figureSurface(posing(figure)), refusal);
  const loaded = [];
  base.scene.traverse(object => object.isMesh && loaded.push(object));
  for (const mesh of [...new Set(figure.lod.flat())].flatMap(mesh => [mesh, mesh.clone()]).concat(loaded)) assert.throws(() => figureSurface(mesh), refusal, mesh.name);
  for (const part of [figure.root, figure.bones.head, figure.root.clone(), cloneSkeleton(figure.root), base.scene]) {
    const { object, update, dispose } = drop(), [mesh] = object.children, group = new Group();
    update(0);
    // Put on after the last update: by itself, one mesh of it, a copy, and in a group that is only then hung on somebody.
    for (const piece of [object, mesh]) {
      assert.throws(() => part.add(piece), refusal);
      assert.equal(piece.parent, null);
    }
    for (const piece of [object.add(mesh), object.clone()]) {
      group.add(piece);
      drawn(group);
      part.add(group);
      assert.throws(() => drawn(group), refusal);
      group.removeFromParent().remove(piece);
    }
    group.add(object);
    part.add(group);
    assert.throws(() => update(0), refusal);
    group.removeFromParent();
    dispose();
  }
};
const layered = (ill, mode, channels) => {
  const mixer = createChannelMixer({ layers: { ill: { mode } } });
  mixer.claim('ill', { channels, at: 0, fadeIn: 1 });
  return mixer.mix(.5, { morphs: { blink: .1 } }, { ill });
};
// What comes out of everything that puts poses together, with a reflex in one of them.
const mixed = ill => [
  ...['replace', 'add'].map(mode => layered(ill, mode, ['face', 'head', 'spine'])),
  createChannelMixer({ layers: { calm: {} } }).mix(0, ill),
  createIdleLife({ seed: 3 }).sample(1, { pose: ill }).pose,
  createIdleLife({ seed: 3 }).sample(1, { face: { expressions: ill.morphs } }).pose,
  shiver(ill, 1),
];
let gestured;
const gestures = () => gestured ??= ['yawn', 'cough', 'sneeze', 'stretch'].map(kind => {
  const plan = planGesture(assembleHuman(syntheticHuman(), { level: 'crowd' }), { kind, ...kind !== 'stretch' && { cover: false } });
  return { kind, pose: plan.pose(.5 * plan.duration) };
});
const refusesReflexes = figure => {
  const refusal = { name: 'RangeError', message: /^The reflex \w+ is for adult figures only/ };
  for (const kind of Object.keys(REFLEXES)) {
    const plan = planReflex(kind), at = plan.start + .4 * plan.duration, pose = withReflex({}, plan, at), { morphs, joints } = sampleReflex(plan, at);
    for (const entry of [pose, { ...pose }, structuredClone(pose), JSON.parse(JSON.stringify(pose)), { ...pose, gaze: { yaw: 5 } }, { morphs: pose.morphs }, { joints: pose.joints }, { morphs }, { joints }, { morphs: { ...morphs, blink: 0 } }, ...mixed(pose), ...mixed({ morphs, joints })]) assert.throws(() => figure.setPose(entry), refusal, kind);
    // Before it begins, after its end and in a layer that has the legs alone there is nothing to refuse.
    figure.setPose({ morphs: layered(pose, 'replace', ['legs']).morphs });
    for (const t of [plan.start, plan.end, plan.end + 1]) figure.setPose({ morphs: withReflex({}, plan, t).morphs });
    assert.throws(() => figure.updateControls(pose), refusal, kind);
    assert.throws(() => figure.updateOptics(pose), refusal, kind);
  }
  // What an adult's yawn or sneeze returns, whole or in parts.
  for (const { kind, pose, pose: { fingers, ...rest } } of gestures()) for (const entry of [pose, JSON.parse(JSON.stringify(pose)), { morphs: pose.morphs }, { joints: pose.joints }, ...mixed(rest)]) {
    const before = figure.skeleton.bones.map(({ quaternion, position }) => [...quaternion.toArray(), ...position.toArray()]);
    assert.throws(() => figure.setPose(entry), refusal, kind);
    assert.deepEqual(figure.skeleton.bones.map(({ quaternion, position }) => [...quaternion.toArray(), ...position.toArray()]), before, kind + ' moved the figure');
  }
  const { morphs, joints } = sampleReflex(retching, sick);
  for (const pose of [{ morphs }, { joints }]) assert.throws(() => planManipulation(figure, OBJECTS.lever, { pose }), refusal);
  figure.setPose({ morphs: { blink: .5 } });
};

// An adult with a drive, a ride and a walk of their own. Nobody else takes over their place in them.
let adults;
const grown = () => adults ??= loadHuman(file('female_base')).then(base => {
  const [adult, friend] = [1, 2].map(() => assembleHuman(base, { level: 'crowd' })), driver = fitCarDriver(adult), rider = fitScooterRider(adult);
  const drive = planDriving(driver, { duration: 1 }), ride = planScooterRide(rider, { duration: 1 }), walk = planGuiding(adult, friend, { points });
  return { adult, friend, driver, rider, drive, ride, walk };
});
const points = [{ x: 0, z: 0 }, { x: 0, z: 4 }];
const refusesTasks = async figure => {
  const { adult, friend, driver, rider, drive, ride, walk } = await grown(), says = posing(figure);
  // What else a copy may borrow from an adult: the root, the skeleton or the meshes, but not all of them.
  const borrowed = [{ root: adult.root }, { skeleton: adult.skeleton }, { lod: adult.lod }].map(part => ({ ...says, ...part }));
  const nobody = { ...says, root: new Group(), skeleton: {}, lod: [] };
  for (const human of [figure, says, ...borrowed, nobody]) {
    for (const task of [fitCarDriver, fitScooterRider]) assert.throws(() => task(human), refusal, task.name);
    for (const pair of [[human, adult], [adult, human]]) {
      assert.throws(() => planHandshake(...pair), refusal);
      assert.throws(() => planGuiding(...pair, { points }), refusal);
    }
    for (const begin of [createLean, createFloorPosture, createTerrainStance, createHangingMotion, createLandmarkContact, planLying, planLounging, planClosePose.bind(null, adult)]) assert.throws(() => begin(human), /adult/, begin.name);
    driver.human = rider.human = walk.follow.human = human;
    assert.throws(() => evaluateDriving(driver, drive, .5), refusal);
    assert.throws(() => evaluateScooterRide(rider, ride, .5), refusal);
    assert.throws(() => evaluateGuiding(walk, .5), refusal);
    // With nobody but adults it goes on.
    driver.human = rider.human = adult;
    walk.follow.human = friend;
    evaluateDriving(driver, drive, .5);
    evaluateScooterRide(rider, ride, .5);
    evaluateGuiding(walk, .5);
  }
  if (figure.meta.stage === 'baby') return;
  // They wait at a kerb and sway in a tram, but nobody makes them stumble.
  const { skeleton } = figure, route = planFootsteps({ skeleton, targetPos: { x: 0, z: 5 }, ...figure.meta.stage === 'child' && { profile: 'child' } }), losing = [{ type: 'trip', at: 1.5 }], waiting = [{ type: 'wait', at: 1.5, seconds: 1 }];
  assert.throws(() => planBalanceRecovery({ skeleton, route, events: losing }), refusal);
  const waits = planBalanceRecovery({ skeleton, route, events: waiting });
  evaluateBalanceRecovery(skeleton, waits, 2.5);
  assert.throws(() => evaluateBalanceRecovery(skeleton, { ...waits, events: losing }, 2.5), refusal);
  const tram = size => ({ duration: 3, at: t => ({ z: t > 1 && t < 1.6 ? size : 0 }) });
  // The smallest are too light for the planner in any ride.
  const small = measureLegLength(skeleton) < .55;
  assert.throws(() => planPassenger({ human: figure, hold: null, motion: tram(3.5) }), small ? RangeError : refusal);
  if (!small) assert.equal(planPassenger({ human: figure, hold: null, motion: tram(.2) }).steps.length, 0);
};
// Last of all, on the figure itself and on its base.
const refusesAfterwards = figure => {
  const { meta } = figure, { stage } = meta;
  figure.meta = Object.assign(meta, { stage: 'adult' });
  try {
    figure.root.userData[contract.asset.userDataKey].stage = 'adult';
    assert.throws(() => fitCarDriver(figure), refusal);
    assert.throws(() => figure.setPose({ fingerForce: { right: { index: 1 } } }), /Nail force.*adult/i);
    assert.throws(() => figure.setPose(withReflex({}, retching, sick)), refusal);
    assert.throws(() => figure.root.clone().add(drop().object), refusal);
  } finally {
    meta.stage = stage;
  }
};

test('definePlugin and defineFeature opt into minors explicitly, and built-in adult plugins default to adult only', () => {
  const plain = definePlugin({ id: 'plain' }), withChild = definePlugin({ id: 'with-child', stages: ['adult', 'child'] });
  assert.deepEqual(plain.stages, ['adult']);
  assert.ok(Object.isFrozen(plain.stages));
  assert.deepEqual(withChild.stages, ['adult', 'child']);
  assert.ok(Object.isFrozen(withChild.stages));
  for (const bad of [null, 'child', 123, {}]) assert.throws(() => definePlugin({ id: 'x', stages: bad }), TypeError, String(bad));
  for (const bad of [[], ['teenager'], ['adult', 'other'], [1]]) assert.throws(() => definePlugin({ id: 'x', stages: bad }), RangeError, JSON.stringify(bad));
  assert.throws(() => defineFeature({ id: 'x', applies: true }), TypeError);
  const feature = defineFeature({ id: 'x', fields: ['navel'] });
  assert.equal(feature.applies({ adult: false }), false);
  assert.equal(feature.applies({ adult: true }), true);
  // Every built-in adult plugin and adult library part defaults to stages: ['adult'].
  const builtIn = [
    cold(), makeup(), makeup({ mascara: true }), dentition({}), braces({}), eyeConditions({ bloodshot: .5 }),
    crying(), earShape({ size: .5 }), earShape({ stretched: { l: 8 } }), handDetails({ calluses: .5 }),
    babyHairs(), sweating(), sunburn(), bodyHair({ bodyHair: { legs: .5 } }),
    ...library.resolve({ wardrobe: ['basic_top'], hair: 'short', accessories: ['stud'] }),
  ];
  for (const plugin of builtIn) assert.deepEqual(plugin.stages, ['adult'], plugin.id);
  assert.throws(() => earShape({ stretched: { l: 8 } }).install({ figure: { meta: { stage: 'adult' }, recipe: { age: 17 } } }), /18/);
});

test('the fields that the young may have are all fields of adults', () => {
  assert.deepEqual([...forYoung, ...forBabies].filter(name => !recipe.includes(name)), []);
  assert.ok(['plugins', 'library', 'registry'].every(name => options.includes(name)));
});

// Every guard has to run before a planner poses a figure or a part reads its
// sockets, skin, garment layers or hair. The stubs have no drawable geometry.
for (const stage of ['child', 'teenager', 'baby']) test('adult pose and fitting entry points refuse ' + stage + ' before touching the figure', () => {
  const refusal = /adult/i;
  const touched = () => assert.fail('The entry point touched the figure before checking its stage');
  const figure = { meta: { stage }, skeleton: {}, setPose: touched, socket: touched };
  const other = { ...figure, meta: { stage: 'adult' } };
  const person = { stage };
  const solvers = [
    createCatch, createJump, createStepDown, createStretch, createThrow,
    createTerrainStance, createTerrainWalk,
    createFloorPosture, floorToStand, standToFloor,
    describeQueuer, createQueueActor, fitOrthotics,
  ];
  for (const solve of solvers) assert.throws(() => solve(figure), refusal, solve.name);
  const configured = [
    [planDeskWork, { task: 'reading', desk: { height: .75, edge: .3 } }, { task: 'drawing' }, /Expected typing, mouse, reading/],
    [planDoor, {}, { hand: 'middle' }, /Expected hand/],
    [planFixture, { fixture: 'basin' }, { fixture: 'bench' }, /Unknown fixture/],
    [planGesture, { kind: 'yawn', pose: touched }, { kind: 'rest' }, /Unknown gesture/],
    [planHabit, { habit: 'glasses_push' }, { habit: 'rest' }, /Unknown habit/],
    [planLounging, {}, { side: 'up' }, /Unknown side/],
    [planLying, {}, { way: 'upside' }, /Expected supine/],
  ];
  for (const [solve, given, wrong, message] of configured) {
    assert.throws(() => solve(figure, wrong), message, solve.name);
    assert.throws(() => solve(figure, given), refusal, solve.name);
  }
  assert.throws(() => planClosePose(figure, other), refusal);
  assert.throws(() => planClosePose(other, figure), refusal);
  assert.throws(() => planClosePose(figure, other, { kind: 'rest' }), /Unknown kind/);
  assert.throws(() => evaluateClosePose({ track: [], people: [{ human: figure }] }, 0), refusal);
  assert.throws(() => evaluateDoor(figure, { own: { skeleton: figure.skeleton } }, 0), refusal);
  assert.throws(() => planClip({ people: [{ person }, { person: {} }] }, { front: 0, behind: 1 }), refusal);

  const parts = { ...orthotics.accessories, ...accessoriesVariety, ...headwraps, ...adaptive, ...cultural, ...world, ...wardrobeVariety };
  const fitting = { figure, options: {}, own: touched, addMesh: touched };
  for (const [id, part] of Object.entries(parts)) assert.throws(() => finish(part.install(fitting)), refusal, id);
  assert.throws(() => finish(library.wardrobe.get('peacoat').install({ ...fitting, options: { open: true } })), refusal);
});

for (const id of ['child_07', 'child_15_female', 'child_17_male']) test('nothing of adults goes on ' + id, { skip: without(id) }, async t => {
  const base = await loadChild(file(id)), teenager = id !== 'child_07', assemblers = teenager ? [assembleChild, assembleTeenager] : [assembleChild];
  refusesPlugins('child', base);
  refusesFeatures('child', base);
  refusesTheRest(assemblers, base, forYoung);
  await assert.rejects((teenager ? prepareTeenager : prepareChild)(base, { bodyHair: 1 }), RangeError);
  if (!teenager) assert.throws(() => assembleTeenager(base), { name: 'RangeError', message: /parametric-human\/children/ });
  else assert.throws(() => assembleTeenager(base, { lostTooth: 'left' }), RangeError);
  // Hands and feet swell at any age, and allowlisted hair and headwear opt in cleanly.
  const figure = assemblers.at(-1)(base, { level: 'crowd', hair: 'textured_crop', headwear: 'beanie', swelling: { hands: .5 } });
  assert.ok(figure.plugins.has('hair/textured_crop') && figure.plugins.has('accessories/beanie@head'));
  noMakeup(figure);
  refusesAdultControllers(figure);
  await t.test('another figure cannot indent skin or clothes or attach shoes here', () => refusesOtherFigures(figure));
  figure.dispose();
});

test('nothing of adults goes on a baby', { skip: without('baby') }, async t => {
  const base = await loadBaby(file('baby'));
  refusesPlugins('baby', base);
  refusesFeatures('baby', base);
  refusesTheRest([assembleBaby], base, forBabies);
  const figure = assembleBaby(base, { level: 'crowd' });
  assert.equal(figure.plugins.size, 0);
  assert.throws(() => assembleBaby(base, {}, { plugins: [definePlugin({ id: 'baby-ok', stages: ['adult', 'child', 'baby'] })] }), /Unknown plugins/);
  noMakeup(figure);
  refusesAdultControllers(figure);
  await t.test('another figure cannot indent skin or clothes or attach shoes here', () => refusesOtherFigures(figure));
  figure.dispose();
});

for (const id of ['child_02', 'child_04', 'child_07', 'child_10', 'child_13', 'child_15_female', 'child_15_male', 'child_17_female', 'child_17_male', 'baby']) {
  test('no liquids, reflexes, injuries, vehicles or handshakes for ' + id, { skip: without(id) || without('female_base') }, async () => {
    const baby = id === 'baby', base = await (baby ? loadBaby : loadChild)(file(id)), assemblers = baby ? [assembleBaby] : +id.slice(6, 8) > 13 ? [assembleChild, assembleTeenager] : [assembleChild];
    for (const assemble of [...assemblers, assembleHuman, createAssembler({ features: adultFeatures }).assemble]) {
      for (const mark of ['bruise', 'scrape', 'cut']) assert.throws(() => assemble(base, { level: 'crowd', skin: { marks: [{ id: mark, days: 2 }] } }), baby ? /^RangeError: Unknown skin|of an adult/ : /adult/, mark);
      assert.throws(() => assemble(base, { level: 'crowd', pose: withReflex({}, retching, sick) }), baby ? /^RangeError: Unknown pose|of an adult/ : /adult/);
    }
    // A plaster is fine.
    const figure = assemblers.at(-1)(base, { level: 'crowd', ...!baby && { skin: { marks: [{ id: 'plaster', at: 'forearm' }] } } });
    refusesFluids(figure, base);
    refusesReflexes(figure);
    await refusesTasks(figure);
    refusesAfterwards(figure);
    figure.dispose();
  });
}

for (const id of ['child_10', 'child_15_female', 'baby']) test(id + ' sits with crossed legs and folded hands, and says why no hand lies on the knee', { skip: without(id) }, async t => {
  const baby = id === 'baby', base = await (baby ? loadBaby : loadChild)(file(id)), figure = (baby ? assembleBaby : +id.slice(6, 8) > 13 ? assembleTeenager : assembleChild)(base);
  t.after(() => figure.dispose());
  for (const legs of ['knee_over_knee', 'ankle_over_knee']) {
    const plan = planSitting(figure, { seat: .35, legs });
    assert.ok(['clasp', 'crossed'].includes(plan.hands), plan.hands);
    figure.setPose(plan.pose);
    assert.throws(() => planSitting(figure, { seat: .35, legs, hands: 'thighs' }), { name: 'RangeError', message: /^This figure has no skin under its clothes.*'clasp' or 'crossed'/ });
  }
});

test('a seated child refuses reflexes supplied as joints alone', { skip: without('child_10') }, async t => {
  const child = assembleChild(await loadChild(file('child_10')), { level: 'crowd' });
  t.after(() => child.dispose());
  const plan = planPassenger({ human: child, seat: 'wheelchair', motion: { duration: 2, at: () => ({}) } });
  for (const kind of ['cough', 'sneeze', 'vomit']) {
    const reflex = planReflex(kind), time = reflex.start + .4 * reflex.duration;
    const { joints } = sampleReflex(reflex, time);
    assert.throws(() => evaluatePassenger(child, plan, 1, { pose: { joints } }),
      { name: 'RangeError', message: new RegExp('^The reflex ' + kind + ' is for adult figures only') });
  }
});

test('an adult has liquids and reflexes, on a mesh that is surely the figure\'s', { skip: without('female_base') }, async () => {
  const base = await loadHuman(file('female_base')), figure = assembleHuman(base, { level: 'crowd', wardrobe: ['basic_top', 'trousers'] }), shirt = figure.lod[0].find(mesh => mesh.material.name.startsWith('Garment_'));
  assert.ok(figureOpenings(figure).mouth.at[1] > 1.3 && figureSurface(figure).faces.length && figureSurface(shirt).faces.length);
  assert.ok(figureSurface(shirt.clone()).faces.length);
  assert.throws(() => figureSurface(new Mesh(shirt.geometry, shirt.material)), refusal);
  base.scene.traverse(object => object.isMesh && assert.throws(() => figureSurface(object), refusal));
  for (const part of [figure.bones.head, figure.root.clone(), cloneSkeleton(figure.root), base.scene, new Group()]) {
    const { object, update, dispose } = drop();
    part.add(object);
    update(0);
    drawn(object);
    dispose();
  }
  // A copy, and one whose root is a clone.
  for (const human of [{ ...figure }, { ...figure, root: figure.root.clone() }]) assert.ok(fitCarDriver(human).knob);
  figure.setPose(withReflex({}, retching, sick));
  assert.ok(figure.entry.joints.spine.lean > 20);
  for (const pose of mixed(withReflex({}, retching, sick))) figure.setPose(pose);
  figure.dispose();
});

test('teenagers are drawn from 13.5 to under 18', () => {
  let seed = 7;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647, drawn = Array.from({ length: 200 }, () => drawTeenager(random));
  assert.ok(drawn.every(({ age }) => age >= 13.5 && age < 18));
  assert.ok(drawn.every(person => teenRecipe(person).lostTooth == null));
  assert.throws(() => drawTeenager(random, { ages: [12, 15] }), RangeError);
});

test('adults are the same with and without the young in reach', () => {
  for (const given of [{ seed: 5 }, { seed: 8, population: 'world', women: 1, piercings: true, tattoos: true }]) assert.deepEqual(sampleAdults({ count: 300, ...given }), samplePeople({ count: 300, ...given }));
  assert.deepEqual(sampleAdults({ count: 5, children: 0, babies: 0 }), samplePeople({ count: 5 }));
  for (const share of ['children', 'babies']) assert.throws(() => sampleAdults({ [share]: .1 }), { name: 'RangeError', message: /needs parametric-human\/population$/ });
});

test('the garments that a look cuts to its wearer are those with a cut', () => {
  assert.deepEqual([...cutIds].sort(), library.wardrobe.ids().filter(id => library.wardrobe.get(id).options.includes('cut')).sort());
});
