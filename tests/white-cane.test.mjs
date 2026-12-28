import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { Group, Vector3 } from 'three';
import { assembleHuman } from '../src/assemble.mjs';
import { loadHuman } from '../src/node/index.mjs';
import { createWhiteCane } from '../src/props/white-cane.mjs';
import { createCaneWalk } from '../src/solvers/white-cane.mjs';

const world = bone => bone.getWorldPosition(new Vector3());
const near = (a, b, limit, label) => assert.ok(a.distanceTo(b) < limit, label + ': ' + a.distanceTo(b));

test('white cane length changes the shaft between the fixed grip and tip geometry', () => {
  for (const length of [.92, 1.44]) {
    const cane = createWhiteCane({ length });
    const grip = cane.getObjectByName('grip');
    const tip = cane.getObjectByName('Rounded nylon tip');
    const radius = tip.geometry.parameters.radius;
    const cap = cane.getObjectByName('Grip end cap');
    assert.ok(Math.abs((cap.position.y + cap.geometry.parameters.height / 2) - (tip.position.y - radius) - length) < 1e-8);
    near(grip.position, new Vector3(), 1e-8, 'grip origin');
    assert.equal(tip.position.y, cane.getObjectByName('tip-center').position.y);
    const parent = new Group();
    parent.add(cane);
    cane.userData.dispose();
    assert.equal(parent.children.length, 0);
  }
  assert.throws(() => createWhiteCane({ length: 0 }), RangeError);
});

for (const family of ['male', 'female']) {
  const bases = process.env.HUMAN_BASES;
  const file = bases && join(bases, family + '_base.glb');
  test(family + ' adult taps opposite each heel strike and seeks through the finish', { skip: !file || !existsSync(file) }, async t => {
    const straight = family === 'male', side = straight ? 'right' : 'left';
    const human = assembleHuman(await loadHuman(file), { level: 'live', wardrobe: ['basic_top', 'trousers', 'shoes'],
      heightScale: straight ? 1.06 : .93 });
    t.after(() => human.dispose());
    const walk = createCaneWalk(human, straight
      ? { createProp: createWhiteCane, side, targetPos: { x: 0, z: 4.1 }, speed: 1.08 }
      : { createProp: createWhiteCane, side, waypoints: [{ x: 0, z: 1.2 }, { x: -.65, z: 2.35 }],
        targetPos: { x: -1.7, z: 2.95 }, targetYaw: 2.45, speed: .96 });
    t.after(() => walk.dispose());
    const stage = new Group();
    stage.position.set(.13, .04, -.12);
    stage.rotation.y = .3;
    stage.scale.setScalar(1.05);
    stage.add(walk.prop);
    const key = side[0], wrist = human.bones['hand_' + key];
    const propGrip = walk.prop.getObjectByName('grip'), propTip = walk.prop.getObjectByName('tip-center');
    const { reach, tipRadius } = walk.prop.userData;
    assert.ok(walk.duration > 2);
    const strikes = walk.plan.steps.filter(step => step.kind === 'walk' && step.strike > 0);
    assert.ok(strikes.length >= 5);
    assert.equal(walk.taps.length, strikes.length);

    let localContact, maximumMiss = 0, maxOrientation = 0;
    function frame(time) {
      const now = walk.sample(time);
      const grip = world(propGrip), centre = world(propTip), local = wrist.worldToLocal(grip.clone());
      const axis = wrist.worldToLocal(centre.clone()).sub(local).normalize();
      localContact ??= { local, axis };
      near(local, localContact.local, 2e-6, 'grip is fixed in the wrist');
      near(axis, localContact.axis, 2e-6, 'shaft axis is fixed in the wrist');
      near(now.tipCenter, centre, 2e-6, 'reported tip position');
      assert.ok(Math.abs(grip.distanceTo(centre) - reach) < 2e-6, 'rigid shaft length');
      maximumMiss = Math.max(maximumMiss, now.arm.positionError);
      maxOrientation = Math.max(maxOrientation, now.arm.orientationError);
      assert.ok(now.arm.elbowFlex > .35 && now.arm.elbowFlex < 2.3, 'elbow flex ' + now.arm.elbowFlex + ' at ' + time);
      return centre.add(new Vector3(0, -tipRadius, 0));
    }
    const start = frame(-1);
    const final = frame(walk.duration + 1);
    assert.ok(start.y > .012 && final.y > .012, 'ready and stopped tips hover');

    for (let i = 0; i < strikes.length; i++) {
      const step = strikes[i], tap = walk.taps[i], tip = frame(step.land);
      assert.equal(tap.time, step.land);
      assert.equal(tap.lead, step.side);
      const now = walk.sample(step.land), f = new Vector3(-Math.sin(now.yaw), 0, Math.cos(now.yaw));
      const l = new Vector3(Math.cos(now.yaw), 0, Math.sin(now.yaw));
      assert.ok(now.feet[step.side].planted, 'heel is planted when the tip lands');
      assert.ok(Math.abs(tip.y) < .003, 'tip misses floor by ' + tip.y + ' at ' + step.land);
      assert.ok(tip.clone().sub(now.pelvis).dot(l) * (step.side === 'left' ? -1 : 1) > .19, 'tap is across from leading foot');
      assert.ok(tip.clone().sub(now.feet[step.side].ankle).dot(f) > .23, 'tap reaches ahead of the lead foot');
      near(tip, frame(step.land - .002), .0005, 'tip decelerates into the tap');
      near(tip, frame(step.land + .002), .0005, 'tip lifts off from the tap');

      if (i > 0) {
        const middle = frame((strikes[i - 1].land + step.land) / 2);
        assert.ok(middle.y > .012 && middle.y < .047, 'mid-sweep clearance ' + middle.y);
      }
    }

    let previous;
    for (let time = 0; time <= walk.duration; time += 1 / 48) {
      const tip = frame(time);
      assert.ok(tip.y >= -.003, 'tip intersects floor by ' + -tip.y + ' at ' + time);
      if (previous) assert.ok(tip.distanceTo(previous) < .12, 'tip jumps at ' + time);
      previous = tip;
    }
    const moment = strikes[2].land + .07;
    const reference = frame(moment);
    const pose = human.skeleton.bones.map(b => b.quaternion.clone().normalize());
    frame(walk.duration);
    frame(0);
    near(frame(moment), reference, 1e-6, 'tip when seeking backward and forward');
    for (const [i, b] of human.skeleton.bones.entries()) {
      assert.ok(b.quaternion.clone().normalize().angleTo(pose[i]) < 1e-6, 'pose when seeking: ' + b.name);
    }
    near(frame(walk.duration), final, 1e-6, 'duration clamps');
    walk.dispose();
    walk.dispose();
    assert.equal(stage.children.length, 0);
    assert.throws(() => walk.sample(0), /disposed/);
    t.diagnostic('Max grip IK error ' + (maximumMiss * 1000).toFixed(2) + ' mm, max orientation error ' + (maxOrientation * 180 / Math.PI).toFixed(2) + '°');
  });
}
