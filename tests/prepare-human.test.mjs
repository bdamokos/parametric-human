import assert from 'node:assert/strict';
import test from 'node:test';
import { assembleHuman, definePlugin, prepareHuman } from 'parametric-human';
import { syntheticHuman } from './support/synthetic.mjs';

const base = syntheticHuman(), recipe = { wardrobe: ['basic_top', 'jeans'], pose: { joints: { spine: { lean: 20 }, shoulder_l: { raise: 60 } } } };
// Every step has a turn of its own.
const turns = { budget: 1e-9, wait: async () => {} };
const numbers = human => [...human.skeleton.bones.map(bone => bone.matrixWorld.elements), ...human.lod.flat().flatMap(mesh => Object.values(mesh.geometry.attributes)).map(({ array }) => array)];

// Catches steps that depend on who else is assembled between them, and a page
// that stands still until the figure is there.
test('a figure prepared between frames is the one that comes at once, whatever goes on meanwhile', async () => {
  const plain = assembleHuman(base, recipe);
  let frames = 0, there;
  const human = await prepareHuman(base, recipe, { ...turns, async wait() {
    if (++frames === 40) there = assembleHuman(base, { wardrobe: ['basic_top'] });
    if (frames % 40 === 0) there.setPose({ joints: { head: { yaw: frames / 40 }, shoulder_r: { raise: frames / 8 } } });
  } });
  assert.ok(frames > 100, 'only ' + frames + ' steps');
  const all = numbers(plain), made = numbers(human);
  assert.equal(made.length, all.length);
  assert.ok(all.every((array, i) => array.length === made[i].length && array.every((v, k) => Object.is(v, made[i][k]))), 'another figure');
  for (const figure of [plain, there, human]) figure.dispose();
});

// Catches a stopped figure that keeps what it had begun, one that keeps the
// next from its turn, and an error or a wrong name that never reaches the caller.
test('figures come one after the other, and one that is stopped leaves nothing behind', async () => {
  const events = [], plugin = id => definePlugin({ id, install: () => { events.push(id); return { dispose: () => events.push('no ' + id) }; } });
  const stop = new AbortController(), leave = new AbortController();
  const first = prepareHuman(base, {}, { ...turns, plugins: [plugin('first')], signal: stop.signal, async wait() { if (events.length) stop.abort(new Error('gone')); } });
  const second = prepareHuman(base, {}, { ...turns, plugins: [plugin('second')], signal: leave.signal });
  const third = prepareHuman(base, {}, { ...turns, plugins: [plugin('third')] });
  leave.abort();
  await assert.rejects(second, { name: 'AbortError' });
  assert.deepEqual(events, [], 'whoever waits can leave at once');
  await assert.rejects(first, /gone/);
  assert.deepEqual(events, ['first', 'no first']);
  (await third).dispose();
  assert.deepEqual(events, ['first', 'no first', 'third', 'no third']);
  await assert.rejects(prepareHuman(base, { hat: 'top' }, turns), /Unknown .*hat/s);
  await assert.rejects(prepareHuman(base, {}, { ...turns, signall: null }), /signall/);
  await assert.rejects(prepareHuman(base, {}, { ...turns, signal: AbortSignal.abort() }), { name: 'AbortError' });
});
