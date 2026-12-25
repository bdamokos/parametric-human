import assert from 'node:assert/strict';
import { access } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { evaluateSitToStandPose, planSitToStand, prepareClothes } from 'parametric-human/solvers';
import { lapCrew } from '../../src/shared/lap-solver.mjs';
import { shoulderCrew } from '../../src/wardrobe/shoulder-shell.mjs';
import { tieCrew } from '../../src/wardrobe/shoulder-ties.mjs';
import { sleeveCrew } from '../../src/wardrobe/sleeve-shell.mjs';
import { trunkCrew } from '../../src/wardrobe/trunk-solver.mjs';
import { slowness, spent } from '../support/work.mjs';

const folder = process.env.HUMAN_BASES, file = folder && join(folder, 'female_base.glb');
const missing = folder ? await access(file).then(() => false, () => 'no female base in HUMAN_BASES') : 'set HUMAN_BASES to a folder of generated bases';

// Each change that makes a fold a little dearer is easy to miss: a visitor then
// waits longer for the clothes, and a pose that asks for a fold holds up the
// page for longer. The same goes for the search that lays the hands on them.
test('a skirt under a jacket is ready to sit down in within its time, and the hands lie on it within a frame', { skip: missing }, async t => {
  const figure = assembleHuman(await loadHuman(file), { family: 'female', build: 'athletic', wardrobe: ['oxford_shirt', 'blazer', 'pleated_skirt'] });
  const crews = [lapCrew, shoulderCrew, sleeveCrew, tieCrew, trunkCrew], sent = crews.map(({ send }) => send);
  t.after(() => { crews.forEach((crew, i) => { crew.send = sent[i]; }); figure.dispose(); });
  // All of it on this thread, whose time is counted.
  for (const crew of crews) crew.send = () => null;
  const plan = planSitToStand({ skeleton: figure.skeleton, direction: 'sit', assistance: 'thigh_push' });
  const poses = [.55, .75, 1].map(share => () => evaluateSitToStandPose(figure.skeleton, plan, share * plan.duration));
  // What is made once for a figure is not counted.
  poses[0]();
  const start = spent();
  await prepareClothes(figure, { poses, budget: 1e9 });
  const ready = (spent() - start) / slowness();
  t.diagnostic(ready.toFixed(0) + ' ms');
  assert.ok(ready < 8000, ready.toFixed(0) + ' ms');

  // Once ready, a frame with the hands on the lap has to fit between two others.
  const round = () => {
    const from = spent();
    for (let k = 0; k < 12; k++) evaluateSitToStandPose(figure.skeleton, plan, (.9 + .1 * k / 11) * plan.duration);
    return (spent() - from) / 12 / slowness();
  };
  await prepareClothes(figure, { poses: Array.from({ length: 12 }, (_, k) => () => evaluateSitToStandPose(figure.skeleton, plan, (.9 + .1 * k / 11) * plan.duration)), budget: 1e9 });
  round();
  const frame = Math.min(...Array.from({ length: 5 }, round));
  t.diagnostic(frame.toFixed(1) + ' ms a frame');
  assert.ok(frame < 40, frame.toFixed(1) + ' ms a frame');
});
