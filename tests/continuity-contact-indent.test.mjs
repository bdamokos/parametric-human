import assert from 'node:assert/strict';
import test from 'node:test';
import { Mesh, MeshStandardMaterial, PlaneGeometry } from 'three';
import { assembleHuman } from 'parametric-human';
import { createContactIndent } from 'parametric-human/solvers/contact-indent';
import { syntheticHuman } from './support/synthetic.mjs';

test('contact can be sampled out of order and returns smoothly to the unloaded surface', t => {
  const mesh = new Mesh(new PlaneGeometry(.12, .12, 24, 24), new MeshStandardMaterial());
  const human = assembleHuman(syntheticHuman(), { level: 'crowd' });
  t.after(() => human.dispose());
  const controller = createContactIndent(human);
  const source = mesh.geometry, center = 12 * 25 + 12;
  const contacts = { mesh, point: [0, 0, 0], normal: [0, 0, 1], radii: [.025, .023], kind: 'skin' };
  const at = force => {
    controller.apply([{ ...contacts, force, stiffness: 1000, maxDepth: .008 }]);
    return mesh.geometry.attributes.position.getZ(center);
  };
  const depths = Array.from({ length: 41 }, (_, i) => at(i / 2));
  for (let i = 1; i < depths.length; i++) {
    assert.ok(depths[i] < depths[i - 1], 'increasing load should increase compression');
    assert.ok(depths[i - 1] - depths[i] < .000501, 'a gradual load should not step');
  }
  // The derivatives of the linear and saturating parts meet at four newtons.
  const [l, m, r] = [3.99, 4, 4.01].map(at);
  assert.ok(Math.abs((m - l) - (r - m)) < 2e-8);
  assert.equal(at(8.5), depths[17]);
  assert.equal(at(1.5), depths[3]);
  assert.equal(at(0), 0);
  assert.equal(mesh.geometry, source);
  controller.dispose();
});
