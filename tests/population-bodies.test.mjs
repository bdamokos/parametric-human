import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { percentile, samplePeople, typicalPerson } from 'parametric-human/population';
import { TOLERANCE, appearanceOf, fitPerson, measureHuman, sitOnChair } from 'parametric-human/population/bodies';

const folder = process.env.HUMAN_BASES, options = { skip: !folder && 'Set HUMAN_BASES to a folder with the adult bases' };
const load = sex => loadHuman(join(folder, sex + '_base.glb'));
const middle = list => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];

for (const sex of ['female', 'male']) test(sex + ' bodies have the dimensions of the people they stand for', options, async () => {
  const base = await load(sex), people = samplePeople({ sex, count: 24, seed: 2 });
  const fits = people.map(person => ({ person, ...fitPerson(base, person) }));
  // One and a half times the difference between two trained observers.
  for (const name of ['stature', 'sittingHeight', 'eyeHeightSitting', 'thumbTipReach', 'poplitealHeight', 'buttockKneeLength', 'bideltoidBreadth', 'elbowRestHeight', 'chestCircumference', 'waistCircumference', 'hipCircumference', 'footLength', 'headLength', 'headBreadth']) {
    const off = middle(fits.map(({ residuals }) => Math.abs(residuals[name])));
    assert.ok(off < 1.5 * TOLERANCE[name], name + ' ' + (1000 * off).toFixed(1) + ' mm');
  }
  assert.ok(middle(fits.map(({ residuals }) => Math.abs(residuals.bmi))) < 1);
  // Every head, not only the usual one, has its own length, breadth and circumference.
  for (const name of ['headLength', 'headBreadth', 'headCircumference']) for (const { person, residuals } of fits)
    assert.ok(Math.abs(residuals[name]) < .002, `${name} of ${(1000 * person.dimensions[name]).toFixed(1)} mm is off by ${(1000 * residuals[name]).toFixed(1)} mm`);
  // The recipe alone gives the measured body again, also as plain JSON.
  const { recipe, measured, residuals, beyond, person } = fits[3];
  const figure = assembleHuman(base, { ...JSON.parse(JSON.stringify(recipe)), level: 'crowd' }), again = measureHuman(figure);
  figure.dispose();
  for (const [name, value] of Object.entries(measured)) assert.ok(Math.abs(again[name] - value) < 1e-6, name);
  assert.ok(Math.abs(measured.stature - person.dimensions.stature - residuals.stature) < 1e-9);
  for (const name of beyond) assert.ok(name in residuals, name);
});

test('a body for a few known dimensions leaves the rest alone', options, async () => {
  const base = await load('male'), { residuals, recipe } = fitPerson(base, { dimensions: { stature: 1.62, thumbTipReach: .7 } });
  assert.deepEqual(Object.keys(residuals).sort(), ['stature', 'thumbTipReach']);
  assert.ok(Math.abs(residuals.stature) < .004 && Math.abs(residuals.thumbTipReach) < .01);
  assert.ok(!recipe.morphs.weight);
  assert.throws(() => fitPerson(base, { dimensions: { tail: 1 } }), /tail/);
  assert.throws(() => fitPerson(base, { dimensions: {} }, { posture: 'flying' }), /posture/);
});

test('a body for sitting has the width that a seat needs', options, async () => {
  const base = await load('female'), age = 70, stature = percentile('stature', 50, { sex: 'female', age });
  const person = typicalPerson({ sex: 'female', age, given: { stature, bmi: 31 } });
  const { residuals } = fitPerson(base, person, { posture: 'sitting' });
  assert.ok(Math.abs(residuals.hipBreadthSitting) < .009, 'hips ' + residuals.hipBreadthSitting);
  assert.ok(Math.abs(residuals.sittingHeight) < .012, 'sitting height ' + residuals.sittingHeight);
});

test('on a real chair the eyes are as high as the survey says and the feet are down', options, async () => {
  for (const [sex, seed] of [['female', 1], ['male', 2]]) {
    const base = await load(sex), [person] = samplePeople({ sex, seed }), { recipe, measured } = fitPerson(base, person, { posture: 'sitting' });
    for (const [shoes, sole] of [[[], 0], [['penny_loafer'], .02]]) {
      const human = assembleHuman(base, { ...recipe, wardrobe: ['basic_top', 'basic_shorts', ...shoes] });
      for (const chair of [measured.poplitealHeight + sole, .45]) {
        const { pose, eyeHeight, gap } = sitOnChair(human, chair);
        assert.ok(Math.abs(eyeHeight - chair - measured.eyeHeightSitting) < .002, 'eyes ' + (eyeHeight - chair - measured.eyeHeightSitting));
        assert.ok(gap < .001, 'feet ' + gap);
        human.setPose({ surfaceY: 0 });
        human.setPose(pose);
        assert.ok(Math.abs(human.bones.eye_l.getWorldPosition(human.root.position.clone()).y - eyeHeight) < 1e-4, 'the pose can be used again');
      }
      assert.throws(() => sitOnChair(human, 2), /chair height/);
      human.dispose();
    }
  }
});

test('dimensions named first are met, also far from the average', options, async () => {
  const base = await load('male'), reach = percentile('thumbTipReach', 95, { sex: 'male' }), person = typicalPerson({ sex: 'male', age: 45, given: { thumbTipReach: reach } });
  const { residuals } = fitPerson(base, person, { first: ['thumbTipReach', 'hipBreadthSitting'] });
  assert.ok(Math.abs(residuals.thumbTipReach) < .003, 'reach ' + residuals.thumbTipReach);
  assert.ok(Math.abs(residuals.hipBreadthSitting) < .004, 'hips ' + residuals.hipBreadthSitting);
  assert.throws(() => fitPerson(base, person, { first: ['tail'] }), /tail/);
});

test('a body that changes a little measures a little different, also in pregnancy', options, async () => {
  const base = await load('female');
  for (const pregnancy of [0, 26]) {
    const measured = new Map(), at = width => {
      if (!measured.has(width)) {
        const figure = assembleHuman(base, { proportions: { pelvis: { width } }, ...pregnancy && { pregnancy }, level: 'crowd' });
        measured.set(width, measureHuman(figure));
        figure.dispose();
      }
      return measured.get(width);
    };
    // Close in on the steepest place. A slope gets smaller with the step, a jump stays.
    for (const name of ['crotchHeight', 'chestCircumference']) {
      const change = ([a, b]) => Math.abs(at(b)[name] - at(a)[name]), steepest = steps => steps.reduce((most, step) => change(step) > change(most) ? step : most);
      let [a, b] = steepest(Array.from({ length: 12 }, (_, i) => [.76 + .04 * i, .76 + .04 * (i + 1)]));
      for (let i = 0; i < 9; i++) [a, b] = steepest([[a, (a + b) / 2], [(a + b) / 2, b]]);
      assert.ok(change([a, b]) < 1e-4, `${name} in week ${pregnancy} jumps by ${1000 * change([a, b])} mm at a pelvis of ${a}`);
    }
  }
});

test('dressed people assemble, repeat for a seed and differ from each other', options, async () => {
  const bases = { female: await load('female'), male: await load('male') }, seen = new Set();
  for (const person of samplePeople({ count: 6, age: [65, 90], seed: 4 })) {
    const look = appearanceOf(person);
    assert.deepEqual(look, appearanceOf(person));
    seen.add(JSON.stringify(look));
    const { recipe } = fitPerson(bases[person.sex], person, { recipe: look }), figure = assembleHuman(bases[person.sex], recipe);
    assert.equal(recipe.morphs.face_narrow ?? 0, look.morphs.face_narrow);
    figure.setPose({ surfaceY: 0 });
    figure.dispose();
  }
  assert.equal(seen.size, 6);
});
