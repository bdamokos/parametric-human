import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { nursingHold } from '../src/poses/nursing.mjs';
import { armTest } from '../src/wardrobe/patterns.mjs';

const holds = ['cradle', 'cross_cradle', 'football', 'side_lying'];
const adult = { kind: 'body', stage: 'adult' };

test('only a dressed adult can take a feeding pose', () => {
  for (const hold of holds) {
    // An age override cannot turn another base into an adult.
    for (const kind of ['baby', 'child', 'teenager']) {
      assert.throws(() => nursingHold({ meta: { ...adult, kind }, recipe: { age: 30 } }, { hold }), /adult/);
      assert.throws(() => nursingHold({ meta: { ...adult, stage: kind }, recipe: { age: 30 } }, { hold }), /adult/);
    }
    for (const age of [0, 17.99, NaN, '18']) {
      assert.throws(() => nursingHold({ meta: adult, recipe: { age } }, { hold }), /adult/);
      assert.throws(() => nursingHold({ meta: adult, age, recipe: { age: 30 } }, { hold }), /adult/);
      assert.throws(() => nursingHold({ meta: { ...adult, age }, recipe: { age: 30 } }, { hold }), /adult/);
    }
  }
  assert.throws(() => nursingHold({ meta: adult }), /clothed/);
  assert.throws(() => nursingHold({ meta: adult }, { side: 'l' }), /left or right/);
  assert.throws(() => nursingHold({ meta: adult }, { hold: 'unsupported' }), /nursing hold/);
  assert.throws(() => nursingHold({ meta: adult }, { age: 18 }), /Unknown/);
});

const folder = process.env.HUMAN_BASES;
if (folder) for (const family of ['female', 'male']) test(family + ' supports the wrap with either side, in all four holds', async t => {
  const base = await loadHuman(join(folder, family + '_base.glb'));
  const f = assembleHuman(base, { age: 33, wardrobe: ['basic_top', 'trousers'], level: 'crowd', heightScale: family === 'female' ? .92 : 1.04 });
  t.after(() => f.dispose());
  const point = name => f.bones[name].getWorldPosition(new Vector3());
  for (const hold of holds) for (const side of ['left', 'right']) {
    const { anchor: a, pose } = nursingHold(f, { hold, side }), label = hold + ' ' + side;
    const axis = new Vector3(1, 0, 0).applyQuaternion(a.quaternion), half = .5 * a.length - a.radius;
    const gap = p => {
      const q = p.clone().sub(a.position);
      return q.addScaledVector(axis, -Math.min(half, Math.max(-half, q.dot(axis)))).length() - a.radius;
    };
    assert.ok(Math.abs(axis.length() - 1) < 1e-6 && half > a.radius);
    assert.ok(point('head').y > a.position.y && a.position.y >= a.radius + half * Math.abs(axis.y), label + ' support height ' + [point('head').y, a.position.y, a.radius]);
    const head = a.position.clone().addScaledVector(axis, half);
    assert.ok((head.x - point('spine_03').x) * (side === 'left' ? 1 : -1) > .05, label + ' support side');
    assert.ok(head.distanceTo(point('eye_' + side[0])) < a.position.distanceTo(point('eye_' + side[0])), label);
    // Test the anchor against the fitted, posed shirt, including the point
    // of closest approach. Check the arms separately below.
    const top = f.lod[0].find(mesh => mesh.material.name === 'Garment_top');
    const sleeve = armTest(f, top), p = new Vector3();
    let contact = Infinity;
    for (let i = 0; i < top.geometry.attributes.position.count; i++) {
      if (!sleeve(i)) contact = Math.min(contact, gap(top.getVertexPosition(i, p).applyMatrix4(top.matrixWorld)));
    }
    assert.ok(contact > -.008 && contact < .015, label + ' gap at shirt ' + contact);
    // A completely clear wrap could be floating. Check both the support and
    // the space inside it against the actual arm bones.
    for (const key of ['l', 'r']) {
      const elbow = point('lowerarm_' + key), wrist = point('hand_' + key);
      const points = [elbow, wrist, point('middle_01_' + key), point('middle_03_' + key)];
      for (let k = 1; k < 8; k++) points.push(elbow.clone().lerp(wrist, k / 8));
      const d = Math.min(...points.map(gap));
      assert.ok(d > -.01, label + ' through the wrap ' + key + ' ' + d);
      if (hold !== 'side_lying' || key !== side[0]) assert.ok(d < .058, label + ' out of reach ' + key + ' ' + d);
    }
    const before = point('hand_l');
    f.setPose(pose);
    assert.ok(before.distanceTo(point('hand_l')) < 1e-6, 'a hold replays as an ordinary pose');
  }
  for (const mesh of f.lod.flat()) if (mesh.material.name === 'Garment_top') mesh.visible = false;
  assert.throws(() => nursingHold(f), /clothed/);
});
