import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { planBedTransfer } from 'parametric-human/solvers/bed-transfer';
import { handModel } from '../src/shared/hand-model.mjs';
import { eachWornPoint } from '../src/solvers/lying-body.mjs';

test('a bed transfer refuses minors and unknown stages before posing anyone', () => {
  for (const stage of ['baby', 'child', 'teenager', undefined])
    assert.throws(() => planBedTransfer({ meta: { stage } }), /adult/);
  assert.throws(() => planBedTransfer({ meta: { stage: 'adult' }, recipe: { age: 17 } }), /below 18/);
});

test('wrong bed dimensions, sides and motion options cannot silently pick a different transfer', () => {
  for (const options of [{ motion: 'stand' }, { posture: 'prone' }, { from: 'lateral' }, { stand: 1 },
    { bed: { side: 'left' } }, { bed: { edgeSide: 'centre' } }, { bed: { height: Infinity } },
    { bed: { length: -1 } }, { bed: { width: 0 } }, { bed: { softness: .5 } }])
    assert.throws(() => planBedTransfer(null, options), /Expected|Unknown|Use from/);
});

const at = (human, name) => human.bones[name].getWorldPosition(new Vector3());
const pose = human => ['pelvis', 'head', 'upperarm_l', 'upperarm_r', 'lowerarm_l', 'lowerarm_r', 'hand_l', 'hand_r', 'calf_l', 'calf_r', 'foot_l', 'foot_r']
  .map(name => ({ name, p: at(human, name), q: human.bones[name].getWorldQuaternion(new Quaternion()).normalize() }));

function gaps(human, plan) {
  const bed = {}, floor = {}, { length, width } = plan.bed;
  eachWornPoint(human, (part, x, y, z) => {
    floor[part] = Math.min(floor[part] ?? Infinity, y);
    if (Math.abs(x) <= width / 2 && Math.abs(z) <= length / 2)
      bed[part] = Math.min(bed[part] ?? Infinity, y - plan.surface);
  });
  return { bed, floor };
}

// How far the elbow, forearm, wrist and knuckles are from the clothed trunk
// and thighs. Below zero the middle of the arm is inside the body.
function armClearance(human, side) {
  const axes = { chest: ['pelvis', 'neck_01'], pelvis: ['pelvis', 'neck_01'], thigh_l: ['thigh_l', 'calf_l'], thigh_r: ['thigh_r', 'calf_r'] };
  for (const [part, [from, to]] of Object.entries(axes)) axes[part] = { from: at(human, from), along: at(human, to).sub(at(human, from)).normalize() };
  const elbow = at(human, 'lowerarm_' + side), wrist = at(human, 'hand_' + side);
  const arm = Object.entries({ elbow, forearm: elbow.clone().lerp(wrist, .5), wrist, knuckles: at(human, 'middle_01_' + side) })
    .map(([name, p]) => ({ name, p, d: Infinity, q: new Vector3() }));
  eachWornPoint(human, (part, x, y, z) => {
    if (!axes[part]) return;
    for (const a of arm) {
      const d = Math.hypot(x - a.p.x, y - a.p.y, z - a.p.z);
      if (d < a.d) { a.d = d; a.part = part; a.q.set(x, y, z); }
    }
  });
  return arm.map(({ name, p, d, part, q }) => {
    const { from, along } = axes[part], out = q.clone().sub(from);
    out.addScaledVector(along, -out.dot(along));
    return { name, part, d: p.clone().sub(q).dot(out) < 0 ? -d : d };
  });
}

const folder = process.env.HUMAN_BASES;
const real = { skip: !folder && 'Set HUMAN_BASES to the adult bases' };
const cases = [
  ['female', 'lean', 'left', .45],
  ['male', 'broad', 'right', .65],
];
for (const [family, build, edgeSide, height] of cases) test(`${build} ${family} leaves a ${height} m bed on the ${edgeSide}`, real, async t => {
  const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { build, wardrobe: ['basic_top', 'joggers'] });
  t.after(() => human.dispose());
  const bed = { edgeSide, height, width: 1.2, length: 2.1 };
  const lower = edgeSide[0], upper = lower === 'l' ? 'r' : 'l';
  const plan = planBedTransfer(human, { bed });
  const see = time => { plan.evaluate(time); return pose(human); };
  const { side, seat, chair } = plan.times;

  await t.test('the hip turns before the shoulders and the lower arm stays in front of the ribs', () => {
    see(1.25);
    const across = part => at(human, part + '_' + upper).sub(at(human, part + '_' + lower)).normalize();
    assert.ok(across('thigh').y > across('upperarm').y);
    see(side);
    assert.ok(across('upperarm').y > .9);
    const ahead = lower === 'l' ? 1 : -1;
    assert.ok(ahead * (at(human, 'lowerarm_' + lower).x - at(human, 'spine_02').x) > .08);
  });

  await t.test('the supporting palm faces down, holds its place and shares the load with the lower arm', () => {
    const hand = human.bones['hand_' + upper];
    let start;
    for (const time of [side, side + .15, side + .32, side + .45]) {
      see(time);
      const palm = handModel(human.skeleton, upper).palm;
      const normal = palm.normal.clone().transformDirection(hand.matrixWorld);
      assert.ok(normal.y < -.9, 'palm turned over');
      const wrist = at(human, 'hand_' + upper);
      start ??= wrist;
      assert.ok(wrist.distanceTo(start) < .012, 'hand slid');
      const forearm = wrist.clone().sub(at(human, 'lowerarm_' + upper));
      assert.ok(forearm.angleTo(palm.along.clone().transformDirection(hand.matrixWorld)) < 1.32, 'wrist folded');
      const { bed } = gaps(human, plan);
      assert.ok(bed['hand_' + upper] < .012, 'palm unsupported');
      assert.ok(Math.min(bed['forearm_' + lower], bed['hand_' + lower]) < .015, 'lower arm unsupported');
    }
  });

  await t.test('the arms go round the chest and over the thighs, not through them', () => {
    for (const time of [.4, .6, 1.2, 1.6, side, side + .35, side + .65, side + .95, side + 1.15, side + 1.35, side + 1.6, side + 1.8, seat]) {
      see(time);
      for (const s of ['l', 'r']) for (const { name, part, d } of armClearance(human, s))
        assert.ok(d > -.005, `${name}_${s} inside the ${part} at ${time}s by ${-d} m`);
    }
  });

  await t.test('the shins stay apart on the side', () => {
    const shin = s => {
      const [knee, ankle, toes] = ['calf_', 'foot_', 'ball_'].map(name => at(human, name + s));
      return Array.from({ length: 13 }, (_, i) => i < 9 ? knee.clone().lerp(ankle, i / 8) : ankle.clone().lerp(toes, (i - 8) / 4));
    };
    for (let time = 1; time < side + 1; time += .1) {
      see(time);
      const right = shin('r');
      const apart = Math.min(...shin('l').flatMap(p => right.map(q => p.distanceTo(q))));
      assert.ok(apart > .13, `shins ${apart} m apart at ${time}s`);
    }
  });

  await t.test('the lower hand bears on the mattress until the trunk is nearly upright', () => {
    let start;
    for (const time of [side, side + .3, side + .6, side + .8, side + 1, side + 1.2]) {
      see(time);
      const wrist = at(human, 'hand_' + lower);
      start ??= wrist;
      assert.ok(Math.hypot(wrist.x - start.x, wrist.z - start.z) < .02, `lower hand slid by ${time}s`);
      assert.ok(gaps(human, plan).bed['hand_' + lower] < .015, `lower hand off the mattress at ${time}s`);
    }
    const trunk = at(human, 'neck_01').sub(at(human, 'pelvis')).normalize();
    assert.ok(trunk.y > .8, 'trunk still tipped when the hand lets go');
  });

  // Fails when the hips drop onto the next part that carries them, hop, or follow a fold of the
  // trousers that flips. 120 frames a second show corners that fall between those of a film.
  await t.test('the hips settle onto the edge of the bed without a bounce or a jolt', () => {
    const rate = 120, heights = [];
    for (let time = side + .5; time < seat + .05; time += 1 / rate) heights.push(plan.evaluate(time).pelvis.y);
    for (let i = 2; i < heights.length; i++) {
      const pull = (heights[i] - 2 * heights[i - 1] + heights[i - 2]) * rate ** 2;
      assert.ok(Math.abs(pull) < 9.81, `hips jolted by ${pull} m/s² at ${side + .5 + (i - 1) / rate}s`);
    }
    for (let time = side + .1; time < seat; time += .15) {
      see(time);
      const low = Math.min(...Object.values(gaps(human, plan).bed));
      assert.ok(low > -.001 && low < .015, `lowest part ${low} m off the mattress at ${time}s`);
    }
  });

  await t.test('clothes and limbs clear the mattress during the swing and soles meet the floor on landing', () => {
    for (const time of [0, .6, 1.35, 1.7, side, side + .25, side + .55, side + .8, side + 1.1, side + 1.4, seat - .4, seat, chair, chair + .5, plan.duration]) {
      see(time);
      const { bed, floor } = gaps(human, plan);
      for (const [part, y] of Object.entries(bed)) assert.ok(y > -.001, `${part} in mattress at ${time}s by ${-y} m`);
      for (const s of ['l', 'r']) {
        const y = floor['foot_' + s];
        assert.ok(y >= -.001, 'foot through floor');
        if ([seat, chair, plan.duration].includes(time)) assert.ok(y < .002, 'foot above floor');
      }
    }
  });

  await t.test('seeking out of order reproduces the same joints and the phase seams do not snap', () => {
    const saved = see(side + .33);
    see(plan.duration);
    see(.7);
    const again = see(side + .33);
    saved.forEach(({ name, p, q }, i) => {
      assert.ok(p.distanceTo(again[i].p) < 1e-6, name + ' moved on a repeated seek');
      assert.ok(q.angleTo(again[i].q) < 1e-5, name + ' turned on a repeated seek by ' + q.angleTo(again[i].q));
    });
    for (const time of [side, seat, chair]) {
      const dt = .001, left = see(time - dt), middle = see(time), right = see(time + dt);
      middle.forEach(({ p, q }, i) => {
        const before = p.clone().sub(left[i].p), after = right[i].p.clone().sub(p);
        assert.ok(before.distanceTo(after) / dt < .06, 'velocity jump at ' + time);
        assert.ok(q.angleTo(right[i].q) + q.angleTo(left[i].q) < .01, 'joint jumped at ' + time);
      });
    }
    assert.throws(() => plan.evaluate(NaN), /finite/);
  });
});

// Fails when the head hangs in the air, sinks to the mattress or misses the pillow.
for (const family of ['female', 'male']) test(`the head of a ${family} rests on the pillow on the back and on either side`, real, async t => {
  const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { wardrobe: ['basic_top', 'joggers'] });
  t.after(() => human.dispose());
  for (const edgeSide of ['left', 'right']) {
    const plan = planBedTransfer(human, { motion: 'roll_over', bed: { edgeSide } });
    for (const time of [0, .9, 1.5, plan.duration]) {
      plan.evaluate(time);
      const low = new Vector3(0, Infinity, 0);
      eachWornPoint(human, (part, x, y, z) => { if (part === 'head' && y < low.y) low.set(x, y, z); });
      const gap = low.y - plan.pressed(low.x, low.z), kept = (low.y - plan.surface) / plan.pillow.height;
      assert.ok(gap > -.002 && gap < .008, `${edgeSide}: head ${gap} m off the pillow at ${time}s`);
      assert.ok(kept > .45 && kept < .97, `${edgeSide}: pillow keeps ${kept} of its height at ${time}s`);
    }
  }
});

test('entry from a seat reaches the same lateral pose as a roll, which can run either way', real, async t => {
  const human = assembleHuman(await loadHuman(join(folder, 'female_base.glb')), { wardrobe: ['long_sleeve', 'joggers'] });
  t.after(() => human.dispose());
  const bed = { edgeSide: 'right', width: 1.4, height: .54, softness: .04 };
  const entry = planBedTransfer(human, { motion: 'bed_entry', stand: false, posture: 'lateral', bed });
  assert.equal(entry.surface, .5);
  assert.equal(entry.evaluate(-1).phase, 'seated');
  const soles = gaps(human, entry).floor;
  assert.ok(Math.max(Math.abs(soles.foot_l), Math.abs(soles.foot_r)) < .002);
  entry.evaluate(entry.duration + 1);
  const onSide = pose(human);
  const roll = planBedTransfer(human, { motion: 'roll_over', bed });
  roll.evaluate(roll.duration);
  pose(human).forEach(({ p }, i) => assert.ok(p.distanceTo(onSide[i].p) < 1e-5));
  roll.evaluate(.8);
  const turning = pose(human);
  const reverse = planBedTransfer(human, { motion: 'roll_over', from: 'lateral', bed });
  reverse.evaluate(reverse.duration - .8);
  pose(human).forEach(({ p }, i) => assert.ok(p.distanceTo(turning[i].p) < 1e-5));
  reverse.evaluate(reverse.duration);
  assert.ok(Math.abs(at(human, 'upperarm_l').y - at(human, 'upperarm_r').y) < .04);

  const full = planBedTransfer(human, { motion: 'bed_entry', bed });
  assert.equal(full.evaluate(full.times.seat).phase, 'seated');
  assert.equal(full.evaluate(full.times.side).phase, 'lateral');
  pose(human).forEach(({ p }, i) => assert.ok(p.distanceTo(onSide[i].p) < 1e-5));
});
