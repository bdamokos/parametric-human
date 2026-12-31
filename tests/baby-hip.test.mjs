// A baby astride a hip or in a carrier, through the walk of whoever carries it.
// The figures need baby.glb beside the adult bases in HUMAN_BASES, or BABY_BASE.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { Box3, Line3, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { assembleBaby, evaluateBabyHold, evaluateBabySling, planBabyHold, planBabySling, wearCarrier } from 'parametric-human/babies';
import { loadBaby, loadHuman } from 'parametric-human/node';
import { evaluateLocomotionPose, planFootsteps } from 'parametric-human/solvers';
import { carriedLoad } from 'parametric-human/solvers/carrying';
import { syntheticHuman } from './support/synthetic.mjs';

const at = bone => new Vector3().setFromMatrixPosition(bone.matrixWorld), deg = 180 / Math.PI;
const folder = process.env.HUMAN_BASES, beside = folder && join(folder, 'baby.glb'), babyFile = beside && existsSync(beside) ? beside : process.env.BABY_BASE;
const skip = !(folder && babyFile && existsSync(babyFile)) && 'set HUMAN_BASES to a folder with the adults and baby.glb';

test('whoever carries a child leans away from it', () => {
  const human = assembleHuman(syntheticHuman(), { level: 'crowd' }), { skeleton, bones } = human;
  // Means over one stride in the middle of a walk, in degrees.
  const stride = load => {
    human.setPose({});
    const plan = planFootsteps({ skeleton, targetPos: { x: 0, z: 9 }, variability: 0, ...load && { carrying: carriedLoad(load) } }), i = plan.steps.findIndex(({ side, start }) => side === 'left' && start > .35 * plan.duration), from = plan.steps[i].start, span = plan.steps[i + 2].start - from;
    const rows = Array.from({ length: 48 }, (_, n) => {
      evaluateLocomotionPose(skeleton, plan, from + span * n / 48);
      const pair = name => [at(bones[name + '_l']), at(bones[name + '_r'])], [hips, shoulders] = [pair('thigh'), pair('upperarm')], across = hips[0].clone().sub(hips[1]), up = shoulders[0].clone().add(shoulders[1]).sub(hips[0]).sub(hips[1]);
      const arm = at(bones.lowerarm_l).sub(at(bones.upperarm_l));
      return { ahead: Math.atan2(up.z, up.y) * deg, left: Math.atan2(up.x, up.y) * deg, hip: Math.atan2(across.y, across.x) * deg, turn: Math.atan2(-across.z, across.x) * deg, arm: Math.atan2(arm.z, -arm.y) * deg };
    });
    const range = key => Math.max(...rows.map(row => row[key])) - Math.min(...rows.map(row => row[key])), mean = key => rows.reduce((sum, row) => sum + row[key], 0) / rows.length;
    return { ahead: mean('ahead'), left: mean('left'), hip: mean('hip'), turn: range('turn'), rock: range('hip'), arm: range('arm') };
  };
  const free = stride(), front = stride({ as: 'front', share: .15 }), back = stride({ as: 'back', share: .15 }), hip = stride({ as: 'hip', side: 'left', share: .15 }), right = stride({ as: 'hip', side: 'right', share: .15 });
  // Junqueira et al. 2015, 10 kg in front: the trunk goes back by 7 to 8 degrees and the pelvis keeps its tilt from side to side.
  assert.ok(front.ahead - free.ahead < -5 && front.ahead - free.ahead > -9, 'the trunk leans by ' + (front.ahead - free.ahead) + ' under a front carrier');
  assert.ok(Math.abs(front.rock / free.rock - 1) < .05 && front.arm < .9 * free.arm, 'pelvis and arms under a front carrier');
  assert.ok(back.ahead - free.ahead > 3 && back.ahead - free.ahead < 8, 'the trunk leans by ' + (back.ahead - free.ahead) + ' under a back carrier');
  // The hip that the child sits on is up, the pelvis turns less and the trunk leans to the other side, a little more than under a sling (Singh 2009: less than 2 degrees).
  assert.ok(hip.hip > 2 && hip.hip < 5 && hip.left - free.left < -3 && hip.left - free.left > -4.5, `the hip is up by ${hip.hip}, the trunk leans by ${hip.left - free.left}`);
  assert.ok(hip.turn < .85 * free.turn && hip.arm < .5 * free.arm, 'pelvis and arm beside a child');
  assert.ok(Math.abs(hip.hip + right.hip) < .1 && Math.abs(hip.left + right.left - 2 * free.left) < .15, 'left and right differ');
  human.dispose();
});

for (const [family, side, wardrobe] of [['female', 'left', ['oxford_shirt', 'chinos', 'shoes']], ['male', 'right', ['hoodie', 'jeans', 'shoes']]]) test(`a baby sits astride the ${side} hip through a whole walk, ${family}`, { skip }, async () => {
  const adult = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { level: 'live', wardrobe }), { skeleton, bones } = adult, base = await loadBaby(babyFile), baby = assembleBaby(base, { ageMonths: 10, outfit: 'sleepsuit' }), k = side === 'left' ? 1 : -1, s = side[0];
  adult.setPose({});
  const plan = planBabyHold(adult, baby, { style: 'hip', side, seed: 1 }), walk = planFootsteps({ skeleton, targetPos: { x: .5, z: 3 }, carrying: carriedLoad({ as: 'hip', side, share: .13 }, { always: true }) });
  const show = t => {
    const { feet } = evaluateLocomotionPose(skeleton, walk, t), free = bones['hand_' + (side === 'left' ? 'r' : 'l')].quaternion.toArray(), held = evaluateBabyHold(adult, baby, plan, t);
    assert.deepEqual(bones['hand_' + (side === 'left' ? 'r' : 'l')].quaternion.toArray(), free, 'the other hand is free');
    return { ...held, feet };
  };
  const once = show(1.2).baby.position;
  let before = null;
  for (let i = 0; i <= 90; i++) {
    const t = walk.duration * i / 90, { clearance, hands, baby: { position }, feet } = show(t), waist = at(bones.pelvis), facing = feet && new Vector3(0, 0, 1).applyAxisAngle(new Vector3(0, 1, 0), Math.atan2(at(bones.thigh_l).sub(at(bones.thigh_r)).z * -1, at(bones.thigh_l).sub(at(bones.thigh_r)).x)), out = new Vector3(facing.z * k, 0, -facing.x * k);
    assert.ok(clearance > 0, `the baby goes ${-clearance} m into the clothes at ${t}`);
    assert.ok(hands[side].positionError < .01, `the hand misses by ${hands[side].positionError} at ${t}`);
    // On the shelf of the hip, one leg before the waist and one behind it.
    const seat = position.clone().sub(waist);
    assert.ok(seat.dot(out) > .12 && seat.y > .03 && seat.y < .2, `the baby sits at ${seat.toArray()} from the pelvis`);
    const [near, far] = ['foot_l', 'foot_r'].map(name => at(baby.bones[name]).sub(position).dot(facing));
    assert.ok(k * (near - far) > .15, 'both legs on the same side: ' + [near, far]);
    // The arm comes from outside, with the hand below the middle of the baby.
    assert.ok(at(bones['hand_' + s]).y < at(baby.bones.spine_03).y, 'the hand does not support it');
    const local = seat.applyAxisAngle(new Vector3(0, 1, 0), -Math.atan2(facing.x, facing.z));
    if (before) assert.ok(local.distanceTo(before) < .02, `the baby jumps by ${local.distanceTo(before)} at ${t}`);
    before = local;
  }
  assert.ok(show(1.2).baby.position.distanceTo(once) < 1e-6, 'the hold depends on what was shown before');
  assert.throws(() => planBabyHold(adult, assembleBaby(base, { ageMonths: 4, outfit: 'swaddle' }), { style: 'hip' }), /Swaddled/);
  baby.dispose();
  adult.dispose();
});

for (const [family, style, place] of [['female', 'structured', 'front'], ['female', 'structured', 'back'], ['male', 'wrap', 'back']]) test(`a baby in a carrier on the ${place} keeps its place in the lean of the walk, ${family}`, { skip }, async () => {
  const adult = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { level: 'live', wardrobe: ['oxford_shirt', 'chinos', 'shoes'] }), { skeleton, bones } = adult, baby = assembleBaby(await loadBaby(babyFile), { ageMonths: 9 });
  adult.setPose({});
  const plan = planBabySling(adult, baby, { style, place }), carrier = wearCarrier(adult, baby, plan), walk = planFootsteps({ skeleton, targetPos: { x: 0, z: 3 }, carrying: carriedLoad({ as: place, share: .14 }, { always: true }) });
  for (let i = 0; i <= 30; i++) {
    evaluateLocomotionPose(skeleton, walk, walk.duration * i / 30);
    const { clearance } = evaluateBabySling(adult, baby, plan, i / 10), spine = at(bones.spine_03), seat = at(baby.bones.pelvis).z - spine.z;
    assert.ok(clearance > 0 && clearance < .03, `room between the clothes: ${clearance} at ${i}`);
    assert.ok(place === 'front' ? seat > .1 : seat < -.1, `the baby sits ${seat} m ahead of the chest`);
    // Feet that stick out beside the waist stay clear of arms that swing.
    for (const s of ['l', 'r']) for (const foot of ['foot_l', 'foot_r']) {
      const elbow = at(bones['lowerarm_' + s]), arm = new Line3(elbow, at(bones['hand_' + s])), p = at(baby.bones[foot]);
      assert.ok(arm.closestPointToPoint(p, true, new Vector3()).distanceTo(p) > .08, `the ${s} arm swings into a foot at ${i}`);
    }
  }
  // The straps go over the shoulders and round to the other side of the adult.
  carrier.updateMatrixWorld(true);
  const box = new Box3();
  for (const mesh of carrier.children) for (let i = 0, p = new Vector3(); i < mesh.geometry.attributes.position.count; i++) box.expandByPoint(mesh.localToWorld(mesh.getVertexPosition(i, p)));
  const chest = at(bones.spine_03).z;
  assert.ok(box.max.z > chest + .1 && box.min.z < chest - .1 && box.max.y > at(bones.upperarm_l).y, 'the straps do not go round');
  assert.throws(() => planBabySling(adult, baby, { place: 'back', hands: 'support' }), /do not reach/);
  baby.dispose();
  adult.dispose();
});
