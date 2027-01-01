// Habits planned between the frames of a page, against the same ones planned at once.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { bags } from '../src/shared/worn-handles.mjs';
import { planHabit, prepareHabit } from '../src/solvers/habits.mjs';
import { enableWardrobeStyling } from '../src/wardrobe/styling.mjs';
import { places } from './support/continuity.mjs';

const bases = process.env.HUMAN_BASES, skip = bases ? false : 'set HUMAN_BASES to a folder with built bases';
const dressed = async (sex, recipe) => { const human = assembleHuman(await loadHuman(join(bases, sex + '_base.glb')), recipe); human.setPose({}); return human; };
enableWardrobeStyling();
// Every number of a plan and of the poses along it.
function numbersOf({ duration, marks, samples, pose }) {
  const all = [];
  JSON.stringify([duration, marks, samples, Array.from({ length: 41 }, (_, i) => pose(i / 40 * duration))], (_, x) => { if (typeof x === 'number') all.push(x); return x; });
  return all;
}
const farthest = (a, b) => a.reduce((most, x, i) => Math.max(most, Math.abs(x - b[i])), 0);
function same(inTurns, atOnce, habit) {
  const [a, b] = [inTurns, atOnce].map(numbersOf);
  assert.equal(a.length, b.length, habit);
  // A second plan differs from the first by some 1e-8 even at once.
  assert.ok(farthest(a, b) < 1e-6, `${habit} is another plan in turns, by ${farthest(a, b)}`);
}

// A cut where the figure is not yet as the next step needs it makes another plan, and
// a search without one holds up the page.
test('a habit planned in turns is the one that is planned at once', { skip }, async () => {
  const human = await dressed('male', { age: 38, wardrobe: ['oxford_shirt', 'chinos', { id: 'denim_jacket', open: true }], accessories: ['rectangle_acetate', 'crossbody_bag', 'headphones_everyday', { id: 'gmt_watch', socket: 'wrist_l' }] });
  for (const [habit, least] of [['watch', 500], ['glasses_push', 2000], ['bag_adjust', 2000], ['headphones_adjust', 2000], ['jacket_close', 2000], ['glasses_away', 10000]]) {
    let turns = 0;
    const atOnce = planHabit(human, { habit });
    same(await prepareHabit(human, { habit }, { budget: 1e-6, wait() { turns++; } }), atOnce, habit);
    assert.ok(turns > least, `all of ${habit} in ${turns} turns`);
  }
  human.dispose();
});

// Plans that share a table or a scratch array spoil each other when they take turns. A bag
// that a stopped plan had in its hands no longer goes with the figure.
test('two figures plan at the same time, and one that stops stands as before', { skip }, async () => {
  const buds = ['ear_l', 'ear_r'].map(socket => ({ id: 'earbuds_stem', socket }));
  const two = [await dressed('female', { age: 32, hair: 'long_straight', wardrobe: ['breton', 'jeans'] }), await dressed('male', { age: 30, hair: 'short', wardrobe: ['basic_top', 'jeans'], accessories: [...buds, 'crossbody_bag'] })];
  const [, human] = two, [bag] = bags.get(human.skeleton).values(), leaning = { joints: { spine: { lean: 12, twist: 15 } } }, seen = () => { const all = []; JSON.stringify([places(human), bag.straps.map(({ frames }) => frames.map(({ p }) => p))], (_, x) => { if (typeof x === 'number') all.push(x); return x; }); return all; };
  const stood = seen(), stop = new AbortController();
  human.setPose(leaning);
  const leant = seen();
  human.setPose({});
  let turns = 0;
  await assert.rejects(prepareHabit(human, { habit: 'bag_adjust' }, { budget: 1e-6, signal: stop.signal, wait() { if (++turns === 3000) stop.abort(new Error('not wanted')); } }), /not wanted/);
  assert.ok(farthest(seen(), stood) < 1e-6, 'the figure is left in a pose of the plan, by ' + farthest(seen(), stood));
  human.setPose(leaning);
  assert.ok(farthest(seen(), leant) < 1e-6, 'the bag stays behind, by ' + farthest(seen(), leant));
  human.setPose({});

  const habits = ['hair_tuck', 'earbud_out'].map(habit => ({ habit })), wait = () => new Promise(setImmediate), atOnce = two.map((human, i) => planHabit(human, habits[i]));
  (await Promise.all(two.map((human, i) => prepareHabit(human, habits[i], { budget: 1e-6, wait })))).forEach((plan, i) => same(plan, atOnce[i], habits[i].habit));
  // Nobody waits for the plan of a figure that is gone.
  let more = 0;
  await assert.rejects(prepareHabit(human, { habit: 'bag_adjust' }, { budget: 1e-6, wait() { if (++more === 50) human.dispose(); } }), /disposed/);
  assert.ok(more < 60, `planned on for ${more} turns`);
  two[0].dispose();
});
