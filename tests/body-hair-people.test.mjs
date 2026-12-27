// How much body hair sampled people have, and what they shave.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { samplePeople } from 'parametric-human/population';
import { appearanceOf } from 'parametric-human/population/bodies';
import { fullLength, growingShare, growthRate, lengthAfter, terminalDensity, terminalWidth, vellusDensity, vellusGrowth, vellusLength, vellusWidth } from '../src/body-hair/growth.mjs';
import { bodyHairOf, bodyHairRates, greyOf, thinningOf } from '../src/body-hair/people.mjs';
import { hairAreas, readBodyHair, readShaving, shavingAreas } from '../src/body-hair/recipe.mjs';

const COUNT = 2000, european = { tone: 2 }, folded = { tone: 2, folded: true, broad: true };
const draw = (person, from = 0) => Array.from({ length: COUNT }, (_, i) => bodyHairOf(person, from + 7919 * i));
const amounts = (group, area) => group.map(({ bodyHair }) => bodyHair[area] ?? 0), mean = list => list.reduce((sum, v) => sum + v, 0) / list.length;
const share = (group, has) => group.filter(has).length / group.length;
// How often one of the second group has more than one of the first.
const above = (low, high) => share(low, (v, i) => high[(i * 31 + 7) % high.length] > v);

test('recipes take whatever is drawn, at any age and with any look', () => {
  for (const sex of ['female', 'male']) for (const age of [18, 33.3, 60, 95]) for (const look of [undefined, european, folded, { tone: 1, fair: true }, { tone: 5, coiled: true }]) {
    for (let hash = 0; hash < 150; hash++) {
      const { bodyHair, shaving, facialHair, beard, ...rest } = bodyHairOf({ sex, age, look }, hash);
      readBodyHair(bodyHair, sex);
      readShaving(shaving);
      assert.deepEqual(rest, {});
      if (beard) assert.ok(sex === 'male' && beard.density > 0 && beard.density <= 1 && !(beard.patchy < 0 || beard.patchy > 1));
      if (facialHair) assert.ok(sex === 'female' && facialHair.density > 0 && facialHair.density <= 1);
      for (const area of ['chest', 'belly', 'back', 'arms']) if (shaving?.[area] !== undefined) assert.ok(bodyHair[area] || bodyHair.shoulders, area + ' shaved without hair');
    }
  }
});

test('men have more than women, folded eyes go with less, and the groups overlap', () => {
  const [women, men, sparseMen, sparseWomen] = [['female', european], ['male', european], ['male', folded], ['female', folded]].map(([sex, look], i) => draw({ sex, age: 35, look }, 1e6 * i));
  for (const area of hairAreas) {
    assert.ok(mean(amounts(men, area)) > mean(amounts(women, area)), area + ': women have more');
    assert.ok(mean(amounts(sparseMen, area)) < mean(amounts(men, area)), area + ': no less in men with folded eyes');
  }
  assert.ok(share(sparseWomen, ({ bodyHair }) => bodyHair.belly) < share(women, ({ bodyHair }) => bodyHair.belly) - .1);
  for (const area of ['chest', 'arms', 'legs']) {
    const more = above(amounts(men, area), amounts(sparseMen, area));
    assert.ok(more > .1 && more < .45, area + ': ' + more + ' of the sparser group have more');
  }
  const hairier = above(amounts(men, 'legs'), amounts(women, 'legs'));
  assert.ok(hairier > .1 && hairier < .35, hairier + ' of the women have more on their legs');
  const curl = look => mean(draw({ sex: 'male', age: 35, look }).map(({ bodyHair }) => bodyHair.curl));
  assert.ok(curl({ tone: 5, coiled: true }) > curl(european) + .3 && curl(european) > curl(folded) + .1);
});

test('as many have hair on the trunk as were counted', () => {
  const on = (group, area, least = 0) => 100 * share(group, ({ bodyHair }) => (bodyHair[area] ?? 0) > least);
  const women = draw({ sex: 'female', age: 20, look: { tone: 1 } }), soldiers = draw({ sex: 'male', age: 21, look: { tone: 1 } });
  for (const [label, found, counted] of [['chest of women', on(women, 'chest'), 17], ['belly of women', on(women, 'belly'), 35], ['back of women', on(women, 'back'), 3], ['chest of soldiers', on(soldiers, 'chest', .1), 90]]) {
    assert.ok(Math.abs(found - counted) < 4, `${label}: ${found.toFixed(1)} %, counted ${counted}`);
  }
});

test('hair fills in, thins and turns white with age', () => {
  const at = (sex, area) => [19, 35, 60, 80].map(age => mean(amounts(draw({ sex, age, look: european }), area)));
  const [chest, back, legs] = ['chest', 'back', 'legs'].map(area => at('male', area)), [underarms, shins] = ['underarms', 'legs'].map(area => at('female', area));
  assert.ok(chest[0] < .8 * chest[1] && back[0] < back[1] && back[1] < back[2]);
  for (const loss of [legs, underarms, shins]) assert.ok(loss[1] > loss[2] && loss[2] > loss[3]);
  assert.ok(underarms[3] / underarms[1] < .5 && thinningOf({ area: 'underarms', sex: 'male', age: 80 }) > thinningOf({ area: 'underarms', sex: 'female', age: 80 }));
  for (const area of ['face', ...hairAreas]) for (const grey of [0, .2, .6, 1]) {
    const white = [20, 40, 60, 95].map(age => greyOf({ area, age, grey }));
    white.forEach((v, i) => assert.ok(v >= (white[i - 1] ?? 0) && v <= grey, area + ' whiter than the head'));
    if (grey) for (const other of ['chest', 'legs', 'face']) assert.ok(greyOf({ area: 'underarms', age: 60, grey }) <= greyOf({ area: other, age: 60, grey }));
  }
});

test('people shave as often as surveys find, and most skin stays clear', () => {
  for (const [sex, age] of [['female', 30], ['female', 75], ['male', 30], ['male', 75]]) {
    const group = draw({ sex, age, look: european }), { shaves } = bodyHairRates({ sex, age, look: european });
    for (const area of ['underarms', 'legs']) assert.ok(Math.abs(share(group, ({ shaving }) => shaving?.[area] !== undefined) - shaves[area]) < .04, sex + ' ' + area);
    const marked = share(group.flatMap(({ shaving }) => Object.values(shaving ?? {})), entry => ['missed', 'burn', 'bumps', 'nicks'].some(name => entry[name]));
    assert.ok(marked > .03 && marked < .25, marked + ' of the shaved areas carry a trace');
  }
  const bumps = look => share(draw({ sex: 'male', age: 30, look }), ({ shaving }) => shaving.face.bumps);
  assert.ok(bumps({ tone: 5, coiled: true }) > .35 && bumps(european) < .08);
  const fresh = draw({ sex: 'male', age: 30, look: european }).map(({ shaving }) => shaving.face.days ?? shaving.face);
  assert.ok(Math.max(...fresh) <= 2 && share(fresh, days => days === 0) > .59);
  assert.ok(draw({ sex: 'male', age: 30, wearsBeard: true }).every(({ shaving }) => shaving?.face === undefined));
  const left = share(draw({ sex: 'female', age: 40, look: european }), person => person.facialHair);
  assert.ok(left > 0 && left < .05, left + ' of the women leave hair on the face');
});

test('one factor drives all areas, each with a part of its own', () => {
  const men = draw({ sex: 'male', age: 35, look: european }), [a, b] = ['arms', 'legs'].map(area => amounts(men, area)), [m, n] = [a, b].map(mean);
  const sum = of => a.reduce((total, v, i) => total + of(v - m, b[i] - n), 0), r = sum((x, y) => x * y) / Math.sqrt(sum(x => x * x) * sum((_, y) => y * y));
  assert.ok(r > .4 && r < .7, 'correlation ' + r);
});

test('the same person comes out twice, and nobody under 18', () => {
  const person = { sex: 'female', age: 40, look: european };
  assert.deepEqual(bodyHairOf(person, 5), bodyHairOf(person, 5));
  assert.notDeepEqual(bodyHairOf(person, 5), bodyHairOf(person, 6));
  for (const age of [17.9, 4, undefined, NaN]) {
    for (const call of [bodyHairOf, bodyHairRates, thinningOf]) assert.throws(() => call({ sex: 'female', age, area: 'legs' }, 1), /18/);
  }
  const people = samplePeople({ count: 200, seed: 4, children: .5, aids: false }), young = people.filter(({ age }) => age < 18);
  assert.ok(young.length > 50);
  for (const child of young) {
    assert.ok(!('bodyHair' in child || 'shaving' in child || 'facialHair' in child));
    assert.throws(() => appearanceOf(child));
  }
});

// Catches body hair that takes numbers from the stream of another trait. The
// digest covers all the others, so a change meant for one of them renews it.
test('body hair leaves every other trait of a person alone', () => {
  const all = createHash('sha256');
  for (let id = 0; id < 60; id++) {
    const sex = id % 2 ? 'male' : 'female', { bodyHair, shaving, facialHair, bodyFat, glutes, feet, toenails, ...rest } = appearanceOf({ id, sex, age: 18 + id, look: { tone: 1 + id % 5 } });
    // The form of the body has draws of its own, which the tests of `body-form` look at.
    delete rest.skin.cellulite;
    readBodyHair(bodyHair, sex);
    readShaving(shaving);
    // Whether a man's beard closes belongs to the hair of his body, its style does not.
    const { density, patchy, ...style } = facialHair ?? {};
    all.update(JSON.stringify([rest, sex === 'male' && (facialHair && style)]));
  }
  assert.equal(all.digest('hex').slice(0, 16), 'ad68af01179bce1f');
});

test('every area has its sizes and its growth', () => {
  const areas = ['face', ...hairAreas].sort();
  for (const table of [terminalDensity, vellusDensity, terminalWidth, vellusWidth, vellusLength, growthRate, vellusGrowth, growingShare, fullLength.male, fullLength.female]) {
    assert.deepEqual(Object.keys(table).sort(), areas);
    for (const value of Object.values(table)) assert.ok(value > 0);
  }
  assert.ok(shavingAreas.every(area => areas.includes(area)));
  for (const area of areas) {
    assert.ok(terminalWidth[area] > vellusWidth[area] && fullLength.male[area] >= fullLength.female[area] && fullLength.female[area] > vellusLength[area]);
    assert.ok(area === 'face' || lengthAfter(area, 'male', 400) === fullLength.male[area]);
    assert.ok(growthRate[area] >= .18 && growthRate[area] <= .485, area + ' grows faster or slower than anybody measured');
  }
});
