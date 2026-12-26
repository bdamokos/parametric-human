import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman, contract, definePlugin } from 'parametric-human';
import { expectAdult, growHair } from 'parametric-human/body-hair';
import { assembleBaby } from 'parametric-human/babies';
import { assembleChild } from 'parametric-human/children';
import { loadBaby, loadChild } from 'parametric-human/node';
import { samplePeople } from 'parametric-human/population';
import { appearanceOf } from 'parametric-human/population/bodies';
import { bodyHairOf } from '../src/body-hair/people.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const asked = [], tuft = definePlugin({ id: 'tuft', install: context => growHair(context, { grow(spot) {
  asked.push(spot);
  return { density: 5, length: 10, width: .06, flow: new Vector3(0, -1, 0) };
} }) });
const paint = definePlugin({ id: 'paint', skin: () => [{ at: 'shin_l', reach: 10, paint: () => ({ blood: .1 }) }] });

test('no figure under 18 years has body hair, a shaved skin or hair from a plugin', () => {
  const young = syntheticHuman();
  young.scene.userData[contract.asset.userDataKey].stage = 'child';
  for (const recipe of [{ bodyHair: .1 }, { bodyHair: 0 }, { shaving: { legs: 1 } }]) assert.throws(() => assembleHuman(young, recipe), /adult/);
  for (const plugin of [tuft, paint]) assert.throws(() => assembleHuman(young, {}, { plugins: [plugin] }), /adult|stage/);
  for (const age of [2, 13, 17, 17.9]) {
    for (const recipe of [{ bodyHair: .5 }, { shaving: { legs: 1 } }]) assert.throws(() => assembleHuman(syntheticHuman(), { age, ...recipe }), /adult|18/);
    assert.throws(() => assembleHuman(syntheticHuman(), { age }, { plugins: [tuft] }), /adult|18/);
    assert.throws(() => bodyHairOf({ sex: 'male', age }, 5), /18/);
  }
  assert.throws(() => expectAdult({ meta: { stage: 'child' } }), /adult/);
  assert.throws(() => expectAdult({}), /adult/);
  assert.equal(asked.length, 0);
});

test('sampled children have neither, and adults keep to the fields of a recipe', () => {
  const people = samplePeople({ count: 400, seed: 4, children: { share: .5, ages: [4, 17] }, babies: .2 });
  let adults = 0;
  for (const person of people) {
    if (person.child || person.baby) assert.doesNotMatch(JSON.stringify(person), /bodyHair|shaving|facialHair/);
    else if (appearanceOf(person).bodyHair) adults++;
  }
  assert.ok(adults > 100 && adults < 300);
});

test('nothing in the folder of body hair knows children, and children know nothing of it', async () => {
  const folder = new URL('../src/body-hair/', import.meta.url), young = new URL('../src/children/', import.meta.url);
  for (const file of await readdir(folder)) assert.doesNotMatch(await readFile(new URL(file, folder), 'utf8'), /children\//, file);
  for (const file of (await readdir(young)).filter(name => name.endsWith('.mjs'))) assert.doesNotMatch(await readFile(new URL(file, young), 'utf8'), /body-hair\//, file);
});

const folder = process.env.HUMAN_BASES, files = folder ? (await readdir(folder)).filter(name => /^(child_\d+(_\w+)?|baby)\.glb$/.test(name)) : [];
for (const file of files) test(file + ' takes no body hair, no shaving and no hair from a plugin', async () => {
  const baby = file === 'baby.glb', base = await (baby ? loadBaby : loadChild)(join(folder, file)), assemble = baby ? assembleBaby : assembleChild;
  for (const [recipe, reason] of [[{ bodyHair: .1 }, /bodyHair/], [{ bodyHair: 0 }, /bodyHair/], [{ shaving: { legs: 1 } }, /shaving/], [{ shaving: {} }, /shaving/]]) assert.throws(() => assemble(base, recipe), reason);
  for (const plugin of [tuft, paint]) assert.throws(() => assemble(base, {}, { plugins: [plugin] }), /plugins/);
  // The base of a child is no base for the assembler of adults, whatever the recipe says.
  for (const recipe of [{}, { bodyHair: .5 }, { age: 30, bodyHair: .5 }]) assert.throws(() => assembleHuman(base, recipe, { plugins: [tuft] }), /human base/);
  assert.equal(asked.length, 0);
});
