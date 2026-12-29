import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Triangle, Vector3 } from 'three';
import { assembleHuman, createHelperDriver } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createPacketProp } from 'parametric-human/props/packets';
import { planPacketOpening } from 'parametric-human/solvers/packets';
import { handSkin, patch } from '../src/shared/hand-contact.mjs';
import { lipReader } from '../src/solvers/rim.mjs';
import { distance, named, surface } from './support/mouth.mjs';
import { daily, posing, smooth } from './support/continuity.mjs';

const folder = process.env.HUMAN_BASES;
const vector = a => new Vector3().fromArray(a);

test('a wrong packet, method or difficulty cannot silently choose a bite', () => {
  const human = { meta: { stage: 'adult' } };
  for (const options of [{ method: 'bite' }, { packet: 'tray_lid', method: 'teeth' }, { packet: 'bag' },
    { difficulty: NaN }, { difficulty: -1 }, { difficulty: 1.1 }, { hand: 'middle' }, { tryHandFirst: true }, { tryHandsFirst: 1 }])
    assert.throws(() => planPacketOpening(human, options), /Expected|Invalid|Unknown/);
  assert.throws(() => createPacketProp('constructor'), /Unknown/);
});

test('neither a missing adult stage nor an underage recipe can reach the jaw or hands', () => {
  for (const meta of [{}, { stage: 'teenager' }, { stage: 'baby' }, { stage: 'adult' }])
    assert.throws(() => planPacketOpening({ meta, recipe: { age: 17 } }, { method: 'teeth' }), /adult/);
});

// Sample the actual triangles, independently of the coordinates reported by
// the plan. A pinch centred on empty air can still have excellent wrist IK.
function nearest(mesh, p) {
  const { index, attributes: { position } } = mesh.geometry;
  const triangle = new Triangle(), q = new Vector3(), local = mesh.worldToLocal(p.clone());
  let best = Infinity;
  for (let i = 0; i < index.count; i += 3) {
    triangle.a.fromBufferAttribute(position, index.getX(i));
    if (triangle.a.distanceToSquared(local) > .0004) continue;
    triangle.b.fromBufferAttribute(position, index.getX(i + 1));
    triangle.c.fromBufferAttribute(position, index.getX(i + 2));
    best = Math.min(best, triangle.closestPointToPoint(local, q).distanceTo(local));
  }
  return best;
}

function skinPoint(skin, i) {
  return skin.mesh.getVertexPosition(skin.sources[i], new Vector3()).applyMatrix4(skin.mesh.matrixWorld);
}

function pads(skin) {
  return ['thumb', 'index'].map(digit => {
    const { ids, weight } = patch(skin, digit + '.pulp.pad');
    return ids.reduce((p, i, j) => p.addScaledVector(skinPoint(skin, i), weight[j]), new Vector3());
  });
}

function checkPinch(human, prop, frame, side, working) {
  const { method, contacts } = frame.packet;
  const skin = handSkin(human.skeleton, side);
  if (!contacts[side].held) return;
  if (method === 'peel_lid' && !working) {
    const cup = prop.root.getObjectByName('cup');
    for (const digit of [0, 1, 2]) {
      const gaps = skin.members[digit].map(i => {
        const p = cup.worldToLocal(skinPoint(skin, i));
        return Math.hypot(p.x, p.z) - .037;
      });
      assert.ok(Math.abs(Math.min(...gaps)) < .001, 'fingers leave the cup');
    }
    return;
  }
  const face = method === 'peel' && !working ? 'back' : 'front';
  const strip = method === 'peel' || working && (method === 'tear');
  const mesh = prop.root.getObjectByName(method === 'peel_lid' ? 'foil' : face + (strip ? '_strip' : '_panel'));
  const pts = pads(skin);
  const centre = pts[0].clone().lerp(pts[1], .5);
  assert.ok(centre.distanceTo(vector(contacts[side].point)) < .001, side + ' loses its grip');
  for (const p of pts) assert.ok(nearest(mesh, p) < .0016, side + ' pad misses ' + mesh.name);
}

// Skin round the nose, lips and chin, including the moving lower jaw.
function faceClearance(human, lip) {
  const { mesh } = handSkin(human.skeleton, 'left'), { skinIndex } = mesh.geometry.attributes;
  const points = [];
  for (let i = 0; i < skinIndex.count; i++) {
    if (!/^(head|jaw)$/.test(human.skeleton.bones[skinIndex.getX(i)].name)) continue;
    const p = mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld);
    if (p.distanceTo(lip) < .095) points.push(p);
  }
  assert.ok(points.length);
  for (const side of ['left', 'right']) {
    const skin = handSkin(human.skeleton, side);
    for (let i = 0; i < skin.sources.length; i++) {
      const p = skinPoint(skin, i);
      if (p.distanceTo(lip) > .11) continue;
      assert.ok(points.every(q => q.distanceToSquared(p) > .005 ** 2), side + ' hand touches the face');
    }
  }
}

if (folder) test('a short seated adult can lower a large bag after biting without losing the far grip', async t => {
  const human = assembleHuman(await loadHuman(join(folder, 'female_base.glb')), {
    level: 'crowd', build: 'lean', stature: 'short',
  });
  const plan = planPacketOpening(human, { method: 'teeth', hand: 'left', difficulty: 1, seat: .45 });
  const prop = createPacketProp(plan.packet), helpers = createHelperDriver(human);
  t.after(() => { prop.dispose(); human.dispose(); });
  for (const delay of [.46, .54, .62, .7, .78, .86]) {
    const frame = plan.sample(plan.release + delay);
    helpers();
    human.root.updateMatrixWorld(true);
    prop.apply(frame);
    checkPinch(human, prop, frame, 'right', false);
    checkPinch(human, prop, frame, 'left', true);
  }
});

if (folder) for (const sex of ['female', 'male']) {
  const load = () => loadHuman(join(folder, sex + '_base.glb'));
  test(sex + ' keeps both grips as a standing bag, seated sachet and cup yield and recoil', async t => {
    const human = assembleHuman(await load(), { level: 'crowd', build: sex === 'female' ? 'lean' : 'broad' });
    t.after(() => human.dispose());
    const helpers = createHelperDriver(human);
    for (const packet of ['chips_bag', 'sauce_sachet', 'tray_lid']) {
      const hand = sex === 'female' ? 'left' : 'right';
      const seat = packet === 'sauce_sachet' ? .45 : undefined;
      const plan = planPacketOpening(human, { packet, hand, seat, difficulty: .8 });
      const prop = createPacketProp(packet);
      t.after(() => prop.dispose());
      smooth(packet, posing(human)(t => plan.sample(t)), { from: plan.pop - .1, to: plan.pop + .48, ...daily });
      const sample = t => {
        const frame = plan.sample(t);
        helpers();
        human.root.updateMatrixWorld(true);
        prop.apply(frame);
        prop.root.updateMatrixWorld(true);
        for (const side of ['left', 'right']) checkPinch(human, prop, frame, side, side === hand);
        if (seat) assert.equal(frame.pose.surfaceY, seat);
        return frame;
      };
      const first = sample(plan.reset), before = prop.root.children.at(-1).geometry.attributes.position.array.slice();
      assert.equal(first.packet.opening, 0);
      for (const t of [plan.pop, plan.pop + .1, plan.pop + .33]) sample(t);
      const end = sample(plan.duration);
      assert.equal(end.packet.opening, 1);
      const vertices = prop.root.children.at(-1).geometry.attributes.position.array;
      assert.ok(vertices.every(Number.isFinite));
      assert.notDeepEqual(vertices, before);
      assert.deepEqual(sample(plan.reset).packet, first.packet);
      assert.deepEqual(vertices, before);
    }
  });

  test(sex + ' clamps the corner at the incisors only after the hands clear the face', async t => {
    const human = assembleHuman(await load(), { level: 'live', wardrobe: ['basic_top', 'trousers'] });
    t.after(() => human.dispose());
    const helpers = createHelperDriver(human), lips = lipReader(human);
    const hand = sex === 'female' ? 'right' : 'left';
    const pose = { root: { yaw: .45, x: .7 }, joints: { knee_r: { flex: 7 } } };
    const plan = planPacketOpening(human, { packet: 'snack_pouch', hand, pose, tryHandsFirst: true, difficulty: .9 });
    const direct = planPacketOpening(human, { method: 'teeth', hand });
    assert.ok(plan.bite > direct.bite && plan.reset < plan.bite && !direct.reset);
    assert.equal(plan.method, 'teeth');
    const prop = createPacketProp(plan.packet);
    t.after(() => prop.dispose());
    const arrive = plan.sample(plan.bite);
    assert.equal(arrive.pose.joints.knee_r.flex, 7);
    assert.equal(arrive.packet.clamp, 0);
    assert.equal(plan.sample(plan.reset).packet.opening, 0);
    const change = plan.reset + .3;
    for (const time of [change, plan.bite - .12, plan.bite, plan.bite + .18, plan.pop, plan.release, plan.release + .18]) {
      const frame = plan.sample(time);
      helpers();
      human.root.updateMatrixWorld(true);
      prop.apply(frame);
      for (const side of ['left', 'right']) {
        assert.equal(frame.packet.contacts[side].held, side !== hand || time !== change);
        checkPinch(human, prop, frame, side, side === hand);
      }
      if (time === change) {
        const [thumb, index] = pads(handSkin(human.skeleton, hand));
        assert.ok(thumb.distanceTo(index) > .01, 'closed fingers slide along the wrapper during the regrip');
      }
      const { upper, lower, inward } = lips();
      assert.ok(upper.distanceTo(lower) < .016, 'the jaw opens for a mouthful instead of a foil corner');
      const middle = upper.lerp(lower, .5);
      faceClearance(human, middle);
      if (time < plan.bite + .18 || time > plan.release) continue;
      const tip = vector(frame.packet.corner);
      assert.ok(nearest(prop.root.getObjectByName('front_strip'), tip) < .001, 'bite misses foil');
      assert.ok(tip.distanceTo(middle.addScaledVector(inward, .0105)) < .001);
      assert.ok(distance(tip, surface(named(human, 'LOD0_teeth'))) < 3, 'foil floats outside teeth');
      assert.ok(frame.pose.morphs.jaw_open < .25 * arrive.pose.morphs.jaw_open);
      assert.equal(frame.packet.clamp, 1);
    }
    const end = plan.sample(plan.duration);
    assert.equal(end.packet.clamp, 0);
    assert.ok(vector(end.packet.corner).distanceTo(vector(arrive.packet.corner)) > .2);
    assert.deepEqual(plan.sample(plan.bite).packet, arrive.packet);
  });
}
