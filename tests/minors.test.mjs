// What nobody under age gets, on the bases of real figures, and that whoever asks for
// adults alone gets the same adults. The figures need HUMAN_BASES with child_07.glb,
// child_15_female.glb, child_17_male.glb and baby.glb.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { assembleHuman, library } from 'parametric-human';
import { assembleBaby } from 'parametric-human/babies';
import { assembleChild, prepareChild } from 'parametric-human/children';
import { loadBaby, loadChild } from 'parametric-human/node';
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
import { planHabit } from 'parametric-human/solvers/habits';
import { planLounging } from 'parametric-human/solvers/lounging';
import { planLying } from 'parametric-human/solvers/lying';
import { createQueueActor, describeQueuer, planClip } from 'parametric-human/solvers/queue';
import { createTerrainStance, createTerrainWalk } from 'parametric-human/solvers/terrain';
import { adaptive } from 'parametric-human/wardrobe/adaptive';
import { wardrobeVariety } from 'parametric-human/wardrobe/variety';
import { parts as headwraps } from '../src/accessories/headwraps.mjs';
import { createContactIndent } from 'parametric-human/solvers/contact-indent';
import { createFootBiomechanics, raiseHeels } from 'parametric-human/solvers/foot-biomechanics';
import { createLandmarkContact } from 'parametric-human/solvers/landmark-contact';
import { createFootwear } from 'parametric-human/wardrobe/footwear';
import { legwear } from 'parametric-human/wardrobe/legwear';
import { createAssembler, definePlugin } from '../src/core/index.mjs';
import { assembling } from '../src/core/assemble.mjs';
import { adultFeatures } from '../src/features/adult.mjs';
import { createLibrary } from '../src/library/create.mjs';
import { childFeatures } from '../src/minors/features.mjs';
import { childForm } from '../src/minors/form.mjs';
import { finish } from '../src/shared/pose-grid.mjs';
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
  for (const controller of [createContactIndent, createLandmarkContact, createFootwear, createFootBiomechanics]) {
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

// Every plugin of the package. The young assemblers take none, and each of these also refuses a base that isn't an adult's.
const plugins = [cold(), makeup(), makeup({ mascara: true }), dentition({}), dentition({ gap: .5 }), braces({}), eyeConditions({ bloodshot: .5 }), crying(), earShape({ size: .5 }),
  earShape({ stretched: { l: 8 } }), handDetails({ calluses: .5 }), babyHairs(), sweating(), sunburn(),
  { ...bodyHair({ bodyHair: { legs: .5 } }), families: null },
  definePlugin({ id: 'patches', skin: () => [] }), definePlugin({ id: 'finer', refineEdges: () => null }),
  definePlugin({ id: 'reshape', install({ figure }) { figure.reshape.push(function* () {}); } }), definePlugin({ id: 'pits', install({ figure }) { figure.finer.push({ edges: () => () => () => false, shape() {} }); } })];
const refusesPlugins = (kind, base) => {
  const { stage, variant } = base.scene.userData[contract.asset.userDataKey], registry = { variant: () => variant, get: () => ({ stage }) };
  for (const plugin of plugins) {
    const refusal = { name: 'RangeError', message: /adult|18 years/ }, common = { library: createLibrary(), registry, form: childForm, plugins: [plugin] };
    for (const features of [childFeatures, adultFeatures]) assert.throws(() => finish(assembling(kind, base, {}, { ...common, features })), refusal, plugin.id);
    assert.throws(() => createAssembler({ features: adultFeatures, plugins: [plugin] }).assemble(base), { name: 'TypeError', message: /of an adult/ }, plugin.id);
  }
};
// And the features of adults refuse their fields, should an assembler with them ever get such a base.
const refusesFeatures = (kind, base) => {
  const { stage, variant } = base.scene.userData[contract.asset.userDataKey], registry = { variant: () => variant, get: () => ({ stage }) };
  const adults = { ageing: {}, chest: {}, underlayer: 'none', asymmetry: { chest: .5 }, bodyFat: {}, glutes: {}, feet: {}, toenails: {}, navel: {}, pregnancy: 20, bodyHair: {}, shaving: {}, skin: { cellulite: .5 } };
  for (const [field, given] of [...Object.entries(adults), ['skin', { marks: [{ id: 'healed_self_harm_scars' }] }], ['skin', { tattoos: [{ art: 'rose' }] }]]) {
    assert.throws(() => finish(assembling(kind, base, { [field]: given }, { features: adultFeatures, library: createLibrary(), registry, form: childForm })), { name: 'RangeError', message: /adult/i }, field);
  }
};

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
    planDeskWork, planDoor, planFixture, planGesture, planHabit, planLounging, planLying,
    describeQueuer, createQueueActor, fitOrthotics,
  ];
  for (const solve of solvers) assert.throws(() => solve(figure), refusal, solve.name);
  assert.throws(() => planClosePose(figure, other), refusal);
  assert.throws(() => planClosePose(other, figure), refusal);
  assert.throws(() => evaluateClosePose({ track: [], people: [{ human: figure }] }, 0), refusal);
  assert.throws(() => evaluateDoor(figure, { own: { skeleton: figure.skeleton } }, 0), refusal);
  assert.throws(() => planClip({ people: [{ person }, { person: {} }] }, { front: 0, behind: 1 }), refusal);

  const parts = { ...orthotics.accessories, ...accessoriesVariety, ...headwraps, ...adaptive, ...wardrobeVariety };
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
  // Hands and feet swell at any age.
  const figure = assemblers.at(-1)(base, { level: 'crowd', swelling: { hands: .5 } });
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
  noMakeup(figure);
  refusesAdultControllers(figure);
  await t.test('another figure cannot indent skin or clothes or attach shoes here', () => refusesOtherFigures(figure));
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
