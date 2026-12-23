import assert from 'node:assert/strict';
import { access } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { evaluateSitToStandPose, planSitToStand, prepareClothes } from 'parametric-human/solvers';
import { lapCrew } from '../src/shared/lap-solver.mjs';
import { slowness, spent } from './support/work.mjs';

const folder = process.env.HUMAN_BASES, file = folder && join(folder, 'female_base.glb');
const missing = folder ? await access(file).then(() => false, () => 'no female base in HUMAN_BASES') : 'set HUMAN_BASES to a folder of generated bases';

// Each change that makes a fold a little dearer is easy to miss: a visitor then
// waits longer for the clothes, and a pose that asks for a fold holds up the
// page for longer.
test('a skirt under a jacket is ready to sit down in within its time', { skip: missing }, async t => {
  const figure = assembleHuman(await loadHuman(file), { family: 'female', build: 'athletic', wardrobe: ['oxford_shirt', 'blazer', 'pleated_skirt'] }), { send } = lapCrew;
  t.after(() => { lapCrew.send = send; figure.dispose(); });
  // All of it on this thread, whose time is counted.
  lapCrew.send = () => null;
  const plan = planSitToStand({ skeleton: figure.skeleton, direction: 'sit', assistance: 'thigh_push' });
  const poses = [.55, .75, 1].map(share => () => evaluateSitToStandPose(figure.skeleton, plan, share * plan.duration));
  // What is made once for a figure is not counted.
  poses[0]();
  const start = spent();
  await prepareClothes(figure, { poses, budget: 1e9 });
  const ready = (spent() - start) / slowness();
  t.diagnostic(ready.toFixed(0) + ' ms');
  assert.ok(ready < 8000, ready.toFixed(0) + ' ms');
});
