import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { createGarmentMotion } from 'parametric-human/solvers';
import { motionPanels } from '../src/shared/cloth.mjs';
import { cordMotion } from '../src/solvers/garment-cords.mjs';
import { firstCrossing } from './support/clearance.mjs';
import { syntheticHuman } from './support/synthetic.mjs';
import { release } from './support/release.mjs';
import { enableFootwearResponse } from 'parametric-human/wardrobe/footwear';

enableFootwearResponse();

const cords = figure => motionPanels(figure).filter(p => p.kind === 'cords');
const ring = (c, i) => c.start + c.sides * i;
const shift = (position, base, i) => new Vector3().fromBufferAttribute(position, i)
  .sub(new Vector3().fromArray(base, 3 * i));

test('drawcords bend from pinned eyelets, damp out and carry the whole ferrule', () => {
  const figure = assembleHuman(syntheticHuman(), { wardrobe: ['hoodie', 'joggers'] });
  release(figure);
  for (const level of [0, 1]) {
    figure.setLOD(level);
    const panels = cords(figure).filter(p => p.mesh.visible);
    assert.equal(panels.length, 2);
    for (const { mesh, data } of panels) {
      const { position } = mesh.geometry.attributes, base = position.array.slice();
      const apply = cordMotion(figure, mesh, data);
      const frame = { gravity: new Vector3(0, -9.81, 0), acceleration: new Vector3(), turn: 0, stride: 0 };
      function step(dt, settle = false) {
        position.array.set(base);
        apply({ ...frame, dt, settle });
      }
      const displacement = (c, i) => shift(position, base, ring(c, i));
      step(0, true);
      frame.acceleration.x = 4;
      step(.06);
      const first = position.array.slice();
      for (const c of data) {
        assert.equal(displacement(c, 0).length(), 0);
        const x = displacement(c, c.rings - 1).x;
        assert.ok(x < -.0005 && x > -.01, 'the end should lag a sideways start');
        assert.ok(Math.abs(displacement(c, 2).x) < .25 * -x, 'the braid slid at its eyelet');
        const lip = displacement(c, c.rings - 2);
        assert.ok(lip.distanceTo(displacement(c, c.rings - 3)) < 1e-6, 'the ferrule separated');
      }
      frame.acceleration.x = 0;
      step(0, true);
      frame.acceleration.x = 4;
      for (const dt of [.01, .03, .02]) step(dt);
      assert.deepEqual(position.array, first, 'motion depends on frame subdivision');
      frame.acceleration.x = 0;
      for (let i = 0; i < 60; i++) step(.05);
      for (const c of data) assert.ok(displacement(c, c.rings - 1).length() < 1e-6);
      position.array.set(base);
    }
  }
});

for (const id of ['runner', 'derby']) {
  test(id + ' bow reacts to its own ankle without pulling either knot or the fixed crossings', () => {
    const figure = assembleHuman(syntheticHuman(), { wardrobe: [id] });
    release(figure);
    const [{ mesh, data }] = cords(figure);
    const { position } = mesh.geometry.attributes, base = position.array.slice();
    const motion = createGarmentMotion(figure);
    motion.settle();
    const standing = position.array.slice();
    motion.step(1 / 60);
    figure.setPose({ joints: { ankle_l: { flex: 18 } } });
    // A pose puts the laces back. It also lets the foam of a raised sole swell.
    const posed = position.array.slice();
    for (const c of data) for (let i = c.start; i < ring(c, c.rings); i++) assert.equal(shift(position, base, i).length(), 0);
    motion.step(1 / 60);
    const free = new Set();
    for (const foot of [1, -1]) for (const loop of [true, false]) {
      const ends = data.filter(c => c.foot === foot && c.loop === loop);
      assert.equal(ends.length, 2);
      for (const c of ends) {
        const end = loop ? (c.rings - 1) / 2 : c.rings - 1;
        const travel = shift(position, standing, ring(c, end)).length();
        assert.ok(foot === 1 ? travel > .0001 : travel < 1e-6, 'wrong ankle response');
        for (let j = 1; j < c.rings - (loop ? 1 : 0); j++) {
          for (let k = 0; k < c.sides; k++) free.add(ring(c, j) + k);
        }
      }
    }
    for (let i = 0; i < position.count; i++) {
      if (!free.has(i)) assert.equal(shift(position, posed, i).length(), 0, 'fixed lace or shoe moved');
    }
    motion.reset();
    assert.deepEqual(position.array, posed);
  });
}

test('free hiking laces stay clear of tongue, crossings and speed hooks during braking', () => {
  const figure = assembleHuman(syntheticHuman(), { wardrobe: ['hiking_boot'] });
  release(figure);
  const [{ mesh, data }] = cords(figure);
  const { position } = mesh.geometry.attributes, fixed = new Set(), loose = new Set();
  for (let i = 0; i < position.count; i++) fixed.add(i);
  for (const c of data) {
    const knot = new Vector3().fromBufferAttribute(position, c.start);
    for (let i = c.start; i < ring(c, c.rings); i++) {
      fixed.delete(i);
      // The bights deliberately enter the wrap. Check the exposed lace.
      if (new Vector3().fromBufferAttribute(position, i).distanceTo(knot) > .012) loose.add(i);
    }
  }
  const apply = cordMotion(figure, mesh, data);
  apply({ settle: true, dt: 0, gravity: new Vector3(0, -9.81, 0),
    acceleration: new Vector3(-15, 5, 20), stride: 0, turn: 0 });
  const hit = firstCrossing([mesh], [mesh], {
    includeA: (_, ids) => ids.every(i => fixed.has(i)),
    includeB: (_, ids) => ids.every(i => loose.has(i)),
  });
  if (hit) assert.fail('Lace crossing at ' + hit.point.toArray());
});
