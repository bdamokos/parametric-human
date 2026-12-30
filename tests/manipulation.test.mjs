import test from 'node:test';
import { checkGripTransitions } from './support/arm-speed.mjs';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { Quaternion, Raycaster, Vector3 } from 'three';
import { OBJECTS, createObjectProp } from '../src/props/objects.mjs';
import { planManipulation } from '../src/solvers/manipulation.mjs';
import { fitHandle } from '../src/solvers/object-grasp.mjs';
import { readObject } from '../src/solvers/object-motion.mjs';
import { handSkin, patch, patchPoint, poseSkin } from '../src/shared/hand-contact.mjs';
import { armFaults, gripFaults } from './support/grip-pads.mjs';
import { objectContact } from './support/object-contact.mjs';
import { cover } from './support/cover.mjs';

test('a misspelled grip or mesh option cannot silently select the defaults', () => {
  assert.throws(() => planManipulation(null, OBJECTS.jar, { hands: 'left' }), /hands.*hand.*position/);
  assert.throws(() => planManipulation(null, OBJECTS.jar, { pose: { joint: {} } }), /joint.*joints/);
  assert.throws(() => planManipulation(null, OBJECTS.glass, { supportPoint: [.2, .8, .3] }), /supportPoint.*Vector3/);
  assert.throws(() => createObjectProp(OBJECTS.jar, { segment: 12 }), /segment.*segments/);
});

test('a misspelt field cannot silently remove resistance, move a part or stop a path', () => {
  for (const [source, edit, message] of [
    ['jar', o => o.parts[1].fixed = 'no', /fixed.*boolean/],
    ['jar', o => o.motion.torqueNM = 3, /torqueNM.*torqueNm/],
    ['jar', o => o.handles[1].offest = .02, /offest.*offset/],
    ['jar', o => o.parts[1].centre = [1, 0, 0], /centre.*center/],
    ['glass', o => o.motion.poses[0].position = [1, 0, 0], /position.*offset/],
    ['glass', o => o.handles[0].style = 'hold', /hold.*wrap.*pinch/],
    ['glass', o => delete o.motion, /motion.*turn.*path.*sip/],
    ['glass', o => o.motion.type = 'twist', /motion.*turn.*path.*sip/],
    ['jar', o => { o.motion.angleDeg = 200; delete o.motion.strokeDeg; }, /strokeDeg/],
  ]) {
    const description = structuredClone(OBJECTS[source]);
    edit(description);
    assert.throws(() => readObject(description), message);
  }
});

test('a quarter turn puts the rendered rail and the contact axis along Z', () => {
  const rail = structuredClone(OBJECTS.lever);
  rail.parts[0].yaw = 90;
  const prop = createObjectProp(rail);
  const direction = new Vector3(0, 1, 0).applyQuaternion(prop.root.getObjectByName('rail').quaternion);
  const { part } = readObject(rail).grips[0];
  const contact = new Vector3(1, 0, 0).applyAxisAngle(new Vector3(0, 1, 0), part.yaw);
  assert.ok(direction.z < -.999 && direction.distanceTo(contact) < 1e-8);
  prop.dispose();
});

test('switching hands on one long rail keeps the right hand on the negative X side', () => {
  const rail = structuredClone(OBJECTS.lever);
  rail.parts[0].height = .46;
  rail.handles = [-.15, .15].map(offset => ({ part: 'rail', style: 'wrap', offset }));
  for (const hand of ['right', 'left']) {
    const [active, support] = readObject(rail, hand).grips;
    assert.equal(active.offset < support.offset, hand === 'right');
  }
});

test('a threaded cap opens counterclockwise and stops rising while the fingers regrip', () => {
  for (const [object, hand] of [[OBJECTS.jar, 'right'], [OBJECTS.waterBottle, 'left']]) {
    const path = readObject(object, hand);
    let prev = path.at(0), resets = 0;
    for (let i = 1; i <= 240; i++) {
      const next = path.at(path.duration * i / 240);
      // The near edge moves right as seen from the front. Measure the
      // actual orientation of the part independently of the hand's roll.
      const before = new Vector3(0, 0, 1).applyQuaternion(prev.rotation);
      const after = new Vector3(0, 0, 1).applyQuaternion(next.rotation);
      assert.ok(before.cross(after).y >= -1e-10);
      if (next.angle > prev.angle) assert.ok(next.offset.y > prev.offset.y);
      if (prev.open < .45 && next.open >= .45) resets++;
      if (next.open > 0 && prev.open > 0) {
        assert.equal(next.angle, prev.angle);
        assert.equal(next.offset.y, prev.offset.y);
      }
      prev = next;
    }
    assert.equal(resets, Math.ceil(object.motion.angleDeg / object.motion.strokeDeg) - 1);
    assert.ok(Math.abs(prev.angle - object.motion.angleDeg * Math.PI / 180) < 1e-8);
  }
});

test('a seeded turn varies the purchases without sliding the cap during a return', () => {
  function strokes(seed) {
    const object = structuredClone(OBJECTS.waterBottle);
    object.motion.seed = seed;
    const path = readObject(object);
    const angles = [];
    let returned = false;
    for (let i = 0; i <= 500; i++) {
      const { angle, open } = path.at(path.duration * i / 500);
      if (open && !returned) angles.push(angle);
      returned = !!open;
    }
    angles.push(path.at(path.duration).angle);
    return angles.map((angle, i) => (angle - (angles[i - 1] ?? 0)) * 180 / Math.PI);
  }
  const turns = strokes(7);
  assert.ok(turns.reduce((sum, angle) => sum + angle, 0) >= 360 - 1e-8, 'cap comes off before a full turn');
  assert.notDeepEqual(strokes(8), turns);
  assert.deepEqual(strokes(7), turns);
  assert.ok(turns.every(t => t > 0 && t <= OBJECTS.waterBottle.motion.strokeDeg + 1e-8));
  assert.ok(turns.at(-1) < Math.min(...turns.slice(1, -1)));
});

test('a lid starts lifting during its last turn and keeps rising after it stops turning', () => {
  for (const object of [OBJECTS.jar, OBJECTS.jam]) {
    const path = readObject(object);
    const endOfTurn = path.duration - .5;
    const { angle, lifted } = path.at(endOfTurn - .035);
    assert.ok(angle < object.motion.angleDeg * Math.PI / 180);
    assert.ok(lifted * object.motion.rise > .0003 && lifted * object.motion.rise < .003);
    const before = path.at(endOfTurn + .1);
    const after = path.at(endOfTurn + .25);
    assert.equal(before.angle, after.angle);
    assert.ok(after.offset.y > before.offset.y);
  }
});

test('rejects a missing handle and a return stroke about the wrong axis', () => {
  assert.throws(() => readObject({ ...OBJECTS.jar, handles: [{ part: 'rim' }] }), /Unknown handle/);
  assert.throws(() => readObject({ ...OBJECTS.jar, motion: { ...OBJECTS.jar.motion, axis: [1, 0, 0] } }), /coaxial/);
});

test('a spring returns its lever to rest before the hand lets go', () => {
  const path = readObject(OBJECTS.lever);
  assert.ok(path.at(path.duration / 2).angle < -.1);
  assert.ok(Math.abs(path.at(path.duration).angle) < 1e-10);
});

test('the free surface stays level on both pours and never rises above the low rim', t => {
  const vessel = OBJECTS.glass, prop = createObjectProp(vessel);
  t.after(() => prop.dispose());
  const { radius, height, thickness } = vessel.parts[0];
  const liquid = prop.root.getObjectByName('glass_liquid'), v = new Vector3();
  for (const hand of ['left', 'right']) {
    const path = readObject(vessel, hand);
    for (const time of [path.duration, 1.35, 1.65, 0]) {
      const { rotation, fill } = path.at(time);
      const moving = { position: [0, 0, 0], rotation: rotation.toArray() };
      prop.apply({ moving, fixed: moving, fill });
      prop.root.updateMatrixWorld(true);
      const p = liquid.geometry.attributes.position;
      const top = v.fromBufferAttribute(p, 1).applyMatrix4(liquid.matrixWorld).y;
      for (let i = 1; i < p.count; i += 2) {
        assert.ok(p.getY(i) <= height / 2 + 1e-6);
        assert.ok(Math.hypot(p.getX(i), p.getZ(i)) <= radius - thickness);
        assert.ok(Math.abs(v.fromBufferAttribute(p, i).applyMatrix4(liquid.matrixWorld).y - top) < 1e-6);
      }
      if (time === 0 || time === path.duration) {
        const depth = top + height / 2 - thickness;
        assert.ok(Math.abs(depth / (height - thickness) - fill) < 1e-6);
      }
    }
  }
});

test('seeking before the pen touches paper removes the entire stroke', t => {
  const path = readObject(OBJECTS.pen), prop = createObjectProp(OBJECTS.pen);
  t.after(() => prop.dispose());
  const pose = { position: [0, 0, 0], rotation: [0, 0, 0, 1] };
  const visible = time => {
    prop.apply({ ...path.at(time), moving: pose, fixed: pose });
    return prop.fixed.getObjectByName('ink').count;
  };
  const done = visible(path.duration);
  assert.ok(done > 1);
  const ink = prop.fixed.getObjectByName('ink');
  ink.computeBoundingBox();
  assert.ok(Math.abs(ink.boundingBox.min.y) < .0001 && ink.boundingBox.max.y < .001, 'ink left the sheet');
  assert.equal(visible(0), 0);
  assert.ok(visible(path.duration / 2) < done);
  assert.equal(visible(path.duration), done);
});

test('the pen slows in the bends of a letter and speeds up on the straights', () => {
  const strokes = OBJECTS.pen.motion.poses.filter(({ offset }) => !offset[1]), pairs = [];
  const step = i => strokes[i].offset.map((x, k) => x - strokes[i - 1].offset[k]), speeds = strokes.map((s, i) => i && Math.hypot(...step(i)) / s.seconds);
  // Clear of both ends, where the pen gets up to speed.
  for (let i = 6; i < strokes.length - 7; i++) {
    const [a, , b] = step(i), [c, , d] = step(i + 1);
    const bend = 2 * Math.abs(Math.atan2(a * d - b * c, a * c + b * d)) / (Math.hypot(a, b) + Math.hypot(c, d));
    if (bend > 50) pairs.push([Math.log(bend), Math.log((speeds[i] + speeds[i + 1]) / 2)]);
  }
  const mean = k => pairs.reduce((sum, p) => sum + p[k], 0) / pairs.length, [x, y] = [mean(0), mean(1)];
  const slope = pairs.reduce((sum, p) => sum + (p[0] - x) * (p[1] - y), 0) / pairs.reduce((sum, p) => sum + (p[0] - x) ** 2, 0);
  assert.ok(slope > -.38 && slope < -.2, 'speed goes with curvature to the power of ' + slope);
  assert.ok(Math.max(...speeds) < .15, 'the pen dashes at ' + Math.max(...speeds) + ' m/s');
});

const folder = process.env.HUMAN_BASES;
// Default horizontal reach on the adult male base, with the work surface
// moved to desk height or the lock raised above the elbow.
if (folder) for (const [name, x, z] of [
  ['pen', .033108, .409982], ['waterBottle', 0, .387864], ['key', .121395, .420971],
]) {
  test('a left-handed ' + name + ' reach keeps contact without a fast elbow swing', async t => {
    const human = assembleHuman(await loadHuman(join(folder, 'male_base.glb')), {
      level: { name: 'crowd', body: 'full' }, wardrobe: ['long_sleeve', 'trousers'],
      ...(name === 'pen' ? {} : { build: 'muscular' }),
    });
    t.after(() => human.dispose());
    const object = structuredClone(OBJECTS[name]), hand = 'left';
    if (name === 'pen') object.handles[0].style = 'quadrupod';
    const hip = { raise: 91, abduct: 6 }, knee = { flex: 95 };
    const pose = { seat: true, surfaceY: .45, joints: { hip_l: hip, hip_r: hip, knee_l: knee, knee_r: knee } };
    const options = name === 'key' ? { position: [x, 1.30, z] }
      : { position: [x, .74 - readObject(object, hand).baseY, z], pose };
    const plan = planManipulation(human, object, { hand, ...options });
    const last = {};
    for (let i = 0; i <= Math.ceil(plan.duration * 20); i++) {
      const time = i / 20, frame = plan.sample(time);
      for (const side of ['left', 'right']) {
        const arm = frame.arms[side];
        if (!arm) continue;
        const elbow = human.bones['lowerarm_' + side[0]].getWorldPosition(new Vector3());
        if (last[side]) assert.ok(elbow.distanceTo(last[side]) <= .15, side + ' elbow over 3 m/s at ' + time);
        last[side] = elbow;
        const grip = frame.hands[side];
        if (!grip || grip.open) continue;
        if (name === 'pen') {
          const target = new Quaternion().fromArray(frame.moving.rotation).multiply(plan.fits[0].turn);
          const degrees = arm.quaternion.angleTo(target) * 180 / Math.PI;
          assert.ok(Math.abs(arm.orientationError - degrees) < .0001, 'wrist error must be in degrees');
        }
        const fingers = name === 'pen' ? ['thumb', 'index', 'middle', 'ring']
          : side === hand ? ['thumb', 'index'] : ['thumb', 'index', 'middle'];
        const part = object.parts.find(p => p.id === grip.part);
        const gaps = objectContact(human, side, [part], frame)[grip.part];
        for (const digit of fingers) assert.ok(Math.abs(gaps[digit]) < .003,
          `${side} ${digit} misses ${grip.part} by ${gaps[digit]} m at ${time}, wrist error ${arm.orientationError}`);
      }
    }
  });
}

if (folder) test('a close lever across the body stays in the hand through the spring return', async t => {
  const human = assembleHuman(await loadHuman(join(folder, 'female_base.glb')), {
    level: { name: 'crowd', body: 'full' }, wardrobe: ['long_sleeve', 'trousers'],
  });
  t.after(() => human.dispose());
  // Across the body the forearm can run out of rotation. Directly in
  // front of the chest it can push the thumb through the rail. Farther
  // out, the middle finger can catch the rail as the hand withdraws.
  for (const [x, z] of [[.06, .22], [-.06, .22], [-.18, .40]]) {
    const plan = planManipulation(human, OBJECTS.lever, { position: [x, 1.05, z] });
    checkGripTransitions(human, plan);
    for (let i = 0; i <= 80; i++) {
      const time = i * plan.duration / 80;
      const frame = plan.sample(time);
      const gaps = objectContact(human, 'right', OBJECTS.lever.parts, frame);
      const where = `at ${x}, ${z} m after ${time} s`;
      for (const [part, contact] of Object.entries(gaps))
        assert.ok(Math.min(...Object.values(contact)) > -.001, `hand in ${part} ${where}`);
      if (time >= plan.contact && time <= plan.release)
        assert.ok(Math.max(gaps.rail.index, gaps.rail.middle, gaps.rail.thumb) < .001, `lost lever ${where}`);
    }
  }
});

if (folder) for (const family of ['female', 'male']) {
  test('the index finger goes in front of the shirt on approach to a close lever: ' + family, async t => {
    const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), {
      level: { name: 'crowd', body: 'full' }, wardrobe: ['long_sleeve', 'trousers'],
    });
    t.after(() => human.dispose());
    const plan = planManipulation(human, OBJECTS.lever, { position: [.06, 1.05, .22] });
    plan.sample(.46 * plan.contact);
    human.root.updateMatrixWorld(true);
    const shirt = human.lod[0].find(({ material }) => material.name === 'Garment_top');
    const finger = human.bones.index_03_r.getWorldPosition(new Vector3());
    const ray = new Raycaster(finger.clone().add(new Vector3(0, 0, 1)), new Vector3(0, 0, -1));
    const [front] = ray.intersectObject(shirt);
    assert.ok(front && finger.z > front.point.z, 'the finger must pass in front of the shirt at its height');
  });
}

if (folder) test('a drawer grip clears the front or identifies the part blocking the fingers', async t => {
  const human = assembleHuman(await loadHuman(join(folder, 'female_base.glb')), {
    build: 'lean', level: { name: 'crowd', body: 'full' }, wardrobe: ['long_sleeve', 'trousers'],
  });
  t.after(() => human.dispose());
  for (const clearance of [.008, .029, .055]) {
    const drawer = {
      massKg: .35,
      parts: [
        { id: 'bar', type: 'cylinder', radius: .007, height: .16, horizontal: true },
        { id: 'front', half: [.25, .098, .009], center: [0, 0, .016 + clearance] },
      ],
      handles: [{ part: 'bar', style: 'wrap' }],
      motion: { type: 'path', poses: [{ offset: [0, 0, -.08] }, { offset: [0, 0, 0] }] },
    };
    if (clearance === .008) {
      assert.throws(() => planManipulation(human, drawer), /front is in the way/);
      continue;
    }
    const plan = planManipulation(human, drawer);
    for (let i = 0; i <= 40; i++) {
      const time = i * plan.duration / 40, frame = plan.sample(time);
      const { bar, front } = objectContact(human, 'right', drawer.parts, frame);
      for (const [digit, gap] of Object.entries(front))
        assert.ok(gap > -.001, `${digit} inside drawer front by ${-gap} m`);
      assert.ok(Math.min(...Object.values(bar)) > -.001, `hand in bar at ${time}`);
      if (time >= plan.contact && time <= plan.release)
        assert.ok(Math.max(bar.index, bar.middle) < .001, `lost drawer pull at ${time}`);
    }
    // Touching only the near face would let the drawer slide away.
    const { moving } = plan.sample((plan.contact + plan.release) / 2);
    const { mesh, sources, region } = handSkin(human.skeleton, 'right');
    const p = new Vector3(), behind = new Set();
    for (let i = 0; i < sources.length; i++) {
      mesh.getVertexPosition(sources[i], p).applyMatrix4(mesh.matrixWorld);
      if (p.y <= moving.position[1] && p.z > moving.position[2] + drawer.parts[0].radius) behind.add(region[i]);
    }
    assert.ok(behind.has(1) && behind.has(2), 'the index and middle fingers must hook behind the bar');
  }
});

if (folder) for (const [family, hand, crowd] of [['male', 'left'], ['female', 'right'], ['male', 'left', true]]) {
  test(family + ' keeps the lower hand on the jar as the upper hand twists and lifts' + (crowd ? ' (crowd)' : ''), async t => {
    const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), {
      level: crowd ? { name: 'crowd', body: 'full' } : 'live',
      build: family === 'male' ? 'athletic' : 'lean', wardrobe: ['long_sleeve', 'trousers'],
    });
    t.after(() => human.dispose());
    const pose = { joints: { spine: { twist: 0 } } };
    const plan = planManipulation(human, OBJECTS.jar, { hand, pose });
    checkGripTransitions(human, plan);
    const rest = plan.sample(0);
    const body = OBJECTS.jar.parts.find(p => p.id === 'body');
    const table = rest.fixed.position[1] + body.center[1] - body.height / 2;
    for (const side of ['left', 'right']) {
      const { mesh, sources } = handSkin(human.skeleton, side);
      const p = new Vector3();
      let lowest = Infinity;
      for (const i of sources)
        lowest = Math.min(lowest, mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).y);
      assert.ok(Math.abs(lowest - table) < .001, side + ' hand must start on the tabletop beside the jar');
    }
    const check = time => {
      const frame = plan.sample(time);
      for (const [side, { part, open }] of Object.entries(frame.hands)) {
        const gaps = objectContact(human, side, OBJECTS.jar.parts, frame);
        for (const [id, digits] of Object.entries(gaps)) {
          for (const [digit, gap] of Object.entries(digits))
            assert.ok(gap > -.001, `${side} ${digit} in ${id} by ${-gap} at ${time}`);
        }
        if (open === 0) {
          assert.ok(Math.abs(gaps[part].thumb) < .001, `${side} thumb off ${part}`);
          assert.ok(Math.min(gaps[part].index, gaps[part].middle) < .001, `${side} fingers off ${part}`);
          assert.deepEqual(gripFaults(human, side, plan, frame), [], `${side} hand on ${part} at ${time}`);
        }
      }
      return human.bones['hand_' + hand[0]].matrixWorld.clone();
    };
    const contact = check(plan.contact);
    check(plan.release);
    check((plan.contact + plan.release) / 2);
    check(plan.contact - .22);
    // The supporting thumb passes the overhanging rim on the way in.
    for (let i = 55; i <= 70; i++) check(plan.contact * i / 100);
    const path = readObject(OBJECTS.jar, hand);
    const work = (plan.release + plan.contact - path.duration) / 2;
    const loaded = plan.sample(work + path.checkpoints[1]);
    const held = new Quaternion().fromArray(loaded.fixed.rotation);
    assert.ok(held.y < 0, 'the other hand must give against the opening torque');
    let returned = false;
    for (let at = path.checkpoints[2]; at < path.duration; at += 1 / 30) {
      if (path.at(at).open < .5) continue;
      const frame = plan.sample(work + at);
      const { lid } = objectContact(human, hand, OBJECTS.jar.parts, frame);
      assert.ok(lid.middle < .02, 'fingers spring away from the lid between turns');
      assert.ok(Math.min(...Object.values(lid)) > -.001, 'fingers pass through the lid on the way back');
      returned = true;
    }
    assert.ok(returned);
    pose.joints.spine.twist = 30;
    assert.ok(check(plan.contact).equals(contact));
  });
}

if (folder) for (const [family, build, size, hand, stature, crowd] of [
  ['female', 'broad', 1.08, 'left'],
  ['male', 'athletic', 1, 'left'],
  ['female', 'broad', 1.06, 'right', 'tall', true],
  ['female', 'broad', 1.06, 'right', 'tall'],
]) {
  test(`the ${hand} wrist stays within 40 degrees while removing the jam lid (${family}, ${build}, ${size}${crowd ? ', crowd' : ''})`, async t => {
    const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), {
      build, stature, level: crowd ? { name: 'crowd', body: 'full' } : 'live',
      proportions: { hand: size }, wardrobe: ['long_sleeve', 'trousers'],
    });
    t.after(() => human.dispose());
    const jam = OBJECTS.jam;
    const plan = planManipulation(human, jam, { hand });
    checkGripTransitions(human, plan);
    const times = Array.from({ length: Math.ceil((plan.duration - plan.contact) * 30) }, (_, i) => plan.contact + i / 30);
    for (const time of [...times, plan.release, plan.duration]) {
      const frame = plan.sample(time);
      assert.deepEqual(armFaults(human, hand, frame), [], `${hand} arm at ${time.toFixed(3)} s`);
      const { lid, rim, body } = objectContact(human, hand, jam.parts, frame);
      for (const [name, digits] of Object.entries({ lid, rim, body })) {
        assert.ok(Math.min(...Object.values(digits)) > -.001, `hand pierces ${name} at ${time.toFixed(3)} s`);
      }
    }
    for (const time of [plan.contact, plan.release, plan.duration]) {
      const frame = plan.sample(time);
      assert.equal(frame.hands[hand].open, 0);
      assert.deepEqual(gripFaults(human, hand, plan, frame), [], `lid grip at ${time.toFixed(3)} s`);
    }
  });
}

// Edge contact alone can leave a hollow under the thumb. Measure the skin
// inside the footprint of each flat face of the turned bow.
function keyPads(human, hand, { half, center = [0, 0, 0] }, { moving }) {
  const { mesh, sources, region } = handSkin(human.skeleton, hand);
  const local = new Vector3(), origin = new Vector3().fromArray(moving.position), centre = new Vector3().fromArray(center);
  const back = new Quaternion().fromArray(moving.rotation).invert();
  const [x, y, z] = half, pads = [0, 0];
  for (const [i, id] of sources.entries()) {
    const digit = region[i];
    if (digit > 1) continue;
    mesh.getVertexPosition(id, local).applyMatrix4(mesh.matrixWorld).sub(origin).applyQuaternion(back).sub(centre);
    if (Math.abs(local.x) < x * .85 && Math.abs(local.z) < z * .85 &&
        Math.abs(local.y - (digit ? -y : y)) < .001) pads[digit]++;
  }
  return pads;
}

if (folder) for (const size of [.93, 1, 1.08]) {
  test(`the right index supports the key bow on its face through the turn (male, soft, ${size})`, async t => {
    const human = assembleHuman(await loadHuman(join(folder, 'male_base.glb')), {
      build: 'soft', level: 'live', proportions: { hand: size }, wardrobe: ['long_sleeve', 'trousers'],
    });
    t.after(() => human.dispose());
    const object = OBJECTS.key, hand = 'right', bow = object.parts.find(part => part.id === 'bow');
    const plan = planManipulation(human, object, { hand });
    for (let i = 0; i <= 90; i++) {
      const time = i * plan.duration / 90, frame = plan.sample(time);
      for (const [part, digits] of Object.entries(objectContact(human, hand, object.parts, frame))) {
        for (const [digit, gap] of Object.entries(digits))
          assert.ok(gap > -.001, `${digit} pierces ${part} by ${-1000 * gap} mm at ${time.toFixed(3)} s`);
      }
      if (frame.hands[hand].open) continue;
      const [thumb, index] = keyPads(human, hand, bow, frame);
      assert.ok(thumb >= 2 && index >= 4, `thumb and index skin on opposing faces of the bow at ${time.toFixed(3)} s: ${thumb}, ${index}`);
    }
  });
}

// Contact alone also admits two fingers laid across the shaft. Check
// the direction from tip to last joint and the actual pads above the nib.
function checkWritingGrip(human, hand, frame, nib, shaft) {
  const skin = handSkin(human.skeleton, hand), { model } = skin;
  const { values } = frame.hands[hand];
  const degrees = 180 / Math.PI;
  poseSkin(skin, values);
  const point = name => patchPoint(skin, patch(skin, name)).applyMatrix4(model.hand.matrixWorld);
  const joint = model.digits.index.at(-1).p.clone().applyMatrix4(model.hand.matrixWorld);
  const distal = joint.sub(point('index.tip')).normalize();
  const angle = degrees * distal.angleTo(shaft);
  assert.ok(angle > 18 && angle < 55, `distal index crosses pen at ${angle}°`);
  // A plausible 3-D inclination can still look like a finger pointing
  // straight across the pen from the front or over the writer's head.
  for (const [view, k] of [['overhead', 1], ['front', 2]]) {
    const project = v => v.clone().setComponent(k, 0);
    const projected = degrees * project(distal).angleTo(project(shaft));
    assert.ok(projected < 55, `${view} index crosses pen at ${projected}°`);
  }
  const pip = degrees * values[model.find['index.pip'].index];
  const dip = degrees * values[model.find['index.dip'].index];
  assert.ok(pip > 30 && pip < 75 && dip < 28, `index bends ${pip}° at PIP and ${dip}° at DIP`);
  for (const digit of ['index', 'thumb']) {
    const height = point(digit + '.pad').sub(nib).dot(shaft);
    assert.ok(height > .018 && height < .032, `${digit} pad ${height} m from nib`);
  }
}

// Neither the sleeve nor the arm's pose before the reach touches the pen. When
// two holds score alike, though, the last digits of a sum pick between them.
if (folder) test('the pen is held the same way in every sleeve and from every pose', async t => {
  const base = await loadHuman(join(folder, 'male_base.glb'));
  const object = structuredClone(OBJECTS.pen);
  object.handles[0].style = 'quadrupod';
  const { grips, parts } = readObject(object, 'right');
  let first;
  for (const sleeve of ['long_sleeve', 'basic_top', 'hoodie']) {
    const human = assembleHuman(base, { build: 'athletic', level: 'live', wardrobe: [sleeve, 'trousers'] });
    t.after(() => human.dispose());
    for (const joints of [{}, { shoulder_r: { abduct: 20 } }, { shoulder_r: { raise: 30 }, elbow_r: { flex: 40 } }]) {
      human.setPose({ joints });
      const { wrist, values } = fitHandle(human, 'right', { ...grips[0], writing: true }, parts);
      const hold = [...wrist.toArray().map(x => 1000 * x), ...Array.from(values, x => x * 180 / Math.PI)];
      first ??= hold;
      hold.forEach((x, i) => assert.ok(Math.abs(x - first[i]) < .1, `${sleeve}: ${x} at ${i}, first ${first[i]}`));
    }
  }
});

// On a tall loop, carrying a rigid hand up the page would drag the
// little finger the full height of the letter.
function checkUpstroke(human, hand, object, plan, upPage) {
  const { model } = handSkin(human.skeleton, hand);
  const index = model.angles.filter(a => a.digit === 'index');
  const sample = t => {
    const frame = plan.sample(t);
    const finger = human.bones['pinky_02_' + hand[0]].getWorldPosition(new Vector3());
    const pen = new Vector3().fromArray(frame.moving.position);
    return { finger: finger.dot(upPage), nib: pen.dot(upPage), values: frame.hands[hand].values };
  };
  const poses = object.motion.poses;
  const top = poses.findIndex(p => p.offset[2] > .017);
  const low = sample(poses[0].seconds), high = sample(poses.slice(0, top + 1).reduce((t, p) => t + p.seconds, 0));
  assert.ok(Math.abs(high.finger - low.finger) < .6 * (high.nib - low.nib), 'hand follows the full letter height');
  assert.ok(index.some(({ index: i }) => Math.abs(high.values[i] - low.values[i]) > Math.PI / 180),
    'index does not steer the pen');
}

// A small cap between large hands, on the finest skin. The pads are longer
// than the cap is high, so only contact counts and not where they sit on it.
if (folder) for (const { family, build, hand, size, seated } of [
  { family: 'female', build: 'athletic', hand: 'left', size: 1.1 },
  { family: 'male', build: 'soft', hand: 'right', size: 1.1, seated: true },
  { family: 'female', build: 'athletic', hand: 'right', size: 1.2, seated: true },
  { family: 'male', build: 'soft', hand: 'left', size: 1.2 },
]) test(`large hands open the bottle ${seated ? 'seated' : 'standing'} (${hand}, ${family}, ${size})`, async t => {
  const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), {
    level: 'live', build, stature: 'tall', proportions: { hand: size }, wardrobe: ['long_sleeve', 'trousers'],
  });
  t.after(() => human.dispose());
  const bottle = OBJECTS.waterBottle, hip = { raise: 91, abduct: 6 }, knee = { flex: 95 };
  const plan = planManipulation(human, bottle, seated ? { hand, position: [0, .74 - readObject(bottle, hand).baseY, .39],
    pose: { seat: true, surfaceY: .45, joints: { hip_l: hip, hip_r: hip, knee_l: knee, knee_r: knee } } } : { hand });
  for (const u of [.02, .1, .5, .9]) {
    const frame = plan.sample(plan.contact + u * (plan.release - plan.contact));
    for (const [side, { part, open }] of Object.entries(frame.hands)) {
      const gaps = objectContact(human, side, bottle.parts, frame);
      for (const [id, digits] of Object.entries(gaps)) for (const [digit, gap] of Object.entries(digits))
        assert.ok(gap > -.001, `${side} ${digit} in ${id} by ${-gap} at ${u}`);
      if (!open) for (const digit of ['thumb', 'index'])
        assert.ok(gaps[part][digit] < .001, `${side} ${digit} off ${part} by ${gaps[part][digit]} at ${u}`);
    }
  }
});

const actions = cover({
  name: ['key', 'lever', 'switch', 'jam', 'waterBottle', 'pen', 'glass', 'tumbler'],
  build: ['soft', 'lean', 'athletic', 'muscular', 'broad'],
  family: ['male', 'female'], hand: ['left', 'right'], size: [.93, 1.08],
}, { fixed: [
  { name: 'jam', family: 'female', hand: 'left', size: .93, build: 'soft' },
  { name: 'waterBottle', family: 'female', hand: 'left', size: 1.08, build: 'lean' },
  { name: 'pen', family: 'female', hand: 'left', size: 1.08, build: 'athletic' },
] });

// A four-finger grip can put the back of the pen through the thumb web
// even with all four contacts on the barrel.
actions.push({ name: 'pen', grip: 'quadrupod', family: 'female', hand: 'right', size: 1, build: 'lean' });
// A broader supporting finger can force the index well up the shaft
// even while all four contacts are within a millimetre.
actions.push({ name: 'pen', grip: 'quadrupod', family: 'male', hand: 'right', size: 1, build: 'athletic' });
// Moved down the page in one go, a pen ends up beyond the middle of the thumb.
actions.push({ name: 'pen', family: 'male', hand: 'right', size: 1, build: 'athletic' });
// After lifting the loose cap a straightening torso can take the wrist to its limit.
actions.push({ name: 'waterBottle', family: 'female', hand: 'right', size: 1, build: 'lean' });
// A broad index can cut into the cap as the palm bears down on it.
actions.push({ name: 'waterBottle', family: 'male', hand: 'left', size: 1, build: 'athletic', live: true });
// A deep lean puts the forearm against the chest as the jar comes in.
actions.push({ name: 'jam', family: 'female', hand: 'right', size: 1.06, build: 'broad', stature: 'tall' });
if (folder) for (const { name, family, hand, build, size, grip, live, stature } of actions) {
  test((grip ? grip + ' ' : '') + name + ' holds its load on the posed skin without piercing adjacent parts (' + hand + ', ' + family + ')', async t => {
    const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), {
      build, stature, proportions: { hand: size }, level: name === 'pen' || live ? 'live' : { name: 'crowd', body: 'full' },
      wardrobe: ['long_sleeve', 'trousers'],
    });
    t.after(() => human.dispose());
    const object = structuredClone(OBJECTS[name]);
    if (grip) object.handles[0].style = grip;
    const plan = planManipulation(human, object, { hand });
    checkGripTransitions(human, plan);
    if (['lever', 'key', 'switch', 'glass'].includes(name)) {
      // A completed reach followed by a separate closure strands the
      // wrist just short of the handle for a frame.
      const at = part => plan.sample(part * plan.contact).arms[hand].position;
      let previous = at(.5);
      for (let i = 21; i <= 32; i++) {
        const next = at(i / 40);
        assert.ok(next.distanceTo(previous) > .001, 'hand stops before it reaches the handle');
        previous = next;
      }
    }
    const check = time => {
      const frame = plan.sample(time);
      for (const [side, { part, open }] of Object.entries(frame.hands)) {
        const gaps = objectContact(human, side, object.parts, frame);
        for (const [id, digits] of Object.entries(gaps)) {
          for (const [digit, gap] of Object.entries(digits))
            assert.ok(gap > -.001, `${side} ${digit} in ${id} by ${-gap} at ${time}`);
        }
        if (part === 'cap' && open === 1 && time >= plan.contact && time <= plan.release)
          assert.ok(Math.min(gaps.cap.thumb, gaps.cap.index) > .005, 'fingers slide around the unloaded cap');
        if (!open) {
          if (object.motion.rise) assert.deepEqual(gripFaults(human, side, plan, frame), [], `${side} hand on ${part} at ${time}`);
          if (object.motion.rise && ['cap', 'lid'].includes(part) && object.handles[0].style === 'cap')
            assert.deepEqual(armFaults(human, side, frame), [], `${side} arm over ${part} at ${time}`);
          const loaded = name === 'switch' ? ['index'] : name === 'key' || part === 'cap'
            ? ['thumb', 'index'] : ['thumb', 'index', 'middle'];
          if (grip === 'quadrupod') loaded.push('ring');
          for (const d of loaded) assert.ok(gaps[part][d] < .001, `${d} off ${part} by ${gaps[part][d]}`);
        }
      }
      return frame;
    };
    const middle = (plan.contact + plan.release) / 2;
    const frame = check(middle);
    const released = check(plan.release);
    if (object.motion.rise) {
      // It is tilted on the way up and down.
      const base = object.parts.filter(p => p.fixed).reduce((a, b) => b.center[1] - b.height / 2 < a.center[1] - a.height / 2 ? b : a);
      const foot = base.center[1] - base.height / 2, table = plan.sample(0).fixed.position[1] + foot;
      for (let t = 0; t < plan.duration; t += .05) {
        const { position, rotation } = plan.sample(t).fixed, up = new Vector3(0, 1, 0).applyQuaternion(new Quaternion().fromArray(rotation));
        assert.ok(position[1] + foot * up.y - base.radius * Math.hypot(up.x, up.z) > table - .001, `${name} through the table at ${t}`);
      }
    }
    if (stature) check(plan.contact + .25 * (plan.release - plan.contact));
    if (object.motion.rise) {
      // The arm must not pull the thumb through the vessel as it lets go.
      for (let t = .2; t < .5; t += .05) {
        const side = hand === 'left' ? 'right' : 'left', gaps = objectContact(human, side, object.parts, plan.sample(plan.release + t));
        assert.ok(Math.min(...Object.values(gaps).flatMap(Object.values)) > -.001, `${side} hand drags at ${plan.release + t}`);
      }
      const last = check(plan.duration);
      const [x, y] = last.moving.position;
      const lid = object.parts.find(p => p.id === object.handles[0].part);
      assert.ok(Math.abs(x - last.fixed.position[0]) > lid.radius, 'lid still over the mouth of the vessel');
      assert.ok(y < last.fixed.position[1], 'hand still raised with lid');
      const gap = y - lid.height / 2 - (last.fixed.position[1] + readObject(object, hand).baseY);
      assert.ok(gap >= -1e-8, 'lid through table');
      if (name === 'waterBottle') {
        assert.ok(gap < .001 && last.hands[hand].open === 1, 'cap still held above the table');
        assert.deepEqual(check(plan.duration - .2).moving, last.moving, 'cap moves with the retreating hand');
      }
    }
    check(plan.contact * .73);
    check(plan.contact);
    if (name === 'waterBottle') {
      const path = readObject(object, hand);
      const work = (plan.release + plan.contact - path.duration) / 2;
      const turn = check(work + (path.checkpoints[1] + path.checkpoints[2]) / 2);
      assert.ok(turn.angleDeg > 0 && turn.angleDeg < object.motion.strokeDeg);
      assert.ok(Math.abs(released.angleDeg - object.motion.angleDeg) < 1e-8, 'turn must report the full travel in degrees');
      // Check the first release as densely as the earlier transfer.
      for (let t = path.checkpoints[2]; t < path.duration; t += .005) {
        if (path.at(t).angle > object.motion.strokeDeg * Math.PI / 180 + 1e-8) break;
        check(work + t);
      }
      let open = false, returns = 0;
      for (let t = path.checkpoints[2]; t < path.duration; t += .01) {
        const { returning } = path.at(t);
        if (returning === 1 && !open) {
          assert.equal(check(work + t).hands[hand].open, 1);
          returns++;
        }
        open = returning === 1;
      }
      assert.equal(returns, Math.ceil(object.motion.angleDeg / object.motion.strokeDeg) - 1);
    }
    assert.deepEqual(check(middle).moving, frame.moving);
    if (name === 'pen') {
      const sheet = new Quaternion().fromArray(frame.fixed.rotation);
      const right = new Vector3(-1, 0, 0).applyQuaternion(sheet);
      const upPage = new Vector3(0, 0, 1).applyQuaternion(sheet);
      const pointOnSheet = new Vector3().fromArray(frame.moving.position);
      assert.ok(hand === 'left' ? right.z < 0 : right.z > 0, 'page tilted toward the wrong hand');
      assert.ok(frame.arms[hand].position.clone().sub(pointOnSheet).dot(upPage) < 0, 'wrist crosses the line');
      const stroke = readObject(object, hand).at(middle).offset.applyQuaternion(sheet);
      const origin = new Vector3().fromArray(frame.fixed.position);
      assert.ok(right.dot(stroke) > 0 && pointOnSheet.distanceTo(origin.add(stroke)) < 1e-6, 'nib left the ink path');
      const axis = new Vector3(0, 1, 0).applyQuaternion(new Quaternion().fromArray(frame.moving.rotation));
      assert.ok(axis.z < 0 && axis.y > Math.sin(Math.PI / 4) && axis.y < Math.sin(Math.PI / 3), 'pen misses the thumb web');
      checkWritingGrip(human, hand, frame, pointOnSheet, axis);
      const prop = createObjectProp(object);
      t.after(() => prop.dispose());
      prop.apply(frame);
      prop.root.updateMatrixWorld(true);
      const nib = prop.root.getObjectByName('nib'), points = nib.geometry.attributes.position;
      const point = new Vector3();
      let tip = Infinity;
      for (let i = 0; i < points.count; i++)
        tip = Math.min(tip, point.fromBufferAttribute(points, i).applyMatrix4(nib.matrixWorld).y);
      assert.ok(Math.abs(tip - frame.fixed.position[1]) < .001, 'nib misses the sheet while drawing ink');
      for (const side of ['left', 'right']) {
        const { mesh, sources, region } = handSkin(human.skeleton, side);
        const p = new Vector3();
        const bearing = grip === 'quadrupod' ? 3 : 2;
        let support = Infinity, bearingGap = Infinity, bearingHeight;
        for (const [i, id] of sources.entries()) {
          mesh.getVertexPosition(id, p).applyMatrix4(mesh.matrixWorld);
          const height = p.y - frame.fixed.position[1];
          assert.ok(height > -.001, 'hand through the paper');
          const bears = side === hand ? region[i] === 4 || region[i] === 3 : region[i] < 5;
          if (bears) support = Math.min(support, height);
          if (side === hand && region[i] === bearing) {
            p.sub(pointOnSheet);
            const barrel = object.parts[0], along = p.dot(axis);
            if (Math.abs(along - barrel.center[1]) > barrel.height / 2) continue;
            p.addScaledVector(axis, -along);
            const gap = p.length() - barrel.radius;
            if (gap < bearingGap) {
              bearingGap = gap;
              bearingHeight = p.y;
            }
          }
        }
        assert.ok(support < .001, side + ' hand hovering above the paper');
        if (side === hand) assert.ok(bearingGap < .001 && bearingHeight < 0, 'the supporting finger must rest under the barrel');
      }
      checkUpstroke(human, hand, object, plan, upPage);
    }
    if (name === 'tumbler') {
      const { moving, fill } = frame;
      const rim = new Vector3(0, .062, -.033).applyQuaternion(new Quaternion().fromArray(moving.rotation))
        .add(new Vector3().fromArray(moving.position));
      const skin = human.lod[0].find(m => m.material.name === 'Human_skin');
      const chart = skin.geometry.attributes.uv1, p = new Vector3();
      let nearest = Infinity;
      for (let i = 0; i < chart.count; i++) {
        if (chart.getY(i) < .7 || Math.abs(chart.getX(i) - .5) > .08) continue;
        nearest = Math.min(nearest, skin.getVertexPosition(i, p).applyMatrix4(skin.matrixWorld).distanceTo(rim));
      }
      assert.ok(nearest < .002, 'rim clear of the lower lip by ' + nearest);
      assert.ok(human.mouth.opening < 2, 'mouth stays open behind the glass');
      assert.ok(frame.pose.morphs.blink > .5, 'lids stay raised during the sip');
      assert.ok(fill < object.parts[0].liquid.fill && fill > object.motion.after);
    }
    if (name === 'lever') {
      // The door stays put. A suggestion measured from the wrong
      // shoulder or from world zero leaves the lever out of reach.
      const position = [.8, 1.05, .93];
      let root;
      assert.throws(() => planManipulation(human, object, { position, hand, pose: { root: { x: -.4, z: .2 } } }), error => {
        root = error.suggestedRoot;
        return error instanceof RangeError && Number.isFinite(root?.x) && Number.isFinite(root?.z);
      });
      const retry = planManipulation(human, object, { position, hand, pose: { root } });
      const held = retry.sample(retry.contact);
      const { rail } = objectContact(human, hand, object.parts, held);
      assert.ok(Math.abs(rail.thumb) < .001 && Math.abs(rail.index) < .001, 'standing suggestion missed the handle');
    }
    if (name === 'key') {
      const pads = keyPads(human, hand, object.parts.find(p => p.id === 'bow'), plan.sample(middle));
      assert.ok(pads[0] >= 2 && pads[1] >= 1, 'key held at the edges of the bow ' + pads);
      assert.throws(() => planManipulation(human, object, { position: [0, 1, 4] }), /too far.*closer/);
      assert.throws(() => planManipulation(human, object, { position: [0, 1, -2] }), /behind.*face it/);
      assert.throws(() => planManipulation(human, object, { position: [0, .04, .28] }), /too low.*Raise/);
      const wide = structuredClone(OBJECTS.glass);
      wide.parts[0].radius = .14;
      assert.throws(() => planManipulation(human, wide), /too wide/);
    }
  });
}
