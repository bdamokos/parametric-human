import test from 'node:test';
import assert from 'node:assert/strict';
import { drawChild, childRecipe } from '../src/children/sample.mjs';
import { appearanceOf } from '../src/population/appearance.mjs';
import { countries } from '../src/population/countries.mjs';
import { samplePeople } from '../src/population/index.mjs';
import { createRandom } from '../src/population/math.mjs';
import { vaccineCountries, vaccineScarRates, vaccineScars } from '../src/population/vaccines.mjs';
import { skinTraits } from '../src/skin.mjs';

const kinds = ['bcg_scar', 'bcg_multipuncture_scar', 'smallpox_scar'];
const share = (n, test) => Array.from({ length: n }, (_, i) => test(Math.imul(i, 2654435761) >>> 0)).filter(Boolean).length / n;

test('vaccination scars are as common as the country and the year of birth say', () => {
  for (const country of ['ARG', 'AUS', 'BRA', 'CHN', 'COD', 'DNK', 'FRA', 'GBR', 'IND', 'JPN', 'POL', 'USA', 'ZAF']) for (const born of [1948, 1968, 1988, 2004]) {
    const rates = vaccineScarRates({ country, born }), n = 1500;
    for (const id of kinds) {
      // One BCG scar in a thousand has become a keloid.
      const expected = rates[id] ?? 0, found = share(n, hash => vaccineScars({ country, born, age: 90 }, hash).some(mark => mark.id === id));
      assert.ok(Math.abs(found - expected) <= .004 + 4 * Math.sqrt(expected * (1 - expected) / n), `${country} ${born} ${id}: ${found}, not ${expected}`);
    }
  }
  assert.ok(vaccineCountries.length >= 40);
});

test('nobody has a scar from a vaccine that was not given', () => {
  for (const country of [...vaccineCountries, 'TCD']) for (let born = 1984; born < 2026; born++) assert.equal(vaccineScarRates({ country, born }).smallpox_scar, 0);
  assert.equal(vaccineScarRates({ country: 'USA', born: 1973 }).smallpox_scar, 0);
  assert.deepEqual(Object.values(vaccineScarRates({ country: 'TCD', born: 1950 })), [null, null, null], 'no data');
  assert.deepEqual(vaccineScars({ country: 'TCD', born: 1950, age: 76 }, 1), []);
  // British children got it at school.
  assert.equal(vaccineScarRates({ country: 'GBR', born: 1990, age: 9 }).bcg_scar, 0);
  assert.ok(vaccineScarRates({ country: 'GBR', born: 1990, age: 15 }).bcg_scar > .5);
  assert.throws(() => vaccineScarRates({ country: 'Belgium', born: 1990 }), /three letters/);
  assert.throws(() => vaccineScarRates({ country: 'BEL' }), /born/);
});

test('skin tone changes only how often a BCG scar becomes a keloid', () => {
  let grown = 0;
  for (let hash = 0; hash < 4000; hash++) {
    const [light, dark] = [1, 5].map(tone => vaccineScars({ country: 'BRA', born: 1970, age: 56, tone }, hash * 7919));
    assert.equal(light.length, dark.length);
    grown += dark.filter((mark, i) => mark.id === 'keloid' && light[i].id === 'bcg_scar').length;
  }
  assert.ok(grown > 0 && grown < 20, String(grown));
});

test('sampled people carry the scars of the country where they grew up, and keep them', () => {
  const marks = person => (appearanceOf(person).skin.marks ?? []).filter(({ id }) => kinds.includes(id)), people = samplePeople({ population: countries.POL, count: 60, age: [30, 60] });
  assert.ok(people.every(({ grewUpIn }) => grewUpIn === 'POL'));
  assert.ok(share(60, hash => marks(people[hash % 60]).length) > .5);
  for (const person of people.slice(0, 20)) {
    assert.deepEqual(marks(person), marks(person));
    assert.deepEqual(marks({ ...person, grewUpIn: 'BEL' }).filter(({ id }) => id !== 'smallpox_scar'), []);
    // Nothing else about them changes with it.
    const rest = ({ skin: { marks = [], ...skin }, ...look }) => ({ ...look, ...skin, marks: marks.filter(({ at, id }) => at !== 'upper_arm' || id === 'cafe_au_lait') });
    assert.deepEqual(rest(appearanceOf(person)), rest(appearanceOf({ ...person, grewUpIn: undefined })));
    skinTraits(appearanceOf(person).skin);
  }
  assert.deepEqual(samplePeople({ count: 20, age: 70 }).flatMap(marks), [], 'a group of countries names none');
  const next = createRandom(3), children = Array.from({ length: 40 }, () => drawChild(next, { ages: [4, 13] })), scars = grewUpIn => children.flatMap(child => childRecipe({ ...child, grewUpIn }).skin?.marks ?? []);
  assert.ok(scars('POL').length > 20 && scars('POL').every(({ id }) => id === 'bcg_scar' || id === 'keloid'));
  assert.deepEqual([...scars('USA'), ...scars()], []);
});
