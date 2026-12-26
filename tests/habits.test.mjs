// Small habits of the hands, measured on the meshes as drawn.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { readDial } from '../src/solvers/habit-watch.mjs';
import { HABITS, planHabit } from '../src/solvers/habits.mjs';
import { readEar } from '../src/solvers/tucked-hair.mjs';
import { places, smooth } from './support/continuity.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const bases = process.env.HUMAN_BASES, skip = bases ? false : 'set HUMAN_BASES to a folder with built bases';
const dressed = async (sex, recipe) => assembleHuman(await loadHuman(join(bases, sex + '_base.glb')), recipe);
const apart = (a, b) => a.elements.reduce((most, x, i) => Math.max(most, Math.abs(x - b.elements[i])), 0);

test('a habit that does not exist and values that make no sense are refused', () => {
  const human = assembleHuman(syntheticHuman());
  for (const options of [undefined, { habit: 'nap' }, { habit: 'watch', hand: 'both' }, { habit: 'watch', speed: 2 }, { habit: 'watch', reach: 0 }, { habit: 'watch', hold: -1 }, { habit: 'watch', start: '1' }, { habit: 'hair_tuck', keep: -1 }]) assert.throws(() => planHabit(human, options), RangeError);
});

// A dial that is read from the side, upside down, or under a cuff.
test('a look at the watch turns the dial to the eyes, clear of the sleeve', { skip }, async () => {
  const human = await dressed('male', { age: 38, wardrobe: ['oxford_shirt', 'chinos'], accessories: [{ id: 'gmt_watch', socket: 'wrist_l' }] });
  const plan = planHabit(human, { habit: 'watch' }), [{ contact, release }] = plan.tracks;
  plan.show((contact + release) / 2);
  const dial = readDial(human, 'l'), twelve = dial.normal.clone().cross(dial.three), eyes = human.bones.eye_l.getWorldPosition(new Vector3()).lerp(human.bones.eye_r.getWorldPosition(new Vector3()), .5), sight = eyes.clone().sub(dial.middle).normalize();
  assert.ok(dial.normal.dot(sight) > Math.cos(25 * Math.PI / 180), 'the dial faces away from the eyes');
  // Twelve o'clock points up in the picture of the eyes.
  const up = human.bones.head.localToWorld(new Vector3(0, 1, 0)).sub(human.bones.head.getWorldPosition(new Vector3())), high = up.addScaledVector(sight, -up.dot(sight)).normalize();
  assert.ok(twelve.addScaledVector(sight, -twelve.dot(sight)).normalize().dot(high) > Math.cos(25 * Math.PI / 180), 'the dial is not upright');
  assert.throws(() => planHabit(human, { habit: 'watch', hand: 'right' }), RangeError);
  smooth('watch', t => { plan.show(t); return places(human); }, { to: plan.duration, step: 1 / 20, fastest: 6 });
  human.dispose();
});

// Glasses that jump when the hand takes them, swim in the grip, or whose
// temples cut through the ear on the way.
test('glasses ride on the head until the grip, then in the hand', { skip }, async () => {
  const human = await dressed('female', { age: 32, hair: 'chignon', wardrobe: ['breton', 'jeans'], accessories: ['rectangle_acetate'] });
  const off = planHabit(human, { habit: 'glasses_off' }), on = planHabit(human, { habit: 'glasses_on' });
  const frame = human.socket('head').children.find(mesh => /^Accessory_rectangle_acetate/.test(mesh.material.name)), seen = name => human.bones[name].matrixWorld.clone().invert().multiply(frame.matrixWorld);
  for (const plan of [off, on]) {
    const { contact, whole, taken } = plan.marks, out = plan === off ? 1 : -1;
    assert.ok(plan.tracks[0].reached);
    assert.ok(taken.deep < .003, 'the fingers sink in at the grip');
    plan.show(contact - out);
    const worn = seen(out > 0 ? 'head' : 'hand_r');
    plan.show(contact - out * .02);
    assert.ok(apart(worn, seen(out > 0 ? 'head' : 'hand_r')) < 1e-4);
    plan.show(contact + out * .02);
    const held = seen(out > 0 ? 'hand_r' : 'head');
    plan.show(contact + out * whole * .7);
    assert.ok(apart(held, seen(out > 0 ? 'hand_r' : 'head')) < 1e-4);
    assert.ok(Math.max(...plan.marks.stations.map(({ most }) => most)) < .0015, 'the temples pass through the ear');
    smooth(out > 0 ? 'glasses off' : 'glasses on', t => { plan.show(t); return { ...places(human), frame: frame.getWorldPosition(new Vector3()) }; }, { to: plan.duration, step: 1 / 20, fastest: 6 });
  }
  human.dispose();
  const bare = await dressed('female', { age: 32 });
  assert.throws(() => planHabit(bare, { habit: 'glasses_off' }), RangeError);
  bare.dispose();
});

// Hair that still covers the ear, or that never comes back.
test('tucked hair uncovers the ear and falls back', { skip }, async () => {
  const human = await dressed('female', { age: 30, hair: 'long_straight' }), plan = planHabit(human, { habit: 'hair_tuck', hand: 'left', keep: 1 }), { release } = plan.marks;
  human.setPose({});
  const ear = readEar(human, 'l'), meshes = human.lod[0].filter(mesh => mesh.userData.groom), into = ear.bind.clone(), p = new Vector3();
  // Points of the hair that lie over the ear, seen from the side.
  const over = () => {
    const back = into.clone().multiply(human.bones.head.matrixWorld.clone().invert());
    let count = 0;
    for (const mesh of meshes) for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
      mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).applyMatrix4(back);
      if (p.y > ear.low && p.y < ear.top - .008 && p.z > ear.back + .008 && p.z < ear.lobe.z + .02 && p.x > ear.outer(p.y, p.z) - .002) count++;
    }
    return count;
  };
  const position = meshes.map(mesh => mesh.geometry.attributes.position.array.slice()), loose = over();
  plan.show(release + .5);
  assert.ok(loose > 50 && over() < .05 * loose, `${over()} of ${loose} points still cover the ear`);
  plan.show(plan.duration);
  meshes.forEach((mesh, i) => assert.deepEqual(mesh.geometry.attributes.position.array, position[i]));
  smooth('tuck', t => { plan.show(t); return { ...places(human), hair: mean(meshes) }; }, { to: plan.duration, step: 1 / 20, fastest: 6 });
  human.dispose();
  const short = await dressed('male', { age: 30, hair: 'short' });
  assert.throws(() => planHabit(short, { habit: 'hair_tuck' }), RangeError);
  short.dispose();
});
const mean = meshes => meshes.flatMap(({ geometry: { attributes: { position: { array } } } }) => [0, 1, 2].map(c => { let sum = 0; for (let i = c; i < array.length; i += 3) sum += array[i]; return 3 * sum / array.length; }));

// A bud that comes loose from the fingers, or a tip that stays in the ear.
test('an earbud goes with the fingers and back into the ear', { skip }, async () => {
  const human = await dressed('male', { age: 30, hair: 'short', wardrobe: ['basic_top', 'jeans'], accessories: ['ear_l', 'ear_r'].map(socket => ({ id: 'earbuds_stem', socket })) });
  const bud = human.socket('ear_r').children.find(mesh => mesh.isMesh), other = human.socket('ear_l').children.find(mesh => mesh.isMesh);
  for (const habit of ['earbud_out', 'earbud_in', 'earbud_adjust']) {
    const plan = planHabit(human, { habit, hold: .8 }), { contact, taken } = plan.marks;
    assert.ok(plan.tracks[0].reached && taken.deep < .003, habit);
    const seen = () => human.bones.hand_r.matrixWorld.clone().invert().multiply(bud.matrixWorld), out = habit === 'earbud_in' ? -1 : 1;
    plan.show(contact + out * .05);
    const held = seen();
    plan.show(contact + out * .4);
    assert.ok(apart(held, seen()) < 1e-4, habit);
    assert.ok(apart(human.socket('ear_l').matrixWorld, other.matrixWorld) < 1e-9, 'the other bud moves');
    smooth(habit, t => { plan.show(t); return { ...places(human), bud: bud.getWorldPosition(new Vector3()) }; }, { to: plan.duration, step: 1 / 20, fastest: 6 });
  }
  assert.throws(() => planHabit(human, { habit: 'earbud_adjust', hold: true }), RangeError);
  human.dispose();
});

test('every habit is listed', () => assert.ok(HABITS.includes('glasses_push') && HABITS.includes('hair_tuck')));
