// The form of sampled bodies, and the dimples and stripes of the skin that go with it.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { ShaderLib } from 'three';
import { assembleHuman, contract } from 'parametric-human';
import { loadChild, loadHuman } from 'parametric-human/node';
import { assembleChild } from 'parametric-human/children';
import { childRecipe } from 'parametric-human/children/sample';
import { samplePeople } from 'parametric-human/population';
import { appearanceOf } from 'parametric-human/population/bodies';
import { readBodyFat, readGlutes } from '../src/body-fat/index.mjs';
import { readFeet } from '../src/feet/index.mjs';
import { bodyFormOf, distributionMean, formRates, tapesOf, toenailsOf } from '../src/population/form.mjs';
import { createRandom } from '../src/population/math.mjs';
import { skinTraits } from '../src/skin.mjs';
import { layerTexture, skinLayers, skinSurface } from '../src/skin/layers.mjs';
import { paintConditions } from '../src/skin/marks.mjs';
import { frameAt, limb } from '../src/skin/places.mjs';

const mean = list => list.reduce((a, b) => a + b, 0) / list.length, spread = list => Math.sqrt(mean(list.map(x => (x - mean(list)) ** 2)));
const drawn = (person, count = 4000, seed = 3) => {
  const random = createRandom(seed);
  return Array.from({ length: count }, () => bodyFormOf(person, random));
};
const fat = form => form.bodyFat?.distribution ?? 0, seat = name => form => form.glutes?.[name] ?? 0;

test('fat moves to the belly with age and body mass, and more so in men', () => {
  const at = (sex, age, bmi = 26) => mean(drawn({ sex, age, bmi }).map(fat));
  // The order of the ratios that Imboden et al. (2017) measured.
  for (const sex of ['female', 'male']) assert.ok(at(sex, 25) < at(sex, 45) - .1 && at(sex, 45) < at(sex, 65), sex);
  for (const age of [25, 45, 65]) assert.ok(at('male', age) > at('female', age) + .15 && at('female', age) < .03, 'at ' + age);
  assert.ok(at('male', 45, 34) > at('male', 45, 24) + .1);
  const men = drawn({ sex: 'male', age: 45 }).map(fat);
  assert.ok(men.filter(x => x > 0).length > .7 * men.length && Math.abs(spread(men) - .35) < .04, spread(men));
});

test('belly and seat follow the waist and hips of a person, and the group keeps its means and spread', () => {
  const link = (a, b) => mean(a.map((x, i) => (x - mean(a)) * (b[i] - mean(b)))) / spread(a) / spread(b);
  for (const sex of ['female', 'male']) {
    const people = samplePeople({ count: 3000, seed: 21, sex, aids: false }), forms = people.map(({ age, dimensions }, i) => bodyFormOf({ sex, age, bmi: dimensions.bmi, dimensions }, createRandom(i)));
    const tapes = people.map(({ age, dimensions }) => tapesOf({ sex, age, bmi: dimensions.bmi, dimensions })), wanted = people.map(({ age, dimensions }) => distributionMean({ sex, age, bmi: dimensions.bmi })), off = forms.map((form, i) => fat(form) - wanted[i]);
    for (const [from, to] of [[18, 40], [40, 60], [60, 100]]) {
      const group = off.filter((_, i) => people[i].age >= from && people[i].age < to);
      assert.ok(Math.abs(mean(group)) < .05, `${sex} from ${from}: ${mean(group)} off the curve`);
    }
    assert.ok(Math.abs(spread(off) - .35) < .04, sex + ' ' + spread(off));
    assert.ok(link(off, tapes.map(({ ratio }) => ratio)) > .7);
    for (const name of ['fullness', 'width']) {
      const list = forms.map(seat(name)), most = link(list, tapes.map(({ hips }) => hips));
      assert.ok(most > .25 && most < .55 && Math.abs(spread(list) - (sex === 'male' ? .175 : .35)) < .06, [sex, name, most, spread(list)].join(' '));
    }
  }
});

test('loose skin and a fold of the belly are for old, heavy or once heavy people', () => {
  const share = (person, name, least = .05) => drawn(person).filter(({ bodyFat }) => bodyFat?.[name] > least).length / 4000;
  for (const name of ['loose_arms', 'neck', 'belly_fold']) assert.ok(share({ sex: 'female', age: 35, bmi: 24 }, name) < .02, name);
  assert.ok(share({ sex: 'female', age: 80, bmi: 26 }, 'loose_arms') > .5);
  assert.equal(share({ sex: 'male', age: 50, bmi: 38 }, 'belly_fold'), 1);
});

test('the seat varies round the base and sinks with weight, not with age', () => {
  const of = (name, person) => drawn(person).map(seat(name)), woman = { sex: 'female', age: 30, bmi: 26 };
  for (const name of ['fullness', 'lift']) {
    const list = of(name, woman);
    assert.ok(Math.abs(mean(list)) < .03 && Math.abs(spread(list) - .35) < .04, name);
  }
  assert.ok(mean(of('lift', { ...woman, bmi: 36 })) < -.15);
  assert.ok(Math.abs(mean(of('lift', { ...woman, age: 75 }))) < .03, 'age itself lowers the seat of the figure');
});

test('feet and toenails are as common as they were counted', () => {
  for (const [sex, age] of [['female', 40], ['male', 40], ['female', 72], ['male', 72]]) {
    const feet = drawn({ sex, age }).map(form => form.feet), rates = formRates({ sex, age }), share = wanted => feet.filter(wanted).length / feet.length;
    const near = (found, rate, name) => assert.ok(Math.abs(found - rate) <= 4 * Math.sqrt(rate * (1 - rate) / feet.length), `${sex} ${age} ${name}: ${found}, not ${rate}`);
    near(share(({ bunion }) => bunion), rates.bunion, 'bunion');
    near(share(({ toes }) => toes === 'greek'), .4, 'greek');
    const bunions = feet.flatMap(({ bunion }) => bunion ? [Math.max(bunion.l, bunion.r)] : []);
    assert.ok(bunions.filter(x => x < .5).length > .6 * bunions.length, 'most are mild');
    assert.ok(share(({ swelling }) => swelling) < .15);
    assert.ok(Math.abs(spread(feet.map(({ arch = 0 }) => arch)) - .4) < .04);
  }
  // Nix et al. (2010) for adults up to 65 and over.
  assert.deepEqual([['male', 40], ['female', 40], ['male', 70], ['female', 70]].map(([sex, age]) => formRates({ sex, age }).bunion), [.085, .263, .16, .36]);
  const random = createRandom(5), nails = Array.from({ length: 4000 }, () => toenailsOf({ sex: 'female', age: 40 }, random)), plain = nails.filter(x => !x?.color).length / 4000;
  assert.ok(plain > .6 && plain < .75, plain);
});

test('a sampled person keeps a form that every reader accepts, and children have none', () => {
  const people = samplePeople({ count: 400, seed: 9 });
  let dimpled = { female: 0, male: 0 }, all = { female: 0, male: 0 };
  for (const person of people) {
    const look = appearanceOf(person);
    assert.deepEqual(look, appearanceOf(person));
    if (look.bodyFat) readBodyFat(look.bodyFat);
    if (look.glutes) readGlutes(look.glutes);
    readFeet(look.feet);
    skinTraits(look.skin);
    assert.ok(Object.keys(look).every(name => contract.recipe.includes(name)));
    all[person.sex]++;
    if (look.skin.cellulite) dimpled[person.sex]++;
  }
  assert.ok(dimpled.female > .75 * all.female && dimpled.male < .12 * all.male, JSON.stringify(dimpled));
  const young = samplePeople({ count: 200, seed: 9, children: .5 }).filter(person => person.child);
  assert.ok(young.length > 50);
  for (const person of young) {
    const recipe = childRecipe(person);
    assert.ok(!['bodyFat', 'glutes', 'feet', 'toenails'].some(name => name in recipe) && !recipe.skin?.cellulite);
  }
});

const folder = process.env.HUMAN_BASES;
if (folder) test('cellulite dimples the thighs and hips and nothing else', async () => {
  for (const sex of ['female', 'male']) {
    const figure = assembleHuman(await loadHuman(join(folder, sex + '_base.glb')), { level: 'live' }), mesh = figure.lod[0].find(m => m.material.name === 'Human_skin'), surface = skinSurface(mesh, mesh.skeleton), skin = { melanin: .6, blood: .25, adult: true };
    const items = strength => paintConditions(surface, { cellulite: strength }, { seed: 4, skin }), out = new Float64Array(7);
    // The spread of the height in millimetres over three centimetres of skin at a place.
    const relief = (list, place) => {
      const { point, n, x, y } = frameAt(surface, place), heights = [];
      for (let i = -15; i <= 15; i += 1.5) for (let j = -15; j <= 15; j += 1.5) {
        const p = point.clone().addScaledVector(x, .001 * i).addScaledVector(y, .001 * j);
        out.fill(0);
        for (const { spots, paint } of list) if (spots.some(([a, b, c, reach]) => Math.hypot(p.x - a, p.y - b, p.z - c) < reach)) paint(p.toArray(), n.toArray(), out);
        assert.ok(!out[0] && !out[1] && !out[2] && !out[4], 'it has no colour');
        heights.push(1000 * out[3]);
      }
      return spread(heights);
    };
    const mild = items(.3), strong = items(.9);
    for (const side of ['l', 'r']) {
      const behind = limb(surface, 'leg', side)([.45, 180]);
      assert.ok(relief(strong, behind) > .1 && relief(strong, behind) > 1.8 * relief(mild, behind), sex + ' ' + side + ' ' + relief(strong, behind));
      for (const place of ['shin', 'calf', 'thigh', 'knee', 'forearm', 'upper_arm', 'palm', 'back_of_hand']) assert.equal(relief(strong, place + '_' + side), 0, place);
    }
    for (const place of ['belly', 'lower_back', 'breastbone']) assert.equal(relief(strong, place), 0, place);
    // The windows stay small enough for the lines of veins and stretch marks, and the slopes keep their usual scale.
    const layers = skinLayers(surface, strong), { slopes, texture } = layerTexture(layers, 256);
    assert.ok(layers.windows.every(({ size }) => size < .36), layers.windows.map(({ size }) => size).join());
    assert.ok(slopes.every(slope => slope < 1.2), slopes.join());
    texture.dispose();
    figure.dispose();
  }
});

if (folder) test('a child base rejects cellulite', async () => {
  const child = await loadChild(join(folder, 'child_10.glb'));
  assert.throws(() => assembleChild(child, { skin: { cellulite: .4 } }), /adult/);
  assembleChild(child, { skin: { cellulite: 0 } }).dispose();
});

if (folder) test('stretch marks grow in number with their strength and most are old', async () => {
  const figure = assembleHuman(await loadHuman(join(folder, 'female_base.glb')), { level: 'live' }), mesh = figure.lod[0].find(m => m.material.name === 'Human_skin'), surface = skinSurface(mesh, mesh.skeleton);
  const sums = (strength, seed, adult = true) => {
    const out = new Float64Array(7), items = paintConditions(surface, { stretch_marks: strength }, { seed, skin: { melanin: .6, blood: .25, adult } });
    let blood = 0, area = 0;
    for (const { point, n, paint } of items) {
      const right = point.clone().set(n.z, 0, -n.x).normalize(), up = n.clone().cross(right);
      for (let i = -45; i <= 45; i += 1.5) for (let j = -45; j <= 45; j += 1.5) {
        out.fill(0);
        paint(point.clone().addScaledVector(right, .001 * i).addScaledVector(up, .001 * j).toArray(), n.toArray(), out);
        blood += out[1];
        if (out[3]) area++;
      }
    }
    return { blood, share: area / Math.max(items.length, 1), sites: items.length };
  };
  let fresh = 0;
  for (let seed = 1; seed <= 40; seed++) if (sums(1, seed).blood > 0) fresh++;
  assert.ok(fresh > 1 && fresh < 18, fresh + ' of 40 are fresh');
  assert.ok(mean([1, 2, 3, 4, 5].map(seed => sums(1, seed).share)) > 1.6 * mean([1, 2, 3, 4, 5].map(seed => sums(.3, seed).share)));
  // Bands of different sites run in different directions, so they never meet on one face of the body.
  for (let seed = 1; seed <= 40; seed++) {
    const items = paintConditions(surface, { stretch_marks: 1 }, { seed, skin: { melanin: .6, blood: .25, adult: true } });
    for (const a of items) for (const b of items) {
      if (a === b || a.n.dot(b.n) < -.5 || a.point.x * b.point.x < 0) continue;
      assert.ok(a.point.distanceTo(b.point) > .13, seed + ': ' + a.point.distanceTo(b.point));
    }
  }
  assert.ok(sums(1, 5, false).sites <= sums(1, 5).sites && sums(1, 5, false).sites <= 12);
  figure.dispose();
});

if (folder) test('the material of a dressed figure holds old and fresh stretch marks in a fine picture', async () => {
  const base = await loadHuman(join(folder, 'female_base.glb'));
  // The least melanin and the most blood in the picture, as steps of 8 bits from bare skin.
  const painted = seed => {
    const figure = assembleHuman(base, { level: 'live', wardrobe: ['basic_top', 'basic_shorts'], skin: { seed, stretch_marks: .9 } }), { material } = figure.lod[0].find(m => m.material.name === 'Human_skin');
    const shader = { uniforms: {}, vertexShader: ShaderLib.physical.vertexShader, fragmentShader: ShaderLib.physical.fragmentShader };
    material.onBeforeCompile(shader);
    const { data, width, depth } = shader.uniforms.skinOwn.value.image, parts = shader.uniforms.skinParts.value;
    let pale = 0, red = 0;
    // Colour and relief take turns in the layers.
    for (let layer = 0; layer < depth; layer += 2) for (let i = 4 * layer * width * width, end = i + 4 * width * width; i < end; i += 4) {
      if (data[i] < 122) pale++;
      if (data[i + 1] > 138) red++;
    }
    figure.dispose();
    return { pale, red, largest: Math.max(...parts.map(({ z }) => z && 1 / z)) };
  };
  const old = painted(1), fresh = painted(13);
  assert.ok(old.pale > 500 && !old.red, JSON.stringify(old));
  assert.ok(fresh.red > 500 && !fresh.pale, JSON.stringify(fresh));
  // On a larger window the thin bands break into dots.
  for (const { largest } of [old, fresh]) assert.ok(largest < .36, largest);
});
