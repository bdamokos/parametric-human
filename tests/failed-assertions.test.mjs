import '../scripts/test/brief.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { BufferAttribute, BufferGeometry, Mesh, MeshBasicMaterial } from 'three';

const said = run => { try { run(); } catch (error) { return error; } };

// Catches a failure that takes a whole mesh along: printing it takes gigabytes, and the
// test file ends without a word about what was wrong.
test('a failed assertion names a mesh and a long list instead of printing them', () => {
  const geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array(30000), 3));
  const mesh = new Mesh(geometry, new MeshBasicMaterial({ name: 'Human_skin' })), same = said(() => assert.equal(mesh, null, 'Skin at the knee'));
  assert.equal(same.message, 'Skin at the knee (Mesh "Human_skin" is not the same as null)');
  assert.equal(same.actual, 'Mesh "Human_skin"');
  const { array } = geometry.attributes.position, moved = array.slice();
  moved[7] = 2;
  assert.match(said(() => assert.deepEqual(array, moved)).message, /1 differ, the first at 7, 0 and 2$/);
  // What is small still prints in full, and what is equal passes.
  assert.deepEqual(said(() => assert.deepEqual({ a: 1 }, { a: 2 })).actual, { a: 1 });
  assert.equal(said(() => { assert.equal(mesh, mesh); assert.deepEqual(array, array.slice()); }), undefined);
});
