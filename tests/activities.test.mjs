import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Line3, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { planBoxLift, evaluateBoxLift, planCycling, evaluateCycling, planDogWalk, evaluateDogWalk } from 'parametric-human/solvers';

const folder = process.env.HUMAN_BASES, sides = ['left', 'right'];
const X = new Vector3(1, 0, 0), Z = new Vector3(0, 0, 1);
const near = (a, b, d, label) => assert.ok(a.distanceTo(b) < d, label + ' misses by ' + a.distanceTo(b) + ' m');
const at = b => b.getWorldPosition(new Vector3());

for (const family of ['female', 'male']) test(family + ' contacts on a bike, box and lead', { skip: !folder }, async t => {
  const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { wardrobe: ['basic_top', 'chinos', 'court_sneaker'], level: 'crowd' });
  t.after(() => human.dispose());
  const { skeleton, bones } = human;
  await t.test('both soles track opposite pedals and both knees pass clear of the arms and frame', () => {
    const plan = planCycling({ skeleton, yaw: .43, phase: .17, speed: 3 }), { bike } = plan;
    for (let i = 0; i <= 36; i++) {
      const { pedals, origin, orientation, feet, hands } = evaluateCycling(skeleton, plan, plan.duration * i / 36);
      const world = p => p.clone().applyQuaternion(orientation).add(origin);
      near(pedals.left.clone().negate(), pedals.right, 1e-7, 'opposite pedal');
      for (const side of sides) {
        const s = side[0], leg = plan.rig[side], knee = at(bones['calf_' + s]), ankle = at(bones['foot_' + s]);
        const contact = plan.soles[side].clone().applyAxisAngle(X, -feet[side].pitch).applyQuaternion(orientation).add(ankle);
        near(contact, world(pedals[side]), .001, side + ' sole');
        near(hands[side].point, world(bike.grips[side]), .003, side + ' grip');
        const arm = new Line3(at(bones['lowerarm_' + s]), at(bones['hand_' + s]));
        assert.ok(knee.distanceTo(arm.closestPointToPoint(knee, true, new Vector3())) > .15 * plan.rig.legLength, 'forearm at knee');
        const toe = at(bones['ball_' + s]).sub(ankle);
        assert.ok(ankle.clone().sub(knee).angleTo(toe) < 100 * Math.PI / 180, 'ankle folds over the pedal');
        assert.ok(Math.abs(knee.sub(origin).dot(X.clone().applyQuaternion(orientation))) > .10 * (leg.a + leg.b), 'knee at frame');
      }
    }
  });
  await t.test('the box rises between planted feet and stays between opposing palms', () => {
    const plan = planBoxLift({ skeleton, distance: 1.6, yaw: -.37, mass: 12 }), { size, liftDuration } = plan;
    const start = evaluateBoxLift(skeleton, plan, 0);
    for (let i = 0; i <= 18; i++) {
      const time = i / 18 * plan.duration, { center, orientation, hands } = evaluateBoxLift(skeleton, plan, time);
      const left = X.clone().applyQuaternion(orientation);
      for (const side of sides) {
        if (time <= liftDuration) near(at(bones['foot_' + side[0]]), start.feet[side].ankle, .001, 'planted foot');
        const palm = hands[side].contacts.find(c => c.patch === 'palm');
        const gap = palm.point.clone().sub(center).dot(left) * (side === 'left' ? 1 : -1) - size.x / 2;
        assert.ok(Math.abs(gap) < .004, side + ' palm gap ' + gap + ' at ' + time);
        assert.ok(Math.abs(palm.point.y - center.y) < size.y / 2);
        assert.ok(Math.abs(palm.point.clone().sub(center).dot(Z.clone().applyQuaternion(orientation))) < size.z / 2);
      }
    }
    const finish = evaluateBoxLift(skeleton, plan, liftDuration), light = planBoxLift({ skeleton, mass: 1 });
    assert.ok(finish.center.y - start.center.y > .3 && start.feet.left.kneeFlex - finish.feet.left.kneeFlex > 1);
    assert.ok(evaluateBoxLift(skeleton, light, light.liftDuration).lean > finish.lean + .05);
  });
  await t.test('the loop stays at the held wrist and the other arm swings', () => {
    const side = family === 'female' ? 'left' : 'right', plan = planDogWalk({ skeleton, side });
    let far = -Infinity, nearBody = Infinity, tight = 0, loose = 1;
    for (let i = 0; i <= 24; i++) {
      const { hand, anchor, handle, gripTurn, line, pelvis, pull, extension, slack } = evaluateDogWalk(skeleton, plan, i / 24 * plan.duration);
      near(line[0], Z.clone().multiplyScalar(.105).applyQuaternion(gripTurn).add(handle), 1e-6, 'loop');
      near(line.at(-1), anchor, 1e-6, 'collar');
      near(at(bones['hand_' + side[0]]), hand.position, .001, 'wrist');
      assert.ok(extension < 1e-6, 'dog runs past the end of the lead');
      const used = line.slice(1).reduce((sum, p, k) => sum + p.distanceTo(line[k]), 0);
      assert.ok(Math.abs(used + slack - extension - plan.leashLength) < 1e-6 && line.every(p => p.y > 0));
      const reach = at(bones[side === 'left' ? 'hand_r' : 'hand_l']).z - pelvis.z;
      far = Math.max(far, reach); nearBody = Math.min(nearBody, reach);
      tight = Math.max(tight, pull); loose = Math.min(loose, pull);
    }
    assert.ok(far - nearBody > .12 && tight - loose > .1);
  });
});
