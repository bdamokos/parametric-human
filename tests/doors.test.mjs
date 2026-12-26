import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createDoor, doorAt, readDoor } from '../src/props/doors.mjs';
import { bodyCapsules } from '../src/solvers/body-capsules.mjs';
import { evaluateDoor, planDoor } from '../src/solvers/doors.mjs';
import { daily, posing, smooth } from './support/continuity.mjs';

const matrix = ({ position, quaternion }) => new Matrix4().compose(new Vector3(...position), new Quaternion(...quaternion), new Vector3(1, 1, 1));

test('a door description names what is wrong with it', () => {
  assert.throws(() => readDoor({ widht: 1 }), /Unknown door field widht/);
  assert.throws(() => readDoor({ width: 2 }), RangeError);
  assert.throws(() => readDoor({ opens: 'slide' }), /push/);
  assert.throws(() => readDoor({ hingeSide: 'top' }), /left/);
  assert.throws(() => readDoor({ handle: { type: 'latch' } }), /knob/);
  assert.throws(() => readDoor({ hinge: { x: 0, z: 0 }, yaw: 4 }), /either/);
  assert.throws(() => readDoor({ hinge: { x: 0 } }), TypeError);
});

test('the leaf turns about its hinges, away from the person or towards them', () => {
  for (const hingeSide of ['left', 'right']) for (const opens of ['push', 'pull']) for (const yaw of [0, 130]) {
    const door = readDoor({ hingeSide, opens, yaw, position: { x: 2, z: -1 } }), back = new Matrix4().makeRotationY(yaw * Math.PI / 180).setPosition(2, 0, -1).invert();
    const at = (angle, handle = 0) => new Vector3(...doorAt(door, { angle, handle }).handle.position).applyMatrix4(back), shut = at(0), open = at(90);
    assert.ok(Math.sign(shut.x) === (hingeSide === 'left' ? -1 : 1), 'the handle is not on the latch side');
    assert.ok(Math.sign(open.z) === (opens === 'push' ? 1 : -1) && Math.abs(open.z) > .7, 'the leaf turns the wrong way');
    // The free end of a lever goes down, towards the hinges.
    const { handle } = doorAt(door, { handle: 40 }), tip = new Vector3(hingeSide === 'left' ? .12 : -.12, 0, 0).applyMatrix4(matrix(handle));
    assert.ok(tip.y < shut.y - .07, 'the lever turns up');
    // The same opening told by its hinge.
    const hinge = new Vector3((hingeSide === 'left' ? 1 : -1) * door.width / 2, 0, 0).applyMatrix4(back.clone().invert()), same = readDoor({ hingeSide, opens, hinge: { x: hinge.x, z: hinge.z, yaw } });
    assert.ok(Math.hypot(same.position.x - 2, same.position.z + 1) < 1e-9);
  }
});

test('the drawn door stands where doorAt says', () => {
  for (const type of ['lever', 'knob', 'pull_bar']) {
    const spec = { hingeSide: 'right', opens: 'pull', yaw: 30, position: { x: 1, z: 2 }, handle: { type } }, prop = createDoor(spec), state = { angle: 50, handle: 20 };
    prop.set(state);
    const drawn = prop.handle.matrixWorld.elements, told = matrix(doorAt(spec, state).handle).elements;
    assert.ok(drawn.every((x, i) => Math.abs(x - told[i]) < 1e-6), type);
    prop.dispose();
  }
});

// The leaf and the frame as boxes, and the gap from a round limb to them. The
// leaf's box is worked out from doorAt, not from what the solver uses inside.
function gaps(door, state, capsules) {
  const left = door.hingeSide === 'left' ? 1 : -1, push = door.opens === 'push' ? 1 : -1, leaf = matrix(doorAt(door, state).leaf).invert();
  const wall = new Matrix4().makeRotationY(door.yaw * Math.PI / 180).setPosition(door.position.x, 0, door.position.z).invert(), p = new Vector3(), result = { leaf: [Infinity], frame: [Infinity] };
  const box = (x0, x1, z0, z1) => { const dx = Math.max(x0 - p.x, p.x - x1), dz = Math.max(z0 - p.z, p.z - z1); return dx > 0 && dz > 0 ? Math.hypot(dx, dz) : Math.max(dx, dz); };
  for (const c of capsules) for (let i = 0; i <= 8; i++) {
    const world = new Vector3(...c.a).lerp(new Vector3(...c.b), i / 8), W = door.width, T = door.thickness, name = c.part + ' ' + c.side;
    p.copy(world).applyMatrix4(leaf);
    const one = box(Math.min(0, -left * W), Math.max(0, -left * W), Math.min(0, -push * T), Math.max(0, -push * T)) - c.radius;
    if (one < result.leaf[0]) result.leaf = [one, name];
    p.copy(world).applyMatrix4(wall);
    const two = Math.min(box(W / 2, 9, -door.wall / 2, door.wall / 2), box(-9, -W / 2, -door.wall / 2, door.wall / 2)) - c.radius;
    if (two < result.frame[0]) result.frame = [two, name];
  }
  return result;
}

const folder = process.env.HUMAN_BASES, figures = {
  male: { heightScale: 1.07, wardrobe: ['oxford_shirt', 'chinos', 'court_sneaker'] },
  // The tall one above and this small one are the ends of the range.
  female: { heightScale: .93, wardrobe: ['breton', 'chinos', 'court_sneaker'] },
};
for (const [base, recipe] of Object.entries(figures)) {
  const file = folder && join(folder, base + '_base.glb');
  if (!file || !existsSync(file)) continue;
  test(base + ': opens every kind of door, holds the handle still and touches neither leaf nor frame', async t => {
    const human = assembleHuman(await loadHuman(file), recipe);
    t.after(() => human.dispose());
    const cases = ['push', 'pull'].flatMap(opens => ['left', 'right'].map(hingeSide => ({ opens, hingeSide })));
    const types = base === 'male' ? ['lever', 'knob', 'lever', 'pull_bar'] : ['pull_bar', 'lever', 'knob', 'lever'];
    for (const [i, one] of cases.entries()) {
      const door = readDoor({ ...one, yaw: 40 * i, position: { x: i, z: -i }, handle: { type: types[i] } }), label = [one.opens, one.hingeSide, types[i]].join(' ');
      const plan = planDoor(human, { door, seed: i }), { events: e } = plan, wrist = human.skeleton.getBoneByName('hand_' + plan.hand[0]);
      assert.ok(e.reach < e.arrive && e.grasp < e.open && e.open < e.release && e.release < e.pass, label + ': out of order');
      assert.ok(plan.door(e.pass).angle > 45 && plan.door(0).angle === 0, label + ': walks through a closed door');
      assert.ok(plan.door(e.release).angle > (one.opens === 'push' ? 55 : 45), `${label}: the hand lets go at ${plan.door(e.release).angle.toFixed(0)} degrees`);
      let first, slid = 0;
      for (let s = e.grasp + .02; s < e.release - .01; s += 1 / 30) {
        if (s > e.swap - .01 && s < e.onLeaf + .01) { first = null; continue; }
        const state = evaluateDoor(human, plan, s), now = matrix(doorAt(door, state).handle).invert().multiply(wrist.matrixWorld), at = new Vector3().setFromMatrixPosition(now);
        first ??= at;
        slid = Math.max(slid, at.distanceTo(first));
      }
      assert.ok(slid < .004, `${label}: the hand slides ${(1000 * slid).toFixed(1)} mm on the handle`);
      for (let s = 0; s <= plan.duration; s += 1 / 15) {
        const state = evaluateDoor(human, plan, s), free = bodyCapsules(human).filter(c => !(c.side === plan.hand && /^(hand|thumb|index|middle|ring|pinky)/.test(c.part))), gap = gaps(door, state, free);
        assert.ok(gap.leaf[0] > -.002, `${label}: ${gap.leaf[1]} is ${(-1000 * gap.leaf[0]).toFixed(0)} mm in the leaf at ${s.toFixed(2)} s, ${state.angle.toFixed(0)} degrees`);
        assert.ok(gap.frame[0] > -.002, `${label}: ${gap.frame[1]} is ${(-1000 * gap.frame[0]).toFixed(0)} mm in the frame at ${s.toFixed(2)} s`);
      }
      if (i % 3 === 0) smooth(label, s => { const state = evaluateDoor(human, plan, s); return { ...posing(human)(() => {})(s), angle: state.angle / 60 }; }, { to: plan.duration, step: 1 / 30, ...daily, fastest: 6, memory: 1e-5 });
    }
  });
}

const male = folder && join(folder, 'male_base.glb');
test('a plan says what it cannot do', { skip: !male || !existsSync(male) }, async t => {
  const human = assembleHuman(await loadHuman(male), { wardrobe: ['oxford_shirt', 'chinos'] });
  t.after(() => human.dispose());
  assert.throws(() => planDoor(human, { door: {}, hands: 'left' }), /Unknown option hands/);
  assert.throws(() => planDoor(human, { door: {}, hand: 'both' }), /auto/);
  assert.throws(() => planDoor(human, { door: {}, through: -1 }), RangeError);
  assert.throws(() => planDoor(human, { door: {}, start: { distance: 2, x: 1 } }), /either/);
  assert.throws(() => planDoor(human, { door: { width: .6 } }), /wider/);
  const plan = planDoor(human, { door: {}, close: 'behind' });
  assert.ok(plan.door(plan.duration).angle < 1e-6, 'the door stays open');
  assert.ok(plan.events.close > plan.events.pass - .5);
  assert.throws(() => evaluateDoor(human, plan, NaN), TypeError);
});
