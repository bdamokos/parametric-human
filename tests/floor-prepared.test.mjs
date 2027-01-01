// Floor postures planned between frames: the cloth lies as in a plan made at once.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createFloorPosture, prepareFloorPosture, prepareFloorToStand, prepareStandToFloor, standToFloor } from 'parametric-human/solvers/floor-postures';
import { syntheticHuman } from './support/synthetic.mjs';

const bases = process.env.HUMAN_BASES, skip = !bases && 'set HUMAN_BASES to a folder of generated bases';
const shape = human => human.lod[0].filter(mesh => /^Garment_(bottom|outerwear)$/.test(mesh.material?.name)).map(mesh => mesh.geometry.attributes.position.array.slice());
const same = (a, b) => a.length > 0 && a.every((own, k) => own.every((v, i) => v === b[k][i]));

// Fails when a step of the plan is lost or taken twice between two turns.
test('a skirt under a coat lies the same in a posture and on the way down when planned between frames', { skip }, async () => {
  const human = assembleHuman(await loadHuman(join(bases, 'female_base.glb')), { wardrobe: ['basic_top', 'pleated_skirt', 'peacoat', 'chelsea_boot'] }), wait = async () => {};
  const drawn = (plan, show) => { show(plan); const now = shape(human); plan.dispose(); return now; };
  const sit = plan => plan.pose(), half = plan => plan.sample(.5 * plan.duration);
  assert.ok(same(drawn(createFloorPosture(human, { posture: 'side_sit' }), sit), drawn(await prepareFloorPosture(human, { posture: 'side_sit', wait }), sit)), 'sitting');
  assert.ok(same(drawn(standToFloor(human, { to: 'deep_squat' }), half), drawn(await prepareStandToFloor(human, { to: 'deep_squat', wait }), half)), 'on the way down');
  human.dispose();
});

// Fails when an option for the turns reaches the plan, or a stopped plan goes on.
test('a plan between frames checks its options and stops when told to', async () => {
  const human = assembleHuman(syntheticHuman(), { wardrobe: ['pleated_skirt'] });
  await assert.rejects(prepareFloorPosture(human, { posture: 'lotus' }), /cross_legged/);
  await assert.rejects(prepareFloorToStand(human, { chair: 1 }), /chair/);
  const stop = new AbortController();
  let turns = 0;
  await assert.rejects(prepareFloorPosture(human, { posture: 'one_knee', signal: stop.signal, wait: async () => { if (++turns === 3) stop.abort(new Error('enough')); } }), /enough/);
  assert.equal(turns, 3);
  // Whoever takes the figure away meanwhile hears so.
  turns = 0;
  await assert.rejects(prepareFloorPosture(human, { posture: 'one_knee', wait: async () => { if (++turns === 3) human.dispose(); } }), /This figure was disposed/);
});
