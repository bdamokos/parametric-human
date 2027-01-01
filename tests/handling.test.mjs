// Things that both hands take off, put on and hand over: glasses that fold,
// headphones, bags and jackets. Measured on the meshes as drawn.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { Line3, Matrix4, Ray, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { drapes } from '../src/shared/cloth.mjs';
import { bags } from '../src/shared/worn-handles.mjs';
import { enableWardrobeStyling } from '../src/wardrobe/styling.mjs';
import { closingFront } from '../src/solvers/front-cloth.mjs';
import { planHabit, prepareHabit } from '../src/solvers/habits.mjs';
import { places, smooth } from './support/continuity.mjs';

const bases = process.env.HUMAN_BASES, skip = bases ? false : 'set HUMAN_BASES to a folder with built bases';
const dressed = async (sex, recipe) => assembleHuman(await loadHuman(join(bases, sex + '_base.glb')), recipe);
enableWardrobeStyling();
const at = (human, name) => human.bones[name].getWorldPosition(new Vector3());
// The middle and the size of what is drawn of the meshes of an accessory, along the axes of `into`.
function drawn(human, name, into = new Matrix4()) {
  human.root.updateMatrixWorld(true);
  const low = new Vector3(9, 9, 9), high = low.clone().negate(), p = new Vector3();
  human.root.traverse(mesh => {
    if (!mesh.isMesh || !mesh.visible || !mesh.material.name.startsWith('Accessory_' + name) || !human.lod[0].some(one => one === mesh || one === mesh.parent)) return;
    const { index, attributes } = mesh.geometry, used = index ? new Set(index.array) : Array(attributes.position.count).keys();
    for (const i of used) { mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).applyMatrix4(into); low.min(p); high.max(p); }
  });
  return { middle: low.clone().lerp(high, .5), size: high.clone().sub(low) };
}
// The same as the head sees it.
const onHead = (human, name) => { human.root.updateMatrixWorld(true); return drawn(human, name, human.bones.head.matrixWorld.clone().invert()).middle; };
// How often a chain of joints goes through a closed line, by the fan round its middle.
function threads(human, loop, names) {
  const into = human.root.matrixWorld.clone().invert(), chain = names.map(name => at(human, name).applyMatrix4(into));
  const heart = loop.reduce((sum, p) => sum.add(p), new Vector3()).multiplyScalar(1 / loop.length), ray = new Ray(), hit = new Vector3();
  let count = 0;
  for (let k = 1; k < chain.length; k++) for (let i = 0; i < loop.length; i++) {
    const a = loop[i], b = loop[(i + 1) % loop.length];
    ray.origin.copy(chain[k - 1]);
    ray.direction.subVectors(chain[k], chain[k - 1]).normalize();
    if (ray.intersectTriangle(heart, a, b, false, hit) && hit.distanceTo(chain[k - 1]) < chain[k].distanceTo(chain[k - 1])) count += Math.sign(new Vector3().subVectors(a, heart).cross(new Vector3().subVectors(b, heart)).dot(ray.direction));
  }
  return Math.abs(count);
}
const arm = side => ['clavicle_', 'upperarm_', 'lowerarm_', 'hand_', 'middle_03_'].map(name => name + side);
const bagOf = human => [...bags.get(human.skeleton).values()][0];
const line = strap => strap.frames.map(({ p }) => p.clone());
const strapsOf = human => bagOf(human).straps.flatMap(strap => line(strap).flatMap(p => p.toArray()));
const farthest = (a, b) => a.reduce((most, x, i) => Math.max(most, Math.abs(x - b[i])), 0);
// Hands feel their way over cloth and straps in small steps.
const pace = { step: 1 / 15, fastest: 6, jump: 2e-3 };

// Without the thing a habit must say so, not wave empty hands or break.
test('a figure without the thing is told so', { skip }, async () => {
  const human = await dressed('male', { age: 38, wardrobe: ['breton', 'jeans'] });
  for (const habit of ['glasses_away', 'glasses_out', 'headphones_off', 'headphones_on', 'headphones_down', 'headphones_up', 'headphones_adjust', 'backpack_on', 'backpack_off', 'backpack_adjust', 'bag_on', 'bag_off', 'bag_adjust', 'jacket_close', 'jacket_open']) assert.throws(() => planHabit(human, { habit }), RangeError, habit);
  human.dispose();
});

// Temples that stay open in the pocket, glasses that never leave the face, or
// that come back in another place than they left.
test('glasses fold, go into the pocket and come back to where they were', { skip }, async () => {
  const human = await dressed('male', { age: 38, wardrobe: ['western_shirt', 'chinos'], accessories: ['rectangle_acetate'] });
  human.setPose({});
  const worn = drawn(human, 'rectangle_acetate'), home = onHead(human, 'rectangle_acetate'), away = planHabit(human, { habit: 'glasses_away' }), { contact, T } = away.marks;
  smooth('glasses away', t => { away.show(t); return places(human); }, { ...pace, to: away.duration });
  away.show(contact + T.entry);
  const folded = drawn(human, 'rectangle_acetate');
  assert.ok(Math.min(...folded.size.toArray()) < .06 && folded.size.length() < .8 * worn.size.length(), 'the temples have not folded: ' + folded.size.toArray().map(x => x.toFixed(3)));
  assert.ok(folded.middle.y < at(human, 'spine_01').y + .08, 'the glasses are not down at the pocket');
  human.setPose({});
  const out = planHabit(human, { habit: 'glasses_out' });
  out.show(out.duration);
  assert.ok(onHead(human, 'rectangle_acetate').distanceTo(home) < 1e-3, 'the glasses sit somewhere else afterwards');
  // Out of the pocket is the way back.
  for (const share of [.3, .6]) {
    away.show(share * away.duration);
    const there = at(human, 'hand_r');
    out.show((1 - share) * out.duration);
    assert.ok(there.distanceTo(at(human, 'hand_r')) < 1e-3, 'another way back');
  }
  // A cut where the figure is not yet as the next step needs it makes another plan,
  // and one that is missing holds up the page.
  const numbersOf = ({ duration, marks, samples, pose }) => {
    const all = [];
    JSON.stringify([duration, marks, samples, Array.from({ length: 41 }, (_, i) => pose(i / 40 * duration))], (_, x) => { if (typeof x === 'number') all.push(x); return x; });
    return all;
  };
  let turns = 0;
  const options = { habit: 'glasses_away' }, wait = () => { turns++; };
  human.setPose({});
  const inTurns = numbersOf(await prepareHabit(human, options, { budget: 1e-6, wait })), atOnce = numbersOf(away);
  assert.equal(inTurns.length, atOnce.length);
  assert.ok(farthest(inTurns, atOnce) < 1e-6, 'another plan in turns');
  assert.ok(turns > 10000, `the whole plan in ${turns} turns`);
  const stop = new AbortController(), before = places(human);
  turns = 0;
  await assert.rejects(prepareHabit(human, options, { budget: 1e-6, signal: stop.signal, wait() { if (++turns === 5000) stop.abort(new Error('not wanted')); } }), /not wanted/);
  assert.deepEqual(places(human), before, 'the figure is left in a pose of the plan');
  human.dispose();
});

// Headphones that cut through the head, fall short of the neck, or leave the hands behind.
test('headphones go down round the neck in both hands', { skip }, async () => {
  const human = await dressed('female', { age: 32, hair: 'chignon', wardrobe: ['breton', 'jeans'], accessories: ['headphones_everyday'] });
  human.setPose({});
  const worn = onHead(human, 'headphones_everyday'), down = planHabit(human, { habit: 'headphones_down' }), { contact, T } = down.marks;
  smooth('headphones down', t => { down.show(t); return { ...places(human), headphones: drawn(human, 'headphones_everyday').middle }; }, { ...pace, to: down.duration });
  down.show(contact);
  assert.ok(onHead(human, 'headphones_everyday').distanceTo(worn) < 4e-3, 'they move before the hands have them');
  for (const share of [.1, .35, .65, .95]) {
    down.show(contact + share * T.free);
    const { middle, size } = drawn(human, 'headphones_everyday');
    for (const side of ['l', 'r']) assert.ok(at(human, 'middle_02_' + side).distanceTo(middle) < size.length() / 2 + .05, `the ${side} hand has let go at ${share}`);
  }
  down.show(down.duration);
  const { middle } = drawn(human, 'headphones_everyday'), neck = at(human, 'neck_01');
  assert.ok(Math.hypot(middle.x - neck.x, middle.z - neck.z) < .1 && Math.abs(middle.y - neck.y) < .1, 'they do not lie round the neck');
  human.dispose();
});

// How near a line comes to the middle of an arm below the shoulder.
function besideArm(human, line, side) {
  const into = human.root.matrixWorld.clone().invert(), [a, b, c] = ['upperarm_', 'lowerarm_', 'hand_'].map(name => at(human, name + side).applyMatrix4(into)), near = new Vector3();
  return Math.min(...[new Line3(a.clone().lerp(b, .15), b), new Line3(b, c)].flatMap(bone => line.map(p => bone.closestPointToPoint(p, true, near).distanceTo(p))));
}
// A strap that ends up beside the arm instead of round it, or cuts through it on the
// way: each arm goes through its own loop once, one after the other.
for (const sex of ['male', 'female']) test(`a backpack goes on with one arm after the other through its straps, ${sex}`, { skip }, async () => {
  const human = await dressed(sex, { age: 38, wardrobe: ['western_shirt', 'chinos'], accessories: ['backpack'] });
  human.setPose({});
  // Every full pose lays the clothes anew, and a plan that asks for hundreds takes a minute.
  const { setPose } = human;
  let poses = 0;
  human.setPose = (...all) => { poses++; return setPose.apply(human, all); };
  const still = strapsOf(human), plan = planHabit(human, { habit: 'backpack_on' });
  human.setPose = setPose;
  assert.ok(poses < 40, `the plan posed the clothed figure ${poses} times`);
  const { straps } = bagOf(human), half = straps.length / 2;
  // The padded strap and the webbing below it, up to the bag.
  const through = side => { const [pad, , tail] = straps.slice(side === 'l' ? 0 : half); return threads(human, [...line(pad), ...line(tail).slice(8)], arm(side)); };
  const seen = Array.from({ length: 25 }, (_, i) => { plan.show(i / 24 * plan.duration); human.root.updateMatrixWorld(true); return [through('l'), through('r')]; });
  assert.deepEqual(seen.at(-1), [1, 1], 'the straps do not go round both arms: ' + seen.join(' '));
  assert.ok(seen[0].includes(0), 'both arms were through from the start');
  assert.ok(seen.some(([l, r]) => l !== r), 'both arms at once');
  assert.ok(farthest(strapsOf(human), still) < 1e-3, 'the straps end up elsewhere than on a figure that wears it');
  for (let t = 0; t < plan.duration; t += .05) { plan.show(t); human.root.updateMatrixWorld(true); for (const [k, side] of ['l', 'r'].entries()) { const near = besideArm(human, [0, 2].flatMap(n => line(straps[k * half + n])), side); assert.ok(near > .03, `the ${side} strap is ${(1000 * near).toFixed(0)} mm from the middle of the arm at ${t.toFixed(2)} s`); } }
  smooth('backpack on', t => { plan.show(t); return places(human); }, { ...pace, to: plan.duration });
  // A strap finds its way over the cloth in steps of about a millimetre. This adds up a row of places.
  smooth('straps', t => { plan.show(t); return { straps: strapsOf(human).filter((_, i) => i % 360 < 3) }; }, { step: 1 / 10, jump: 1e-2, to: plan.duration });
  human.dispose();
});

// A strap that hangs beside the head, or a bag that springs back when the hand lets go.
test('the strap of a bag goes over the head, and a tug leaves it as it was', { skip }, async () => {
  const human = await dressed('female', { age: 32, hair: 'chignon', wardrobe: ['breton', 'jeans'], accessories: ['crossbody_bag'] });
  human.setPose({});
  const still = strapsOf(human), plan = planHabit(human, { habit: 'bag_on' }), loop = () => threads(human, line(bagOf(human).straps[0]), ['spine_02', 'spine_03', 'neck_01', 'head']);
  plan.show(.2 * plan.duration);
  human.root.updateMatrixWorld(true);
  assert.equal(loop(), 0, 'the strap is round the neck too early');
  plan.show(plan.duration);
  human.root.updateMatrixWorld(true);
  assert.equal(loop(), 1, 'the strap is not round the neck');
  assert.ok(farthest(strapsOf(human), still) < 1e-3, 'the strap ends up elsewhere than on a figure that wears it');
  const tug = planHabit(human, { habit: 'bag_adjust' }), moved = Array.from({ length: 21 }, (_, i) => { tug.show(i / 20 * tug.duration); return farthest(strapsOf(human), still); });
  assert.ok(Math.max(moved[0], moved.at(-1)) < 1e-3, 'the strap does not go back');
  assert.ok(Math.max(...moved) > .008, 'the strap does not follow the hand');
  smooth('bag adjust', t => { tug.show(t); return { ...places(human), strap: strapsOf(human).filter((_, i) => i % 180 < 3) }; }, { ...pace, jump: 5e-3, to: tug.duration });
  human.dispose();
});

// Fronts that close all at once or from the throat, a jacket that springs open with the next pose
// or habit, and cloth that stays bent after it is undone.
test('a jacket closes from the hem up, and hangs open again as before', { skip }, async () => {
  const human = await dressed('male', { age: 38, wardrobe: ['breton', { id: 'denim_jacket', open: true }, 'chinos'], accessories: ['rectangle_acetate'] });
  human.setPose({});
  const front = closingFront(human), cloth = () => front.pieces.map(({ geometry }) => geometry.attributes.position.array.slice()), open = cloth();
  const gap = (share, y) => front.edge(share, 1, y).distanceTo(front.edge(share, -1, y)), low = front.hem + .02, high = front.hem + .85 * (front.top - front.hem);
  assert.ok(gap(0, low) > .06 && gap(0, high) > .03, 'it was not open');
  assert.ok(gap(1.1, low) < .02 && gap(1.1, high) > .02, `closed at ${gap(1.1, low).toFixed(3)} below and ${gap(1.1, high).toFixed(3)} above`);
  assert.ok(gap(2, high) < .02, 'still open at the chest');
  const plan = planHabit(human, { habit: 'jacket_close' }), [list] = open, rim = Array.from({ length: list.length / 3 }, (_, i) => i).filter(i => Math.abs(list[3 * i]) < .1 && list[3 * i + 2] > .08 && i % 40 === 0);
  assert.ok(rim.length > 20);
  smooth('jacket', t => { plan.show(t); return { ...places(human), cloth: rim.flatMap(i => [0, 1, 2].map(c => front.pieces[0].geometry.attributes.position.array[3 * i + c])) }; }, { ...pace, to: plan.duration });
  plan.show(plan.duration);
  const shut = cloth(), stays = when => cloth().forEach((array, k) => assert.ok(farthest(array, shut[k]) < 1e-3, 'the jacket springs open ' + when));
  assert.ok(shut.some((array, k) => farthest(array, open[k]) > .02), 'the cloth has not moved');
  human.setPose({});
  stays('in the next pose');
  drapes.get(human.skeleton).lay();
  stays('while the figure sits down, which lays the clothes without a pose');
  human.updateControls({});
  stays('with a control');
  const undo = planHabit(human, { habit: 'jacket_open' }), push = planHabit(human, { habit: 'glasses_push' });
  stays('while other habits are planned');
  push.show(0);
  stays('while another habit shows');
  undo.show(undo.duration);
  cloth().forEach((array, k) => assert.ok(farthest(array, open[k]) < 1e-3, 'it is not undone'));
  plan.show(plan.duration);
  human.setPose({});
  plan.show(0);
  cloth().forEach((array, k) => assert.equal(farthest(array, open[k]), 0, 'piece ' + k + ' stays bent'));
  human.dispose();
});
