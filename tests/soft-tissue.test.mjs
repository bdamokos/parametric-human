import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from '../src/assemble.mjs';
import { sampleBreathing } from '../src/solvers/breathing.mjs';
import {
  SOFT_TISSUE_REGIONS, sampleSoftTissue as sample, compressSoftTissue as compress,
  pressureForIndentation as pressure, solveSoftTissue as solve, createTissueMotion,
} from '../src/solvers/soft-tissue.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-8, x + ' vs ' + y);

test('a bony landmark limits indentation, including across the angular seam', () => {
  const centre = sample('back', { angle: Math.PI });
  const a = sample('back', { angle: Math.PI - .08 });
  const b = sample('back', { angle: -Math.PI + .08 });
  const side = sample('back', { angle: 2 });
  near(a.thickness, b.thickness);
  assert.ok(centre.thickness < a.thickness && a.thickness < side.thickness);
  assert.ok(compress(centre, 12).strain < compress(side, 12).strain);
  assert.ok(sample('calf').thickness < sample('calf', { angle: Math.PI }).thickness);
  assert.ok(sample('knee', { t: .44 }).limit < sample('knee', { t: .99 }).limit);
  assert.ok(sample('waist', { bodyFat: 1 }).thickness > sample('waist', { bodyFat: 0 }).thickness);
  assert.ok(compress(sample('thigh', { muscleTone: 1 }), 5).strain < compress(sample('thigh', { muscleTone: 0 }), 5).strain);
});

test('both layers conserve thickness under load and the pressure inverse saturates', () => {
  for (const region of SOFT_TISSUE_REGIONS) {
    const s = sample(region, { angle: 1.2, t: .38 });
    let last = -1;
    for (const p of [0, .001, 3, 10, 30, 65]) {
      const c = compress(s, p);
      assert.ok(c.indentation > last && c.indentation < s.limit && c.thickness > 0);
      assert.ok(c.fat <= s.fat && c.muscle <= s.muscle);
      near(c.fat + c.muscle, c.thickness);
      near(c.thickness + c.indentation, s.thickness);
      near(pressure(s, c.indentation), p);
      last = c.indentation;
    }
    near(compress(s, 1e6).indentation, s.limit);
    assert.equal(pressure(s, s.limit), Infinity);
  }
  for (const key of ['other', 'constructor', '__proto__']) assert.throws(() => sample(key));
  assert.throws(() => sample('chest', { t: -1 }));
  assert.throws(() => sample('waist', { angle: NaN }));
  assert.throws(() => compress(sample('hand'), Infinity));
  assert.throws(() => pressure(sample('wrist'), -2));
});

test('settling follows gravity despite arbitrary bone roll, acceleration and yaw', t => {
  const a = assembleHuman(syntheticHuman());
  t.after(() => a.dispose());
  const s = a.skeleton, down = solve(s).offset;
  assert.ok(down.y < -.001 && down.y > -.01);
  near(down.x, 0);
  near(down.z, 0);
  near(solve(s, { acceleration: [0, -9.81, 0] }).offset.length(), 0);
  near(solve(s, { acceleration: [0, 100, 0] }).offset.y, 2 * down.y);
  const sideways = solve(s, { acceleration: new Vector3(3, 0, 0) });
  assert.ok(sideways.offset.x < 0);
  near(sideways.offset.y, down.y);
  a.setPose({ root: { yaw: 2.4, pitch: 90 } });
  near(solve(s).offset.z, -down.y);
  a.setPose({ root: { yaw: -1.3, pitch: -90 } });
  near(solve(s).offset.z, down.y);
  assert.throws(() => solve(s, {}, -1));
  assert.throws(() => solve(s, { acceleration: [0, NaN, 0] }));
  sideways.velocity.y = NaN;
  assert.throws(() => solve(s, { previous: sideways }, .01));
});

test('a held load gives the same spring response across irregular steps, with no shared history', t => {
  const a = assembleHuman(syntheticHuman());
  t.after(() => a.dispose());
  const s = a.skeleton, initial = solve(s);
  const state = { acceleration: [7, 0, 0] };
  const once = solve(s, { previous: initial, ...state }, .18);
  let many = initial;
  for (const dt of [.01, .04, .03, .1]) many = solve(s, { previous: many, ...state }, dt);
  assert.deepEqual(initial, solve(s));
  near(once.offset.distanceTo(many.offset), 0);
  near(once.velocity.distanceTo(many.velocity), 0);
  const target = solve(s, state);
  assert.ok(once.offset.x < 0 && once.offset.x > target.offset.x);
  const settled = solve(s, { previous: many, ...state }, 1.5);
  near(settled.offset.distanceTo(target.offset), 0);
  near(settled.velocity.length(), 0);
});

test('surface motion is reversible, isolated across clones and matching on both detail levels', t => {
  const template = syntheticHuman();
  const level = { name: 'live', body: 'full' }, a = assembleHuman(template, { level, morphs: { height_delta: .6 } }), b = assembleHuman(template, { level });
  t.after(() => { a.dispose(); b.dispose(); });
  const meshes = a.lod.map(level => level.find(m => m.name.endsWith('_body')));
  const source = meshes.map(m => m.geometry);
  const before = source.map(g => g.attributes.position.array.slice());
  const eyes = a.lod[0].find(m => m.name.endsWith('_eyes')), eyeGeometry = eyes.geometry;
  // Reject a bad selection without half-installing the first mesh.
  assert.throws(() => createTissueMotion([meshes[0], a.root]));
  assert.equal(meshes[0].geometry, source[0]);
  const motion = createTissueMotion([...meshes, meshes[0], eyes]);
  const inhale = sampleBreathing(0, { breathPhase: .42, exertion: .7 });
  const soft = solve(a.skeleton);
  motion.apply(inhale, soft);
  a.setPose({ morphs: { blink: .7 } });
  const posed = meshes.map(m => m.geometry.attributes.position.array.slice());
  assert.throws(() => motion.apply({ ...inhale, chest: NaN }, soft));
  assert.deepEqual(meshes[0].geometry.attributes.position.array, posed[0]);
  assert.equal(eyes.geometry, eyeGeometry);
  for (const [k, mesh] of meshes.entries()) {
    const original = source[k], g = mesh.geometry;
    assert.notEqual(g.attributes.position, original.attributes.position);
    assert.equal(g.morphAttributes, original.morphAttributes);
    assert.equal(mesh.morphTargetInfluences[mesh.morphTargetDictionary.blink], .7);
    assert.equal(mesh.morphTargetInfluences[mesh.morphTargetDictionary.height_delta], .6);
    // Each figure has arm weights of its own. The points and shapes are shared, and stay at rest.
    const other = b.lod[k].find(m => m.name === mesh.name).geometry;
    assert.equal(other.attributes.position, original.attributes.position);
    assert.equal(other.morphAttributes, original.morphAttributes);
    assert.deepEqual(original.attributes.position.array, before[k]);
    let expansion = 0, sag = 0;
    for (let i = 0; i < posed[k].length; i += 3) {
      const delta = new Vector3().fromArray(posed[k], i).sub(new Vector3().fromArray(before[k], i));
      if (before[k][i + 1] < .85 || before[k][i + 1] > 1.55) near(delta.length(), 0);
      expansion = Math.max(expansion, delta.z);
      sag = Math.max(sag, -delta.y);
    }
    assert.ok(expansion > .001 && sag > .001);
  }
  motion.apply();
  meshes.forEach((m, k) => assert.deepEqual(m.geometry.attributes.position.array, before[k]));
  motion.apply(inhale, soft);
  meshes.forEach((m, k) => assert.deepEqual(m.geometry.attributes.position.array, posed[k]));
  motion.dispose();
  motion.dispose();
  meshes.forEach((m, k) => assert.equal(m.geometry, source[k]));
});
