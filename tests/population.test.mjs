import assert from 'node:assert/strict';
import test from 'node:test';
import { DIMENSIONS, definePopulation, percentile, percentileOf, populations, samplePeople, typicalPerson } from 'parametric-human/population';
import { appearanceOf } from 'parametric-human/population/bodies';
import { countries } from 'parametric-human/population/countries';

const column = (people, name) => people.map(p => p.dimensions[name]);
const mean = list => list.reduce((a, b) => a + b) / list.length;
const spread = list => Math.sqrt(mean(list.map(v => (v - mean(list)) ** 2)));
const link = (a, b) => mean(a.map((v, i) => (v - mean(a)) * (b[i] - mean(b)))) / spread(a) / spread(b);
const near = (value, expected, room, label) => assert.ok(Math.abs(value - expected) <= room, label + ': ' + value.toFixed(4) + ', expected ' + expected + ' ± ' + room);

test('people repeat for a seed and differ between seeds', () => {
  const options = { count: 20, age: [30, 60] };
  assert.deepEqual(samplePeople({ ...options, seed: 5 }), samplePeople({ ...options, seed: 5 }));
  assert.notDeepEqual(samplePeople({ ...options, seed: 5 }), samplePeople({ ...options, seed: 6 }));
  for (const { dimensions } of samplePeople(options)) assert.deepEqual(Object.keys(dimensions).sort(), [...DIMENSIONS].sort());
});

test('a person depends on the seed and the place in the group, on nothing else', () => {
  const options = { count: 40, seed: 7, percentiles: { thumbTipReach: [5, 95] } }, people = samplePeople(options);
  samplePeople({ count: 60, seed: 99 });
  percentile('stature', 40, { age: [30.1, 61.3] });
  assert.deepEqual(samplePeople(options), people);
  assert.deepEqual(samplePeople({ ...options, count: 53 }).slice(0, 40), people);
  // One at a time makes as good a group as all at once.
  const alone = Array.from({ length: 600 }, (_, seed) => samplePeople({ seed })[0]);
  near(100 * mean(alone.map(p => Number(p.sex === 'female'))), 50, 6, 'women one by one');
  near(mean(alone.map(p => p.age)), mean(samplePeople({ count: 2000 }).map(p => p.age)), 2.5, 'age one by one');
  for (const count of [2, 3, 5, 10, 40]) for (let seed = 0; seed < 8; seed++)
    assert.ok(Math.abs(samplePeople({ count, seed }).filter(p => p.sex === 'female').length - count / 2) <= 1.5, count + ' people, seed ' + seed);
});

test('limits choose the people that filtering would choose', () => {
  const everybody = samplePeople({ count: 60000, seed: 21, aids: false });
  const top = percentile('stature', 90), old = { age: [65, 90] }, [least, most] = [20, 60].map(p => percentile('thumbTipReach', p, old));
  for (const [name, options, meets, room] of [
    ['tall', { percentiles: { stature: [90, 100] } }, p => p.dimensions.stature >= top, 1],
    ['short men', { sex: 'male', limits: { stature: [1.6, 1.7] } }, p => p.sex === 'male' && p.dimensions.stature >= 1.6 && p.dimensions.stature <= 1.7, 1],
    ['old, with a short reach', { ...old, percentiles: { thumbTipReach: [20, 60] } }, p => p.age >= 65 && p.age <= 90 && p.dimensions.thumbTipReach >= least && p.dimensions.thumbTipReach <= most, 1],
    ['two limits', { limits: { bmi: [30, 40], stature: [1.6, 1.7] } }, p => p.dimensions.bmi >= 30 && p.dimensions.bmi <= 40 && p.dimensions.stature >= 1.6 && p.dimensions.stature <= 1.7, 1.5],
    ['one stature', { given: { stature: 1.75 } }, p => Math.abs(p.dimensions.stature - 1.75) < .01, 1.5],
  ]) {
    const kept = everybody.filter(meets), drawn = samplePeople({ count: 4000, seed: 3, aids: false, ...options });
    near(100 * mean(drawn.map(p => Number(p.sex === 'female'))), 100 * mean(kept.map(p => Number(p.sex === 'female'))), 3 * room, name + ': women');
    near(mean(drawn.map(p => p.age)), mean(kept.map(p => p.age)), room, name + ': age');
    for (const k of ['stature', 'hipBreadthSitting', 'waistCircumference', 'poplitealHeight']) near(mean(column(drawn, k)), mean(column(kept, k)), .004 * room, name + ': ' + k);
  }
  // What the caller sets stays.
  assert.equal(samplePeople({ count: 40, women: .5, percentiles: { stature: [95, 100] } }).filter(p => p.sex === 'female').length, 20);
  assert.ok(samplePeople({ count: 200, accept: p => p.dimensions.stature > 1.85 }).filter(p => p.sex === 'female').length < 5);
});

test('colouring follows the population and can be set', () => {
  const tones = options => samplePeople({ count: 400, aids: false, ...options }).map(p => p.look.tone), dark = list => list.filter(tone => tone > 3).length / 4;
  assert.ok(dark(tones({ population: countries.NGA })) > dark(tones({ population: 'world' })) && dark(tones({ population: 'world' })) > dark(tones({})));
  for (const population of ['eu', 'world', countries.NGA, countries.JPN, countries.BRA]) assert.ok(new Set(tones({ population })).size > 3);
  assert.deepEqual([...new Set(tones({ look: { tones: [0, 0, 1, 0, 0] } }))], [3]);
  const own = definePopulation({ ...populations.europe, look: { tones: [0, 1, 0, 0, 0], fair: 0 } });
  assert.ok(samplePeople({ population: own, count: 50 }).every(p => p.look.tone === 2 && !p.look.fair));
  assert.throws(() => samplePeople({ look: { tones: [1, 2] } }), /five shares/);
  assert.throws(() => samplePeople({ look: { fair: 2 } }), /0 to 1/);
});

// Figures that played no part in the tables: measured adults of the Health
// Survey for England 2022.
test('the United Kingdom matches an independent survey', () => {
  for (const [sex, stature, bmi] of [['female', 1.623, 27.6], ['male', 1.762, 27.6]]) {
    const people = samplePeople({ population: countries.GBR, sex, count: 4000 });
    near(mean(column(people, 'stature')), stature, .012, sex + ' stature');
    near(mean(column(people, 'bmi')), bmi, .7, sex + ' BMI');
  }
});

test('dimensions go together as they do in people', () => {
  for (const sex of ['female', 'male']) {
    const people = samplePeople({ sex, age: [25, 45], count: 4000 }), at = name => column(people, name);
    near(link(at('stature'), at('sittingHeight')), .78, .08, sex + ' stature and sitting height');
    near(link(at('stature'), at('poplitealHeight')), .8, .1, sex + ' stature and popliteal height');
    near(link(at('bmi'), at('waistCircumference')), .88, .08, sex + ' BMI and waist');
    assert.ok(Math.abs(link(at('stature'), at('bmi'))) < .15, 'stature says little about BMI');
    near(mean(at('span').map((v, i) => v / at('stature')[i])), sex === 'female' ? 1.006 : 1.025, .012, sex + ' span over stature');
    near(mean(at('weight').map((v, i) => v / at('stature')[i] ** 2 / at('bmi')[i])), 1, 1e-9, 'weight');
  }
});

test('every limit holds for every person, alone and together', () => {
  const age = [65, 90], options = { age, percentiles: { thumbTipReach: [5, 95] } };
  const [least, most] = [5, 95].map(p => percentile('thumbTipReach', p, { age }));
  const people = samplePeople({ ...options, count: 200 });
  for (const p of people) {
    assert.ok(p.age >= 65 && p.age <= 90);
    assert.ok(p.dimensions.thumbTipReach >= least - 1e-6 && p.dimensions.thumbTipReach <= most + 1e-6);
  }
  const strict = samplePeople({ count: 200, sex: 'female', limits: { stature: [1.5, 1.6], bmi: [30, 40] }, percentiles: { sittingHeight: [0, 30] } });
  const low = percentile('sittingHeight', 30, { sex: 'female' });
  for (const { sex, dimensions: d } of strict)
    assert.ok(sex === 'female' && d.stature >= 1.5 && d.stature <= 1.6 && d.bmi >= 30 && d.bmi <= 40 && d.sittingHeight <= low + 1e-6);
  assert.equal(samplePeople({ count: 40, women: .25 }).filter(p => p.sex === 'female').length, 10);
});

test('a percentile and its rank undo each other, for one sex and for both', () => {
  for (const options of [{}, { sex: 'male', age: [20, 30] }, { population: countries.VNM, age: [40, 80] }]) for (const p of [1, 5, 50, 95, 99])
    near(percentileOf('buttockKneeLength', percentile('buttockKneeLength', p, options), options), p, .05, 'P' + p);
  const people = samplePeople({ count: 4000 }), limit = percentile('hipBreadthSitting', 90);
  near(people.filter(p => p.dimensions.hipBreadthSitting < limit).length / 40, 90, 1.5, 'share below P90');
});

test('known dimensions are kept and pull the others along', () => {
  const [tall, short] = [1.8, 1.5].map(stature => typicalPerson({ sex: 'female', age: 40, given: { stature, bmi: 24 } }).dimensions);
  near(tall.stature, 1.8, 1e-9, 'stature');
  near(tall.weight, 24 * 1.8 ** 2, 1e-6, 'weight');
  assert.ok(tall.poplitealHeight > short.poplitealHeight + .05 && tall.sittingHeight > short.sittingHeight + .09);
  const people = samplePeople({ count: 30, given: { sittingHeight: .86 } });
  for (const p of people) near(p.dimensions.sittingHeight, .86, 1e-9, 'sitting height');
  assert.ok(spread(column(people, 'stature')) > .02, 'the rest still varies');
});

test('older people walk like people of their age, height and strength', () => {
  const mean = (list, of) => list.reduce((a, p) => a + of(p), 0) / list.length;
  const speed = p => p.walker.speed, strength = p => p.walker.strength;
  // NHANES 1999-2002, everybody of that age: 1.00 and 0.72 m/s.
  const [sixties, eighties] = [[60, 69.9], [80, 89]].map(age => samplePeople({ population: 'world', sex: 'female', age, count: 300, seed: 5, aids: false }));
  assert.ok(Math.abs(mean(sixties, speed) - 1) < .05, 'sixties ' + mean(sixties, speed));
  assert.ok(Math.abs(mean(eighties, speed) - .72) < .06, 'eighties ' + mean(eighties, speed));
  assert.ok(mean(sixties, strength) > 1.15 * mean(eighties, strength));
  const ranked = [...sixties].sort((a, b) => strength(a) - strength(b));
  assert.ok(mean(ranked.slice(200), speed) - mean(ranked.slice(0, 100), speed) > .06, 'the strong walk faster');
  assert.ok([...sixties, ...eighties].every(p => p.walker.age === p.age && speed(p) >= .3 && strength(p) >= .3));
  assert.deepEqual(samplePeople({ age: 30 })[0].walker, { age: 30 });
  const typical = age => typicalPerson({ sex: 'male', age }).walker;
  assert.ok(typical(60).speed > typical(80).speed && typical(60).strength > typical(80).strength);
});

test('aids are as common as the surveys counted them', () => {
  const share = (options, test) => { const people = samplePeople({ count: 20000, ...options }); return 100 * people.filter(test).length / people.length; };
  const walks = p => p.aid && p.aid.type !== 'pram';
  // France 2022, everybody with a mobility aid: 9.2% from 60 up, 1.0% at 25 to 59.
  near(share({ age: [60, 95] }, walks), 9.2, .8, '60 and over');
  near(share({ age: [25, 59.9] }, walks), 1, .25, '25 to 59');
  // United States 2022 to 2024, women of 85 and over: 56.5%.
  near(share({ population: countries.USA, sex: 'female', age: [85, 95] }, walks), 56.5, 8, 'the oldest American women');
  near(share({}, p => p.aid?.type === 'pram'), 1.1, .3, 'prams');
  assert.equal(share({ age: [60, 95] }, p => p.aid?.type === 'pram'), 0);
});

test('aids can be chosen, leave the bodies alone and go to slow walkers', () => {
  const [plain, own] = [false, { rollator: .25, wheelchair: [0, 0, 0, 0, 0, .5, .5, .5], pushed: 1 }].map(aids => samplePeople({ count: 2000, age: [70, 90], seed: 4, aids }));
  assert.ok(plain.every(p => !p.aid));
  own.forEach((p, i) => assert.deepEqual(p.dimensions, plain[i].dimensions));
  const using = type => own.filter(p => p.aid?.type === type);
  near(using('rollator').length / 20, 25, 3, 'rollators');
  near(using('wheelchair').length / 20, 50, 3, 'wheelchairs');
  assert.ok(using('wheelchair').every(p => p.aid.pushed && p.walker.speed === undefined));
  const speed = list => list.reduce((sum, p) => sum + p.walker.speed, 0) / list.length;
  assert.ok(speed(own.filter(p => !p.aid)) > speed(using('rollator')) + .1);
  assert.ok(samplePeople({ count: 9, aids: { pram: 1 } }).every(p => p.aid.type === 'pram'));
  assert.throws(() => samplePeople({ aids: { hoverboard: 1 } }), /hoverboard/);
  assert.throws(() => samplePeople({ aids: { stick: 5 } }), /stick/);
  assert.throws(() => samplePeople({ aids: 'mars' }), /mars/);
});

test('a survey of your own replaces what it measured', () => {
  const own = definePopulation({ ...populations.europe, id: 'drivers', male: { ...populations.europe.male, dimensions: { sittingHeight: { mean: .95, sd: .045 } } } });
  const people = samplePeople({ population: own, sex: 'male', count: 3000 }), plain = samplePeople({ sex: 'male', count: 3000 });
  near(mean(column(people, 'sittingHeight')), .95, .003, 'mean');
  near(spread(column(people, 'sittingHeight')), .045, .003, 'spread');
  near(mean(column(people, 'stature')), mean(column(plain, 'stature')), .003, 'stature has its own table');
  assert.ok(mean(column(people, 'eyeHeightSitting')) > mean(column(plain, 'eyeHeightSitting')) + .01, 'eye height follows');
});

test('unknown names, impossible limits and seeds that are no numbers are refused', () => {
  for (const seed of ['anna', 1.5]) for (const call of [() => samplePeople({ seed }), () => appearanceOf(typicalPerson({ sex: 'female', age: 40 }), { seed })]) assert.throws(call, /seed as a whole number/);
  assert.throws(() => samplePeople({ population: 'atlantis' }), /Unknown population/);
  assert.throws(() => samplePeople({ limits: { tail: [0, 1] } }), /tail/);
  assert.throws(() => samplePeople({ given: { weight: 70 } }), /weight/);
  assert.throws(() => samplePeople({ limits: { stature: [3, 4] } }), /Nobody/);
  assert.throws(() => definePopulation({ female: {} }), /female and male|Expected/);
  assert.throws(() => typicalPerson({ sex: 'male', age: 12 }), RangeError);
});

test('199 countries and three regions are complete', () => {
  const list = Object.values(countries);
  assert.equal(list.length, 199);
  for (const population of [...list, ...Object.values(populations)]) for (const sex of ['female', 'male']) {
    const { stature, bmi } = typicalPerson({ population, sex, age: 45 }).dimensions;
    assert.ok(stature > 1.45 && stature < 1.86 && bmi > 18 && bmi < 39, population.id + ' ' + sex + ' ' + stature + ' ' + bmi);
  }
});
