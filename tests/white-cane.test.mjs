import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { Box3, Group, Line3, Vector3 } from 'three';
import { assembleHuman } from '../src/assemble.mjs';
import { loadHuman } from '../src/node/index.mjs';
import { createTravelPack, travelPack } from '../src/props/luggage.mjs';
import { motionPanels } from '../src/shared/cloth.mjs';
import { createWhiteCane } from '../src/props/white-cane.mjs';
import { createCaneWalk } from '../src/solvers/white-cane.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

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

test('folding sections remain connected and tips retain their profile at all three LODs', () => {
  for (const tip of ['roller', 'pencil', 'ball']) {
    let count = Infinity;
    for (const lod of [0, 1, 2]) {
      const length = 1.24;
      const open = createWhiteCane({ variant: 'folding', tip, lod, length });
      const closed = createWhiteCane({ variant: 'folding', folded: true, tip, lod, length });
      const rigid = createWhiteCane({ variant: 'rigid', tip, lod, length });
      for (const cane of [open, rigid]) {
        const { reach, tipRadius } = cane.userData;
        near(world(cane.getObjectByName('tip-center')), new Vector3(0, -reach, 0), 1e-8, 'open shaft axis');
        assert.ok(Math.abs(.082 + reach + tipRadius - length) < 1e-8);
        const loop = new Box3().setFromObject(cane.userData.loop).getSize(new Vector3());
        assert.ok(loop.x > .076 && loop.y > .12, 'wrist loop has a hand-sized opening');
      }
      const sections = closed.children.filter(part => part.name.startsWith('Folding section'));
      assert.equal(sections.length, 4);
      assert.equal(closed.children.filter(part => part.name === 'Folded shock cord').length, 3);
      for (const [i, section] of sections.entries()) {
        assert.ok(section.position.x === i * .021);
        assert.ok(new Vector3(0, 1, 0).applyQuaternion(section.quaternion).y * (-1) ** i > .999);
      }
      assert.ok(sections[2].position.y < -.10, 'the bundle clears the grip');
      assert.ok(closed.getObjectByName('Folded bundle keeper'));
      const folded = new Box3().setFromObject(closed).getSize(new Vector3());
      assert.ok(folded.y < .38 * length && folded.x > .067, 'compact parallel bundle');
      let vertices = 0;
      open.traverse(part => { vertices += part.geometry?.attributes.position.count ?? 0; });
      assert.ok(vertices < count, 'coarser LOD uses fewer vertices');
      count = vertices;
      for (const cane of [open, closed, rigid]) cane.userData.dispose();
    }
  }
  assert.throws(() => createWhiteCane({ variant: 'rigid', folded: true }), /Only a folding/);
});

test('the ferrule and every tip share the open shaft axis', () => {
  const hardware = {
    nylon: ['Rounded nylon tip'],
    pencil: ['Rounded pencil tip'],
    ball: ['Nylon ball tip'],
    roller: ['Marshmallow roller', 'Nylon roller barrel', 'Bearing seal'],
  };
  for (const [tip, names] of Object.entries(hardware)) {
    for (const variant of ['rigid', 'folding']) for (const lod of [0, 1, 2]) {
      const cane = createWhiteCane({ tip, variant, lod });
      try {
        const shaft = cane.getObjectByName(variant === 'rigid' ? 'Lower shaft' : 'Folding section 4');
        const origin = world(shaft);
        const axis = shaft.localToWorld(new Vector3(0, 1, 0)).sub(origin).normalize();
        if (tip === 'roller') cane.userData.roller.rotation.y = Math.PI / 3;
        for (const name of ['Tip ferrule', 'tip-center', ...names]) {
          const part = cane.getObjectByName(name);
          for (const y of [0, .01]) {
            const point = part.localToWorld(new Vector3(0, y, 0)).sub(origin).projectOnPlane(axis);
            near(point, new Vector3(), 1e-8, variant + ' axis at ' + name);
          }
        }
      } finally {
        cane.userData.dispose();
      }
    }
  }
});

const V = () => new Vector3();
const ahead = yaw => new Vector3(-Math.sin(yaw), 0, Math.cos(yaw));
const across = yaw => new Vector3(Math.cos(yaw), 0, Math.sin(yaw));

for (const family of ['male', 'female']) {
  test(family + ' adult rolls in step on uneven ground and checks each change before crossing', async t => {
    const folder = process.env.HUMAN_BASES;
    const base = folder ? await loadHuman(join(folder, family + '_base.glb')) : syntheticHuman({ family });
    const side = family === 'male' ? 'right' : 'left';
    const free = family === 'male' ? 'left' : 'right';
    const skirt = family === 'female';
    const human = assembleHuman(base, { level: 'live',
      wardrobe: ['basic_top', skirt ? 'a_line_skirt' : 'trousers', 'shoes'] });
    t.after(() => human.dispose());
    const bag = createTravelPack();
    t.after(() => bag.userData.dispose());
    const shoes = human.lod[0].find(mesh => mesh.material.name === 'Garment_feet');
    const hem = motionPanels(human).find(p => p.kind === 'skirt' && human.lod[0].includes(p.mesh))?.mesh;
    assert.ok(shoes && (!skirt || hem));
    const garment = skirt ? [shoes, hem] : [shoes];
    const sideSign = free === 'left' ? 1 : -1;
    const edge = 1.6;
    const route = { side, speed: .85, targetPos: { x: 0, z: 3.3 },
      technique: 'constant-contact', cane: { variant: 'folding', tip: 'roller' }, createProp: createWhiteCane };
    const ground = (x, z) => .018 * z + .017 * Math.cos(4 * x + 5 * z);
    const contact = createCaneWalk(human, { ...route, ground, waypoints: [{ x: 0, z: 1.7 }],
      targetPos: { x: -.65, z: 3.3 }, targetYaw: .6 });
    t.after(() => contact.dispose());
    const { roller, tipRadius } = contact.prop.userData;
    const line = new Line3(), p = V(), q = V(), bagBounds = new Box3();
    function assertRoom(frame) {
      const { grip, tipCenter, yaw } = frame;
      line.set(grip, tipCenter);
      for (const mesh of garment) {
        let distance = Infinity;
        for (let j = 0; j < mesh.geometry.attributes.position.count; j += 3) {
          mesh.getVertexPosition(j, p).applyMatrix4(mesh.matrixWorld);
          distance = Math.min(distance, p.distanceTo(line.closestPointToPoint(p, true, q)));
        }
        assert.ok(distance > .033, (frame.event ?? 'Walking') + ': ' + mesh.material.name + ' to shaft ' + distance + ' at ' + frame.time);
      }
      const wrist = world(human.bones['hand_' + free[0]]);
      bag.rotation.y = -yaw + sideSign * Math.PI / 2;
      bag.position.copy(wrist).addScaledVector(across(yaw), sideSign * .035)
        .addScaledVector(ahead(yaw), .026).add(new Vector3(0, -travelPack.loop.height - .052, 0));
      bag.updateMatrixWorld(true);
      bagBounds.setFromObject(bag);
      for (let j = 0; j <= 32; j++)
        assert.ok(bagBounds.distanceToPoint(line.at(j / 32, p)) > .033, 'carried bag clearance');
    }
    let previous, travelled = 0, rolled = 0, expectedRoll = 0, angle = 0;
    const directions = new Set();
    for (let i = 0; i <= 192; i++) {
      const frame = contact.sample(i / 192 * contact.duration);
      const { tip, tipCenter, grip } = frame;
      const gap = tip.y - ground(tip.x, tip.z);
      assert.ok(Math.abs(gap) < .003, 'uneven ground contact ' + gap + ' at ' + frame.time);
      if (previous) {
        const travel = tip.clone().sub(previous);
        const shaft = grip.clone().sub(tipCenter).normalize();
        const tangent = tipCenter.clone().sub(tip).normalize().cross(shaft);
        expectedRoll += Math.abs(travel.dot(tangent) / (tipRadius * Math.max(.12, tangent.lengthSq())));
        const turned = roller.rotation.y - angle;
        travelled += travel.length();
        rolled += Math.abs(turned);
        if (Math.abs(turned) > .3) directions.add(Math.sign(turned));
      }
      previous = tip;
      angle = roller.rotation.y;
      if (i % 4) continue;
      assertRoom(frame);
    }
    assert.ok(travelled > 4);
    assert.equal(directions.size, 2, 'the axial roller turns in both sweep directions');
    assert.ok(Math.abs(rolled - expectedRoll) < .07 * expectedRoll, 'rotation follows transverse tip travel');

    assert.ok(contact.taps.length >= 5);
    for (const tap of contact.taps) {
      const frame = contact.sample(tap.time);
      assert.ok(frame.feet[tap.lead].planted);
      const offset = frame.tip.clone().sub(frame.pelvis).dot(across(frame.yaw));
      assert.ok(offset * (tap.lead === 'left' ? -1 : 1) > .17, 'tip is opposite the lead foot');
    }
    contact.dispose();

    for (const kind of ['kerb-up', 'kerb-down', 'tactile']) {
      const ground = (x, z) => z < edge || kind === 'tactile' ? 0 : kind === 'kerb-up' ? .14 : -.14;
      const tactile = kind === 'tactile' ? (x, z) => Math.abs(x) < .66 && z >= edge && z < edge + .48 : undefined;
      const walk = createCaneWalk(human, { ...route, ground, tactile });
      try {
        assert.deepEqual(walk.events.map(e => e.kind), [kind]);
        const [event] = walk.events;
        const start = walk.sample(event.pause);
        const end = walk.sample(event.resume);
        assert.equal(start.event, kind);
        assert.ok(start.checking && end.checking);
        assert.ok(start.feet.left.planted && start.feet.right.planted);
        for (const side of ['left', 'right']) {
          assert.ok(start.feet[side].plant.position.z < edge, 'foot stays on the near side');
          near(start.feet[side].ankle, end.feet[side].ankle, 1e-8, 'foot waits during the check');
          assert.ok(Math.abs(start.feet[side].pitch) < .02, 'a heel is up during the check');
        }
        assert.ok(start.feet.left.ankle.clone().sub(start.feet.right.ankle).dot(ahead(start.yaw)) ** 2 < .06 ** 2, 'the feet stand side by side');
        assert.ok(Math.abs(start.tip.z - edge) < .045, 'tip stops at the near edge');
        assert.ok(end.tip.z > edge + .045, 'tip reads the far side');
        assert.ok(Math.abs(end.tip.y - ground(end.tip.x, end.tip.z)) < .003, 'tip finds the far surface');
        let past = walk.sample(0);
        for (let i = 1; i <= Math.ceil(18 * walk.duration); i++) {
          const next = walk.sample(i / 18);
          const moved = next.tip.distanceTo(past.tip);
          assert.ok(moved < .095, kind + ' probe moved ' + moved + ' m at ' + next.time);
          if (i % 3 === 0) assertRoom(next);
          if (!next.checking) {
            const gap = next.tip.y - ground(next.tip.x, next.tip.z);
            assert.ok(Math.abs(gap) < .003, kind + ' ground contact at ' + next.time + ': ' + gap);
          }
          past = next;
        }
        const finish = walk.sample(walk.duration);
        assert.ok(finish.feet.left.plant.position.z > edge && finish.feet.right.plant.position.z > edge);
        const moment = event.pause + .31, saved = walk.sample(moment);
        const bones = human.skeleton.bones.map(b => b.quaternion.clone().normalize());
        const roll = walk.prop.userData.roller.rotation.y;
        walk.sample(walk.duration);
        walk.sample(.1);
        near(walk.sample(moment).tip, saved.tip, 1e-6, 'same edge probe after a seek');
        assert.equal(walk.prop.userData.roller.rotation.y, roll);
        for (const [i, bone] of human.skeleton.bones.entries()) {
          assert.ok(bone.quaternion.clone().normalize().angleTo(bones[i]) < 1e-6, 'same pose after a seek: ' + bone.name);
        }
      } finally {
        walk.dispose();
      }
    }
  });
}
