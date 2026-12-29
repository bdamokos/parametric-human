import assert from 'node:assert/strict';
import test from 'node:test';
import { Group, Raycaster, Vector3 } from 'three';
import { createEveryday } from 'parametric-human/props/everyday';

const items = ['flask', 'coffee', 'notebook', 'laptop'];

// A profile or origin change can leave fingers enclosing air. Shoot back
// along the handle normal, through the visible surface at each level.
for (const name of items) test('contact on the surface of ' + name, () => {
  for (const level of ['crowd', 'live', 'preview']) {
    const prop = createEveryday(name, { level }), { root, object } = prop;
    const scene = new Group();
    scene.add(root);
    scene.updateMatrixWorld(true);
    for (const handle of object.handles) {
      const part = object.parts.find(p => p.id === handle.part);
      const n = part.half ? new Vector3(0, -1, 0) : new Vector3(0, 0, -1);
      const p = handle.point ? new Vector3(...handle.point) : new Vector3(...part.center).addScaledVector(n, part.radius);
      // The covers overhang the pages. Test the underside at the grip.
      if (part.half) p.set(p.x + .02, 0, p.z + .02);
      if (handle.offset) p.y += handle.offset;
      const ray = new Raycaster(p.clone().addScaledVector(n, .004), n.negate());
      const hit = ray.intersectObject(root)[0];
      assert.ok(hit && hit.point.distanceTo(p) < .001, name + ' at ' + level);
    }
    const geometries = new Set();
    root.traverse(o => {
      if (!o.isMesh) return;
      const g = o.geometry;
      for (const a of [g.attributes.position, g.attributes.normal]) assert.ok(a.array.every(Number.isFinite));
      geometries.add(g);
      g.addEventListener('dispose', () => geometries.delete(g));
    });
    prop.dispose();
    assert.equal(geometries.size, 0);
    assert.equal(scene.children.length, 0);
  }
});

test('rejects unknown items and inapplicable options', () => {
  assert.throws(() => createEveryday('constructor'), RangeError);
  assert.throws(() => createEveryday('coffee', { open: true }), RangeError);
  assert.throws(() => createEveryday('flask', { level: 'tiny' }), RangeError);
  assert.throws(() => createEveryday('notebook', { hand: 'either' }), RangeError);
});
