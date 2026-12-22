// How closely figures match the people they stand for, as a Markdown table.
//   HUMAN_BASES=build node scripts/anthropometry/report.mjs ['{"count":40,"age":[65,90]}'] [any|sitting|standing] [people.json]
// The first argument goes to samplePeople. The last one keeps every person,
// recipe and residual.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadHuman } from '../../src/node/index.mjs';
import { TOLERANCE, appearanceOf, fitPerson } from '../../src/population/bodies.mjs';
import { DIMENSIONS, samplePeople } from '../../src/population/index.mjs';

const [, , options = '{"count":200,"seed":11}', posture = 'any', out] = process.argv;
const people = samplePeople({ count: 40, ...JSON.parse(options) }), bases = {};
for (const sex of ['female', 'male']) bases[sex] = await loadHuman(join(process.env.HUMAN_BASES ?? 'build', sex + '_base.glb'));
const fits = people.map(person => ({ person, ...fitPerson(bases[person.sex], person, { posture, recipe: appearanceOf(person) }) }));
const at = (list, share) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(share * list.length))];
console.log('| Dimension | Survey tolerance | Mean difference | Median distance | 95% within |\n| --- | ---: | ---: | ---: | ---: |');
for (const name of DIMENSIONS) {
  const unit = name === 'bmi' || name === 'weight' ? 1 : 1000, off = fits.map(f => unit * f.residuals[name]), size = off.map(Math.abs);
  const show = v => v.toFixed(unit === 1 ? 1 : 0).replace(/^-(0(\.0)?)$/, '$1');
  console.log('| ' + [name, name in TOLERANCE ? show(1000 * TOLERANCE[name]) : '', show(off.reduce((a, b) => a + b) / off.length), show(at(size, .5)), show(at(size, .95))].join(' | ') + ' |');
}
if (out) writeFileSync(out, JSON.stringify(fits));
