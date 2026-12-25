import assert from 'node:assert/strict';
import test from 'node:test';
import { assembleHuman } from 'parametric-human';
import { prepareClothes } from 'parametric-human/solvers';
import { release } from '../support/release.mjs';
import { syntheticHuman } from '../support/synthetic.mjs';

const sit = (raise = 90, flex = 90, abduct = 5) => ({ joints: { hip_l: { raise, abduct }, hip_r: { raise, abduct }, knee_l: { flex }, knee_r: { flex } } });

test('a pose of prepared clothes has few folds left to solve', async () => {
  const [prepared, plain, named] = [0, 1, 2].map(() => {
    const figure = assembleHuman(syntheticHuman(), { wardrobe: ['a_line_skirt'] });
    release(figure);
    return figure;
  });
  let frames = 0;
  // The wearer moves on meanwhile, and sits before the work is over.
  const wait = async () => {
    if (++frames === 20) prepared.setPose(sit(70, 70));
    if (frames === 40) prepared.setPose({ joints: { hip_l: { raise: 25 } } });
  };
  await prepareClothes(prepared, { budget: 20, wait });
  const start = performance.now();
  prepared.setPose(sit(77, 101));
  const ready = performance.now() - start;
  plain.setPose(sit(77, 101));
  const solving = performance.now() - start - ready;
  assert.ok(ready < .5 * solving, 'still ' + ready + ' ms of ' + solving);
  // Named poses are ready after a small part of that work.
  const all = frames;
  frames = 100;
  await prepareClothes(named, { budget: 20, wait, poses: [sit(77, 101)] });
  assert.ok(frames - 100 < .5 * all, 'one pose takes ' + (frames - 100) + ' of ' + all + ' slices');
  const asked = performance.now();
  named.setPose(sit(77, 101));
  assert.ok(performance.now() - asked < .5 * solving, 'a named pose still has folds to solve');
});
