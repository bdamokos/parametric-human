// Hands on the landmarks of a dressed body, measured on the meshes as drawn.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createLandmarkContact } from 'parametric-human/solvers/landmark-contact';
import { drawn } from './support/drawn-contact.mjs';

const folder = process.env.HUMAN_BASES;
const layered = { build: 'lean', hair: 'short', wardrobe: ['oxford_shirt', 'peacoat', 'chinos'], accessories: ['glasses', 'hearing_aid'] };
// `out` is the way into the air, for the check alone.
const figures = [
  ['female', layered, [
    { landmark: 'chest', action: 'press', out: [0, 0, 1], on: 'cloth' },
    { landmark: 'temple', out: [-1, 0, 0], on: 'skin', beside: /glasses/ },
    { landmark: 'opposite_wrist', action: 'hold', out: [0, 1, 0] },
  ]],
  ['male', { build: 'broad', wardrobe: ['basic_top', 'jeans'] }, [
    { landmark: 'chin', action: 'hold', out: [0, -.5, 1], on: 'skin' },
    { landmark: 'shoulder', hand: 'left', out: [-.6, .3, 1], on: 'cloth' },
    { landmark: 'opposite_palm', out: [0, 1, .3], on: 'skin' },
  ]],
];
for (const [family, recipe, contacts] of figures) test(`landmarks of a dressed ${family} body are met, and the report says how`, { skip: !folder && 'set HUMAN_BASES' }, async t => {
  const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), recipe), contact = createLandmarkContact(human), pose = { joints: { head: { yaw: 6 } } };
  t.after(() => human.dispose());
  human.setPose(pose);
  const state = () => ['hand_l', 'hand_r', 'index_03_r', 'head'].flatMap(name => human.bones[name].matrixWorld.elements);
  const before = state();
  assert.throws(() => contact.solve({ landmark: 'elbows' }), /Unknown landmark elbows\. Expected one of nose,/);
  assert.throws(() => contact.solve({ landmark: 'chin', action: 'poke' }), RangeError);
  assert.throws(() => contact.plan({ landmark: 'chin', place: 'nose' }), RangeError);
  for (const { out, on, beside, ...asked } of contacts) {
    const said = contact.solve(asked, { pose }), name = asked.landmark;
    assert.ok(state().every((x, i) => Math.abs(x - before[i]) < 1e-6), name + ': solving moves the figure');
    assert.ok(said.reached, `${name} is not reached: ${JSON.stringify({ ...said, pose: undefined, using: undefined })}`);
    if (on) assert.equal(said.surface.kind, on, name);
    assert.ok(said.rests.length, name + ': nothing rests');
    if (beside) assert.ok(Object.entries(said.clear).some(([thing, gap]) => beside.test(thing) && gap > -.0005), `${name}: ${JSON.stringify(said.clear)}`);
    human.setPose(said.pose);
    const { sink, gap, into } = drawn(human, said.hand[0], out);
    t.diagnostic(`${name}: sinks ${(sink * 1e3).toFixed(1)} mm into ${into}, nearest ${(gap * 1e3).toFixed(1)} mm`);
    assert.ok(sink < .002, `${name}: sinks in by ${sink} m`);
    assert.ok(gap < .001, `${name}: hovers ${gap} m away`);
    human.setPose(pose);
  }
});

test('contacts of one hand follow each other in time', { skip: !folder && 'set HUMAN_BASES' }, async t => {
  const human = assembleHuman(await loadHuman(join(folder, 'female_base.glb')), { wardrobe: ['basic_top', 'jeans'] }), contact = createLandmarkContact(human);
  t.after(() => human.dispose());
  const plan = contact.plan([{ landmark: 'temple', action: 'brush', cycles: 2 }, { landmark: 'chin', action: 'hold', start: 2.4, hold: 1 }], { pose: {} }), [first, second] = plan.tracks;
  assert.ok(plan.contacts.every(({ reached }) => reached) && plan.tracks.every(({ reached }) => reached));
  assert.ok(first.release < second.contact);
  human.setPose(plan.pose(second.contact + .5));
  const { sink, gap } = drawn(human, 'r', [0, -.5, 1]);
  assert.ok(sink < .002 && gap < .001, `sinks ${sink}, hovers ${gap}`);
});
