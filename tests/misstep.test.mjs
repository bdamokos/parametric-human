// Pedestrian micro-incidents: heel-clip, toe-catch, and wheeled-suitcase
// heel-clip reactions. Checks foot-ground contact, zero suitcase-through-calf
// penetration, arm/wrist anatomical bounds, determinism, and minor guards.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createTrolleyCase, moveAid, spinnerCase, trolleyCase } from 'parametric-human/props/luggage';
import { evaluateLocomotionPose } from 'parametric-human/solvers';
import {
  MISSTEP_KINDS, MISSTEP_LIMITS, createMisstepActor, evaluateMisstep, planMisstep,
} from 'parametric-human/solvers/misstep';
import { syntheticHuman } from './support/synthetic.mjs';

const bases = process.env.HUMAN_BASES;
const worldOf = (human, name) => human.bones[name].getWorldPosition(new Vector3());

test('misstep is opt-in and not imported into the default entry points', async () => {
  const mainIndex = await readFile(new URL('../src/index.mjs', import.meta.url), 'utf8');
  const solversIndex = await readFile(new URL('../src/solvers/index.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(mainIndex, /misstep/);
  assert.doesNotMatch(solversIndex, /misstep/);
  assert.deepEqual([...MISSTEP_KINDS], ['heel_clip', 'toe_tread', 'toe_catch', 'suitcase_clip']);
});

test('heel_clip produces dorsiflexion catch, micro-hop, pitch-check, arm flare, head glance and zero ground penetration', () => {
  const human = assembleHuman(syntheticHuman());
  const plan = planMisstep({ human, kind: 'heel_clip', side: 'right', seed: 3 });

  let maxDorsi = -Infinity;
  let maxHopLift = 0;
  let maxTorsoPitch = 0;
  let maxGlanceYaw = 0;
  let maxGlancePitch = 0;
  let minGroundClearance = Infinity;

  const restY = {};
  evaluateMisstep(human, plan, 0);
  restY.left = worldOf(human, 'foot_l').y;
  restY.right = worldOf(human, 'foot_r').y;

  for (let t = 0; t <= plan.duration; t += 1 / 60) {
    const f = evaluateMisstep(human, plan, t);
    human.root.updateMatrixWorld(true);
    minGroundClearance = Math.min(minGroundClearance, f.contact.minGroundClearance);
    assert.ok(f.contact.minGroundClearance >= -1e-6, `ground penetration at t=${t.toFixed(3)}: ${f.contact.minGroundClearance}`);
    assert.ok(worldOf(human, 'foot_l').y >= -1e-4, `left foot below floor at t=${t.toFixed(3)}`);
    assert.ok(worldOf(human, 'foot_r').y >= -1e-4, `right foot below floor at t=${t.toFixed(3)}`);

    if (t >= plan.at && t <= plan.at + 0.6) {
      maxDorsi = Math.max(maxDorsi, f.feet.right.pitch * 180 / Math.PI);
      // Stance foot (left) lifts briefly in a protective micro-hop.
      maxHopLift = Math.max(maxHopLift, f.feet.left.clearance);
    }
    maxTorsoPitch = Math.max(maxTorsoPitch, f.torso.pitch * 180 / Math.PI);
    maxGlanceYaw = Math.max(maxGlanceYaw, Math.abs(f.head.glanceYaw * 180 / Math.PI));
    maxGlancePitch = Math.max(maxGlancePitch, f.head.glancePitch * 180 / Math.PI);

    for (const s of ['left', 'right']) {
      assert.ok(f.arms[s].elbowFlexion <= MISSTEP_LIMITS.elbowFlexion + 5, `elbow ${s} over limit`);
      assert.ok(f.arms[s].wristBend <= 92, `wrist ${s} over limit: ${f.arms[s].wristBend.toFixed(1)}`);
      assert.ok(f.feet[s].kneeFlexion <= MISSTEP_LIMITS.kneeFlexion + 5, `knee ${s} over limit`);
      assert.ok(f.feet[s].ankleAngle <= 98, `ankle ${s} over limit: ${f.feet[s].ankleAngle.toFixed(1)}`);
    }
  }

  assert.ok(maxDorsi > 8, `expected dorsiflexion catch, got ${maxDorsi.toFixed(1)} deg`);
  assert.ok(maxHopLift > 0.015, `expected protective micro-hop lift, got ${(maxHopLift * 1000).toFixed(1)} mm`);
  assert.ok(maxTorsoPitch > 8, `expected torso pitch-check, got ${maxTorsoPitch.toFixed(1)} deg`);
  assert.ok(maxGlanceYaw > 30 && maxGlancePitch > 15, `expected glance back toward heel, got yaw=${maxGlanceYaw.toFixed(1)} pitch=${maxGlancePitch.toFixed(1)}`);
  assert.ok(minGroundClearance >= 0);

  // Smooth return to steady walk after recoveryEnd.
  const steadyT = Math.min(plan.duration - 0.05, plan.recoveryEnd + 0.25);
  const fSteady = evaluateMisstep(human, plan, steadyT);
  assert.equal(fSteady.phase, 'steady');
  assert.ok(fSteady.reactionWeight < 1e-4, `expected reaction settled, got ${fSteady.reactionWeight}`);
  const misstepPelvis = worldOf(human, 'pelvis');
  evaluateLocomotionPose(human.skeleton, plan.walk, plan.timeWarp(steadyT));
  human.root.updateMatrixWorld(true);
  assert.ok(misstepPelvis.distanceTo(worldOf(human, 'pelvis')) < 1e-4, 'steady walk should match base locomotion after recovery');
  human.dispose();
});

test('toe_tread snatches the trodden foot up, balances still on the other one with a look at the toes, and steps off again', () => {
  const human = assembleHuman(syntheticHuman());
  for (const [side, speed, strength] of [['right', 1.3, 1], ['left', 0.9, 0.5], ['right', 1.7, 1.2]]) {
    const plan = planMisstep({ human, kind: 'toe_tread', side, speed, strength, seed: 5 });
    const [sore, stance] = side === 'left' ? ['left', 'right'] : ['right', 'left'];
    const toes = s => worldOf(human, `ball_${s[0]}`);
    const name = `${side} at ${speed} m/s, strength ${strength}`;

    // Catches a foot that slides away or lifts before the other person has trodden on it.
    evaluateMisstep(human, plan, plan.at - 0.1);
    const pinned = toes(sore);
    for (let tau = -0.1; tau <= 0.08; tau += 0.02) {
      evaluateMisstep(human, plan, plan.at + tau);
      assert.ok(toes(sore).distanceTo(pinned) < 0.008, `${name}: the pinned toes move ${tau.toFixed(2)} s after the contact`);
    }
    // Catches a foot that comes down too early, and a standing foot that hops or creeps.
    evaluateMisstep(human, plan, plan.at + 0.45);
    const stood = toes(stance);
    for (let tau = 0.45; tau <= 0.62 + 0.3 * strength; tau += 0.05) {
      const f = evaluateMisstep(human, plan, plan.at + tau);
      assert.ok(f.feet[sore].clearance > 0.08, `${name}: the sore foot is only ${(f.feet[sore].clearance * 1000).toFixed(0)} mm up after ${tau.toFixed(2)} s`);
      assert.ok(f.feet[stance].planted && toes(stance).distanceTo(stood) < 0.005, `${name}: the standing foot moves after ${tau.toFixed(2)} s`);
      assert.ok(f.head.glancePitch > 0.2 * strength, `${name}: they do not look at their toes`);
    }
    let last = null;
    for (let t = 0; t <= plan.duration; t += 1 / 60) {
      const f = evaluateMisstep(human, plan, t);
      assert.ok(f.contact.minGroundClearance >= -1e-6, `${name}: a foot is below the floor`);
      assert.ok(f.feet[sore].kneeFlexion < 125 && f.feet[sore].ankleAngle <= 98, `${name}: knee or ankle over limit`);
      // Catches a pelvis that is thrown forward or back when the walk halts and starts again.
      if (last) assert.ok(f.pelvis.position.distanceTo(last) * 60 < 2.2 * speed, `${name}: the pelvis jumps at ${t.toFixed(2)} s`);
      last = f.pelvis.position;
    }
    assert.equal(evaluateMisstep(human, plan, plan.duration).reactionWeight, 0);
  }

  // Whoever trod on the toes takes that foot off them and stands still behind.
  const stop = planMisstep({ human, kind: 'toe_tread', role: 'trailing', side: 'right', seed: 5 });
  const left = tau => { const f = evaluateMisstep(human, stop, stop.at + tau); return { z: worldOf(human, 'ball_l').z, up: f.feet.left.clearance }; };
  const trod = left(0.1), back = left(0.5);
  assert.ok(trod.up < 0.012 && left(0.28).up > 0.03, 'the foot does not lift off the toes');
  assert.ok(trod.z - back.z > 0.08, `the foot stays on the toes: back by ${((trod.z - back.z) * 1000).toFixed(0)} mm`);
  // Catches a person who stands and apologises on the ball of the foot behind.
  assert.ok(evaluateMisstep(human, stop, stop.at + 0.8).feet.right.pitch > -0.15, 'the heel behind stays up');
  for (let tau = 0.6; tau <= 1.3; tau += 0.1) assert.ok(left(tau).up < 0.012 && Math.abs(left(tau).z - back.z) < 0.012, 'the foot creeps while they apologise');
  // Catches a body that drops and snaps up again as the steps catch up (seen at a fast walk).
  for (const [role, speed] of [['trailing', 1.3], ['trailing', 1.8], ['clipped', 1.8]]) {
    const plan = planMisstep({ human, kind: 'toe_tread', role, speed, seed: 5 });
    const heights = [];
    for (let t = plan.at + 0.6; t < Math.min(plan.duration, plan.at + 3.5); t += 1 / 60) heights.push(evaluateMisstep(human, plan, t).pelvis.position.y);
    for (let i = 2; i < heights.length; i++) assert.ok(Math.abs(heights[i] - 2 * heights[i - 1] + heights[i - 2]) * 3600 < 30, `${role} at ${speed} m/s: the body jolts ${(0.6 + i / 60).toFixed(2)} s after the contact`);
  }
  human.dispose();
});

test('toe_catch stalls briefly, vaults cleanly over lipHeight, checks forward lean, flares contralateral arm and avoids ground penetration', () => {
  const human = assembleHuman(syntheticHuman());
  const plan = planMisstep({ human, kind: 'toe_catch', side: 'left', lipHeight: 0.035, seed: 5 });

  let maxLift = 0;
  let maxTorsoLean = 0;
  let maxHeadDown = 0;
  let maxContraAbductDelta = 0;

  for (let t = 0; t <= plan.duration; t += 1 / 60) {
    const f = evaluateMisstep(human, plan, t);
    human.root.updateMatrixWorld(true);
    assert.ok(f.contact.minGroundClearance >= -1e-6, `ground penetration at t=${t.toFixed(3)}`);
    if (t >= plan.at && t <= plan.at + 0.5) {
      maxLift = Math.max(maxLift, f.feet.left.clearance);
      // Compare contralateral arm abduction to shoulder world x.
      const shR = worldOf(human, 'upperarm_r');
      const elR = worldOf(human, 'lowerarm_r');
      maxContraAbductDelta = Math.max(maxContraAbductDelta, shR.x - elR.x);
    }
    // Catches a shoe that passes through the lip instead of over it.
    if (t > plan.at + 0.02 && t < plan.at + 0.14) assert.ok(f.feet.left.clearance > 0.8 * plan.lipHeight, `foot sinks into the lip at ${(t - plan.at).toFixed(3)} s: ${(f.feet.left.clearance * 1000).toFixed(0)} mm`);
    maxTorsoLean = Math.max(maxTorsoLean, f.torso.pitch * 180 / Math.PI);
    maxHeadDown = Math.max(maxHeadDown, f.head.glancePitch * 180 / Math.PI);
  }

  for (const [lipHeight, strength] of [[0.06, 1], [0.025, 0.3]]) {
    const other = planMisstep({ human, kind: 'toe_catch', side: 'left', lipHeight, strength });
    for (let tau = 0; tau < 0.14; tau += 1 / 60) {
      const { clearance } = evaluateMisstep(human, other, other.at + tau).feet.left;
      assert.ok(clearance > 0.95 * lipHeight, `foot sinks into a ${lipHeight} m lip at ${tau.toFixed(3)} s: ${(clearance * 1000).toFixed(0)} mm`);
    }
  }
  assert.ok(maxLift > plan.lipHeight + 0.05, `expected foot lift to clear lip (${plan.lipHeight}), got ${maxLift.toFixed(3)} m`);
  assert.ok(maxTorsoLean > 11, `expected forward trunk lean check, got ${maxTorsoLean.toFixed(1)} deg`);
  assert.ok(maxHeadDown > 18, `expected downward glance toward lip, got ${maxHeadDown.toFixed(1)} deg`);
  assert.ok(maxContraAbductDelta > 0.08, `expected contralateral arm flare, got ${maxContraAbductDelta.toFixed(3)} m`);
  human.dispose();
});

test('suitcase_clip keeps zero suitcase-through-calf penetration, wobbles bag, tugs pulling arm within wrist bounds, and works for both hands and luggage types', () => {
  const human = assembleHuman(syntheticHuman());
  for (const [hand, record] of [['right', trolleyCase], ['left', trolleyCase], ['right', spinnerCase]]) {
    const actor = createMisstepActor(human, { kind: 'suitcase_clip', hand, suitcase: record, seed: 7 });
    const mesh = createTrolleyCase({ record, level: 'crowd' });
    let minBagClearance = Infinity;
    let maxWobblePos = 0;
    let maxWobbleNeg = 0;
    let maxTug = 0;
    let maxCompliance = 0;
    let maxJolt = 0;
    let maxGlance = 0;
    let maxPelvisShift = 0;
    let lastElbow = null;

    for (let t = 0; t <= actor.duration; t += 1 / 60) {
      const f = actor.sample(t);
      assert.ok(f.thing, 'suitcase_clip must return thing for moveAid');
      moveAid(mesh, f.thing);
      assert.ok(f.contact.minGroundClearance >= -1e-6, `${hand}/${record.id} ground penetration`);
      assert.ok(f.contact.minSuitcaseClearance > 0, `${hand}/${record.id} suitcase penetrates leg at t=${t.toFixed(3)}: ${f.contact.minSuitcaseClearance}`);
      // Catches an arm that locks straight behind the case, snaps in and out of it, or lets go of the bar.
      human.root.updateMatrixWorld(true);
      const elbow = f.arms[hand].elbowFlexion;
      const bar = new Vector3(0, record.pull.length, record.pull.z).applyQuaternion(f.thing.quaternion).add(f.thing.position);
      assert.ok(elbow > 8, `${hand}/${record.id} pulling arm locks straight at t=${t.toFixed(3)}: ${elbow.toFixed(1)}`);
      assert.ok(lastElbow === null || Math.abs(elbow - lastElbow) < 14, `${hand}/${record.id} pulling elbow snaps at t=${t.toFixed(3)}`);
      assert.ok(worldOf(human, `middle_01_${hand[0]}`).distanceTo(bar) < 0.06, `${hand}/${record.id} hand leaves the handle at t=${t.toFixed(3)}`);
      lastElbow = elbow;
      minBagClearance = Math.min(minBagClearance, f.contact.minSuitcaseClearance);
      maxWobblePos = Math.max(maxWobblePos, f.thing.wobbleYaw);
      maxWobbleNeg = Math.min(maxWobbleNeg, f.thing.wobbleYaw);
      maxJolt = Math.max(maxJolt, f.thing.jolt);
      maxTug = Math.max(maxTug, f.arms[hand].tug);
      maxCompliance = Math.max(maxCompliance, f.arms[hand].wristCompliance);
      maxGlance = Math.max(maxGlance, Math.abs(f.head.glanceYaw * 180 / Math.PI));

      // Compare pelvis lateral side-step vs base walk.
      const pNow = f.pelvis.position.clone();
      const base = evaluateLocomotionPose(human.skeleton, actor.plan.walk, actor.plan.timeWarp(t));
      const leftVec = new Vector3(Math.cos(base.yaw), 0, Math.sin(base.yaw));
      const shift = Math.abs(pNow.sub(base.pelvis).dot(leftVec));
      maxPelvisShift = Math.max(maxPelvisShift, shift);

      // Re-pose for bounds inspection (already reported on f).
      assert.ok(f.arms[hand].elbowFlexion <= MISSTEP_LIMITS.elbowFlexion + 5, `${hand} elbow over limit: ${f.arms[hand].elbowFlexion.toFixed(1)}`);
      assert.ok(f.arms[hand].wristBend <= 92, `${hand} wrist over limit: ${f.arms[hand].wristBend.toFixed(1)}`);
      assert.ok(f.feet.left.ankleAngle <= 98 && f.feet.right.ankleAngle <= 98, 'ankle angle over limit');
    }

    assert.ok(minBagClearance > 0, `${hand}/${record.id} min clearance ${minBagClearance}`);
    assert.ok(maxJolt > 0.5, `${hand}/${record.id} expected suitcase jolt`);
    assert.ok(maxWobblePos > 0.05 && maxWobbleNeg < -0.05, `${hand}/${record.id} expected yaw wobble oscillation (${maxWobblePos.toFixed(3)}, ${maxWobbleNeg.toFixed(3)})`);
    assert.ok(maxTug > 0.5 && maxCompliance > 8, `${hand}/${record.id} expected pulling-arm tug & wrist compliance`);
    assert.ok(maxPelvisShift > 0.05, `${hand}/${record.id} expected side-step clear of bag, got ${(maxPelvisShift * 1000).toFixed(1)} mm`);
    assert.ok(maxGlance > 30, `${hand}/${record.id} expected glance back at suitcase`);

    actor.dispose();
    assert.throws(() => actor.sample(0), /disposed/);
    mesh.userData.dispose();
  }
  human.dispose();
});

test('trailing role arrests stride, shifts weight back, swerves suitcase and raises apologetic palm', () => {
  const human = assembleHuman(syntheticHuman());
  const plan = planMisstep({ human, kind: 'suitcase_clip', role: 'trailing', hand: 'right', seed: 2 });
  const before = evaluateMisstep(human, plan, plan.at - 0.3);
  const handRestY = worldOf(human, 'hand_l').y - worldOf(human, 'pelvis').y;
  const peak = evaluateMisstep(human, plan, plan.at + 1.0);
  const handRaisedY = worldOf(human, 'hand_l').y - worldOf(human, 'pelvis').y;

  assert.ok(peak.torso.pitch < -0.05, 'trailing person should recoil backward slightly');
  assert.ok(handRaisedY > handRestY + 0.14, `expected raised apologetic palm on free hand, delta ${(handRaisedY - handRestY).toFixed(3)} m`);
  assert.ok(peak.contact.minSuitcaseClearance > 0, 'trailing suitcase must stay clear of legs');
  assert.ok(before.time < peak.time);
  // Catches a foot that hovers and creeps forward while the person apologises.
  for (const speed of [0.9, 1.35, 1.7]) {
    const stop = planMisstep({ human, kind: 'heel_clip', role: 'trailing', speed, strength: 0.6 });
    const feet = tau => {
      const f = evaluateMisstep(human, stop, stop.at + tau);
      assert.ok(f.feet.left.clearance < 0.012 && f.feet.right.clearance < 0.012, `a foot hangs in the air ${tau.toFixed(2)} s after the bump at ${speed} m/s`);
      return ['ball_l', 'ball_r'].map(name => worldOf(human, name));
    };
    const stood = feet(0.3);
    for (let tau = 0.4; tau <= 1.3; tau += 0.1) feet(tau).forEach((p, i) => assert.ok(p.distanceTo(stood[i]) < 0.012, `a foot creeps ${tau.toFixed(1)} s after the bump at ${speed} m/s`));
  }
  human.dispose();
});

test('seeking at any t in any call order is strictly deterministic', () => {
  const human = assembleHuman(syntheticHuman());
  for (const kind of MISSTEP_KINDS) {
    const plan = planMisstep({ human, kind, seed: 4 });
    const times = [0, 0.4, plan.at - 0.1, plan.at, plan.at + 0.15, plan.at + 0.45, plan.at + 0.9, plan.at + 1.5, plan.duration];
    const snapshot = (t) => {
      const f = evaluateMisstep(human, plan, t);
      human.root.updateMatrixWorld(true);
      return {
        bones: human.skeleton.bones.map(b => b.matrixWorld.elements.slice()),
        thingPos: f.thing ? f.thing.position.toArray() : null,
        thingQuat: f.thing ? f.thing.quaternion.toArray() : null,
      };
    };
    const forward = times.map(snapshot);
    const scrambledOrder = [7, 2, 8, 0, 5, 3, 6, 1, 4];
    for (const idx of scrambledOrder) {
      const again = snapshot(times[idx]);
      for (let b = 0; b < again.bones.length; b++) {
        const diff = Math.max(...again.bones[b].map((v, k) => Math.abs(v - forward[idx].bones[b][k])));
        assert.ok(diff < 1e-6, `${kind} bone ${human.skeleton.bones[b].name} differs by ${diff} at idx ${idx}`);
      }
      if (again.thingPos) {
        const pDiff = Math.max(...again.thingPos.map((v, k) => Math.abs(v - forward[idx].thingPos[k])));
        const qDiff = Math.max(...again.thingQuat.map((v, k) => Math.abs(v - forward[idx].thingQuat[k])));
        assert.ok(pDiff < 1e-6 && qDiff < 1e-6, `${kind} suitcase differs on random seek`);
      }
    }
  }
  human.dispose();
});

test('minor safety guards and invalid arguments fail closed', () => {
  const adult = assembleHuman(syntheticHuman());
  for (const stage of ['child', 'teenager', 'baby']) {
    const minor = { ...adult, meta: { ...adult.meta, stage } };
    assert.throws(() => planMisstep({ human: minor, kind: 'heel_clip' }), /adult figures only/);
    assert.throws(() => createMisstepActor(minor, { kind: 'toe_catch' }), /adult figures only/);
    const plan = planMisstep({ human: adult, kind: 'heel_clip' });
    assert.throws(() => evaluateMisstep(minor, plan, 0.5), /adult figures only/);
  }
  assert.throws(() => planMisstep({ human: adult, kind: 'fall_down' }), /Unknown misstep kind/);
  assert.throws(() => planMisstep({ human: adult, side: 'both' }), /'left' or 'right'/);
  assert.throws(() => planMisstep({ human: adult, strength: 0 }), /strength/);
  assert.throws(() => planMisstep({ human: adult, strength: 2 }), /strength/);
  assert.throws(() => planMisstep({ human: adult, lipHeight: 0.2 }), /lipHeight/);
  assert.throws(() => planMisstep({ human: adult, bogus: 1 }), /doesn't take "bogus"/);
  const valid = planMisstep({ human: adult, kind: 'heel_clip' });
  assert.throws(() => evaluateMisstep(adult, valid, NaN), /finite time/);
  adult.dispose();
});

test('real dressed adult bases across builds stay clear of floor and suitcase with valid joint bounds', { skip: !bases && 'set HUMAN_BASES to adult bases' }, async () => {
  for (const [file, build, speed] of [['female_base.glb', 'lean', 1.25], ['male_base.glb', 'broad', 1.35]]) {
    const base = await loadHuman(join(bases, file));
    const human = assembleHuman(base, {
      build,
      wardrobe: ['oxford_shirt', 'chinos', 'derby'],
      level: 'crowd',
    });
    for (const kind of MISSTEP_KINDS) {
      const actor = createMisstepActor(human, { kind, speed, hand: file.startsWith('female') ? 'right' : 'left', seed: 9 });
      for (let t = 0; t <= actor.duration; t += 1 / 20) {
        const f = actor.sample(t);
        assert.ok(f.contact.minGroundClearance >= -1e-5, `${file}/${kind} ground penetration`);
        if (kind === 'suitcase_clip') {
          assert.ok(f.contact.minSuitcaseClearance > 0, `${file} suitcase penetrates leg: ${f.contact.minSuitcaseClearance}`);
        }
        assert.ok(f.arms.left.wristBend <= 94 && f.arms.right.wristBend <= 94, `${file}/${kind} wrist bend out of bounds`);
        assert.ok(f.feet.left.ankleAngle <= 99 && f.feet.right.ankleAngle <= 99, `${file}/${kind} ankle bend out of bounds`);
      }
      actor.dispose();
    }
    human.dispose();
  }
});

test('clothes lie the same whether the frames before were played or skipped', { skip: !bases && 'set HUMAN_BASES to adult bases' }, async () => {
  // Catches folds that pile up from frame to frame until the front of the hoodie tears open.
  const human = assembleHuman(await loadHuman(join(bases, 'male_base.glb')), { build: 'athletic', wardrobe: ['hoodie', 'jeans', 'derby'], level: 'live' });
  const actor = createMisstepActor(human, { kind: 'toe_catch', side: 'left', seed: 6 });
  const tops = human.lod[0].filter(mesh => mesh.material.name === 'Garment_top');
  const shape = () => tops.map(mesh => mesh.geometry.attributes.position.array.slice());
  const at = actor.plan.at + 1.2;
  actor.sample(at);
  const alone = shape();
  for (let i = 50; i >= 0; i--) {
    actor.sample(at - i / 30);
    shape();
  }
  let worst = 0;
  shape().forEach((played, m) => played.forEach((v, i) => { worst = Math.max(worst, Math.abs(v - alone[m][i])); }));
  assert.ok(worst < 1e-4, `the top moved ${(worst * 1000).toFixed(1)} mm because of the frames before`);
  actor.dispose();
  human.dispose();
});
