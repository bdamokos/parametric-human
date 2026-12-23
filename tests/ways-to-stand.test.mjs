// Ordinary ways to stand: feet that stay where they are put, and hands that
// stay on what they hold while the weight moves.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createChannelMixer, createIdleLife, planStanding } from 'parametric-human/solvers';
import { syntheticHuman } from './support/synthetic.mjs';

const at = (human, name) => human.bones[name].getWorldPosition(new Vector3()), turned = (human, name) => human.bones[name].getWorldQuaternion(new Quaternion());
const show = (human, pose) => (human.setPose(pose), human.root.updateMatrixWorld(true));
const human = assembleHuman(syntheticHuman());

test('everybody stands in a way of their own and keeps it', () => {
  const plans = Array.from({ length: 300 }, (_, seed) => planStanding(human, { seed, uses: 0 }));
  assert.deepEqual(planStanding(human, { seed: 7, uses: 0 }), plans[7]);
  assert.equal(new Set(plans.map(p => JSON.stringify(p.feet))).size, 300);
  // Measured on 262 people: 17 cm between the heels and 14 degrees between the feet.
  const size = (plans[0].legs.thigh + plans[0].legs.shank) / .86, gap = plans[0].legs.hips.l[0] - plans[0].legs.hips.r[0], mean = f => plans.reduce((sum, p) => sum + f(p), 0) / 300;
  const width = mean(({ feet: { left, right } }) => gap + left.x - right.x) / size, open = mean(({ feet: { left, right } }) => left.turn - right.turn);
  assert.ok(Math.abs(width - .17) < .01 && Math.abs(open - 14) < 5, `${width} m and ${open} degrees`);
  const carried = plans.filter(p => p.habit > 0).length;
  assert.ok(carried > 110 && carried < 190, carried + ' of 300 favour the left leg');
});

test('soles stay flat and still where they were put, whichever leg carries', () => {
  show(human, { surfaceY: 0 });
  const rest = ['foot_l', 'foot_r'].map(name => ({ p: at(human, name), q: turned(human, name) }));
  for (const seed of [1, 2, 3]) {
    const standing = planStanding(human, { seed, uses: 0 }), idle = createIdleLife({ seed, standing });
    const loads = [];
    for (let t = 0; t < 60; t += .9) {
      const { pose, shift } = idle.sample(t, { pose: { root: { x: .2 } } });
      show(human, pose);
      loads.push(shift);
      ['left', 'right'].forEach((side, i) => {
        const { x, z, turn } = standing.feet[side], name = 'foot_' + side[0];
        const p = rest[i].p.clone().add(new Vector3(x + .2, 0, z)), q = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), turn * Math.PI / 180).multiply(rest[i].q);
        const off = at(human, name).setY(0).distanceTo(p.setY(0)), tilt = turned(human, name).angleTo(q) * 180 / Math.PI;
        assert.ok(off < 2e-4 && tilt < .05, `${name} of ${seed} is ${1000 * off} mm and ${tilt} degrees off at ${t} s`);
      });
    }
    assert.ok(Math.max(...loads) - Math.min(...loads) > .02, 'the hips never moved');
  }
});

test('hands have something to do until somebody needs an arm', () => {
  const standing = planStanding(human, { seed: 3, uses: ['crossed'] }), mixer = createChannelMixer({ layers: { wave: {} } }), idle = createIdleLife({ seed: 3, standing, way: 1 });
  mixer.claim('wave', { channels: ['arm_r'], at: 2, until: 4 });
  const frame = t => idle.sample(t, { mixer, layers: { wave: () => ({ joints: { shoulder_r: { abduct: 70 }, elbow_r: { flex: 90 } } }) } }).pose;
  assert.equal(frame(0).armShare?.left ?? 1, 1);
  assert.ok(frame(0).joints.elbow_l.flex > 40);
  assert.ok(Math.abs(frame(3.2).joints.shoulder_r.abduct - 70) < 1 && !((frame(3.2).armShare?.left ?? 0) > .01), 'the other arm hangs meanwhile');
  assert.deepEqual(Object.keys(idle.sample(0, { pose: { joints: { elbow_l: { flex: 30 } } } }).pose.joints).filter(name => /shoulder/.test(name)), []);
  assert.throws(() => planStanding(human, { uses: ['juggling'] }), /Expected .*crossed/);
});

const bases = process.env.HUMAN_BASES;
if (!bases) test('hands stay on what they hold', { skip: 'set HUMAN_BASES to a folder of generated bases' }, () => {});
else for (const [file, uses, recipe] of [
  ['female', ['wrist', 'strap'], { wardrobe: ['blazer', 'oxford_shirt', 'trousers', 'derby'], accessories: ['messenger_bag'] }],
  ['male', ['crossed', 'pocket'], { build: 'broad', wardrobe: ['hoodie', 'jeans', 'court_sneaker'] }],
]) test(`${file} in ${recipe.wardrobe[0]}: ${uses.join(' and ')} hold while the weight moves, and come and go smoothly`, async t => {
  const human = assembleHuman(await loadHuman(join(bases, file + '_base.glb')), { level: 'live', ...recipe });
  t.after(() => human.dispose());
  const standing = planStanding(human, { seed: 5, uses });
  uses.forEach((use, k) => {
    const idle = createIdleLife({ seed: 5, standing, way: k + 1 }), [side, other] = standing.ways[k + 1].sides, on = use === 'wrist' ? 'hand_' + other[0] : use === 'pocket' ? 'pelvis' : 'spine_03', places = [];
    for (let s = 0; s < 60; s += 7.5) {
      show(human, idle.sample(s, { pose: { surfaceY: 0 } }).pose);
      places.push(human.bones[on].worldToLocal(at(human, 'hand_' + side[0])));
    }
    const middle = places.reduce((sum, p) => sum.add(p), new Vector3()).divideScalar(places.length), off = Math.max(...places.map(p => p.distanceTo(middle)));
    assert.ok(off < .015, `${use}: the hand slips ${1000 * off} mm on ${on}`);
  });
  const idle = createIdleLife({ seed: 5, standing }), names = ['hand_l', 'hand_r', 'lowerarm_l', 'lowerarm_r'], start = 1.5 * standing.every + standing.ways[1].seconds - .4;
  let before = null, speed = null, jolt = 0;
  for (let i = 0; i < 48; i++) {
    show(human, idle.sample(start + i / 60, { pose: { surfaceY: 0 } }).pose);
    const now = names.map(name => at(human, name)), moved = before && now.map((p, k) => p.clone().sub(before[k]));
    if (speed) jolt = Math.max(jolt, ...moved.map((d, k) => d.distanceTo(speed[k])));
    [before, speed] = [now, moved];
  }
  assert.ok(jolt < .005, `a hand or an elbow jolts by ${1000 * jolt} mm between pictures`);
});
