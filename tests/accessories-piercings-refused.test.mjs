// Piercings are for adults, whichever way one asks for them.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { assembleHuman, definePlugin, pierces } from 'parametric-human';
import { assembleChild } from 'parametric-human/children';
import { loadChild } from 'parametric-human/node';
import { parts } from '../src/accessories/piercings.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const folder = process.env.HUMAN_BASES, young = folder ? (await readdir(folder)).filter(file => file.startsWith('child_')) : [];
const place = { position: [0, 1.6, .08], normal: [0, 0, 1], tangent: [0, 1, 0], biteMm: 8, bone: 'head' }, bar = { kind: 'curved_barbell' };

for (const file of young.slice(0, 2)) test(file + ' takes no piercings', async () => {
  const base = await loadChild(join(folder, file));
  assert.throws(() => assembleChild(base, { accessories: ['nostril_stud'] }), /accessories/);
  const child = assembleChild(base, {});
  for (const [id, part] of Object.entries(parts)) {
    assert.throws(() => part.install({ figure: child, socket: part.sockets[0], options: {} }), { name: 'RangeError', message: /adult figures only.*child/ }, id);
  }
  child.dispose();
});

for (const file of young.slice(0, 2)) test(file + ' takes no piercing at a site of its own either', async () => {
  const base = await loadChild(join(folder, file)), child = assembleChild(base, {}), before = child.lod.map(list => list.length), refusal = { name: 'RangeError', message: /adult figures only.*child/ };
  // The refusal comes before a look at the rest of the call.
  assert.throws(() => pierces(child, { site: place, hardware: bar }), refusal);
  assert.throws(() => pierces(child, {}), refusal);
  assert.throws(() => pierces.paint({ figure: child, tone: { melanin: 1 } }, { site: place }), refusal);
  assert.deepEqual(child.lod.map(list => list.length), before);
  const own = definePlugin({ id: 'own', install: ({ figure }) => void pierces(figure, { site: place, hardware: bar }) });
  assert.throws(() => own.install({ figure: child }), refusal);
  child.dispose();
  // A child takes no plugins at all, and an adult base no age below 18 with this one.
  assert.throws(() => assembleChild(base, {}, { plugins: [own] }), /plugins/);
  assert.throws(() => assembleHuman(syntheticHuman(), { age: 17 }, { plugins: [own] }), { name: 'RangeError', message: /age 17/ });
});
