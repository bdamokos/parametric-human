// Plugins that ask for finer skin round one part of the body.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Matrix4, Vector3 } from 'three';
import { assembleHuman, definePlugin } from 'parametric-human';
import { loadChild, loadHuman } from 'parametric-human/node';
import { assembling } from '../src/assemble.mjs';
import { finish } from '../src/shared/pose-grid.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const folder = process.env.HUMAN_BASES, reach = .06, shortest = .004;
const bodyOf = human => human.lod[0].find(mesh => mesh.material.name === 'Human_skin');
const knee = ({ bindMatrix, skeleton: { bones, boneInverses } }) =>
  new Vector3().setFromMatrixPosition(new Matrix4().multiplyMatrices(boneInverses[bones.findIndex(bone => bone.name === 'calf_l')], bindMatrix).invert());
// Finer skin under a knee brace.
const brace = definePlugin({
  id: 'brace',
  refineEdges(base) {
    const centre = knee(base), a = new Vector3(), b = new Vector3();
    return ({ position }) => (i, j) => {
      a.fromBufferAttribute(position, i);
      b.fromBufferAttribute(position, j);
      return a.distanceTo(b) > shortest && a.add(b).multiplyScalar(.5).distanceTo(centre) < reach;
    };
  },
});

test('refineEdges gives a function or nothing, and says which plugin did not', () => {
  const base = syntheticHuman(), make = refineEdges => assembleHuman(base, { level: 'live' }, { plugins: [definePlugin({ id: 'badge', refineEdges })] });
  assert.throws(() => definePlugin({ id: 'badge', refineEdges: true }), /refineEdges must be a function/);
  for (const wrong of [() => true, () => [], () => () => true]) assert.throws(() => make(wrong), error => error instanceof TypeError && /badge/.test(error.message));
  for (const none of [() => {}, () => null]) make(none).dispose();
});

test('only adults take a plugin with refineEdges', async () => {
  const child = syntheticHuman(), registry = { variant() {}, get: () => ({ stage: 'child' }) };
  Object.assign(child.scene.userData.parametricHuman, { kind: 'child', stage: 'child' });
  const young = [child, ...folder ? [await loadChild(join(folder, 'child_07.glb'))] : []];
  for (const base of young) assert.throws(() => finish(assembling('child', base, {}, { registry, plugins: [brace] })), error => error instanceof RangeError && /brace.*adult/.test(error.message));
});

if (folder) test('a plugin gets finer skin in one place and leaves the rest', async () => {
  const base = await loadHuman(join(folder, 'female_base.glb'));
  const make = (plugins, recipe = {}) => assembleHuman(base, { level: 'live', ...recipe }, { plugins });
  // The points of the skin on the base, near the knee and elsewhere.
  const divided = human => {
    const mesh = bodyOf(human), centre = knee({ bindMatrix: mesh.bindMatrix, skeleton: human.skeleton }), { position, normal } = mesh.geometry.attributes, near = [], rest = [], p = new Vector3();
    // A triangle that is divided along with its neighbour reaches a little farther.
    for (let i = 0; i < position.count; i++) (p.fromBufferAttribute(position, i).distanceTo(centre) < reach + .02 ? near : rest).push([...p.toArray(), ...[0, 1, 2].map(k => normal.getComponent(i, k))].join());
    return { near, rest: rest.sort(), position: position.array.slice(), index: mesh.geometry.index.array.slice() };
  };
  const before = make([]), plain = divided(before), fine = make([brace]), finer = divided(fine);
  assert.ok(fine.atLeast('body', 'round'));
  assert.ok(finer.near.length > 1.5 * plain.near.length, finer.near.length + ' and ' + plain.near.length);
  assert.deepEqual(finer.rest, plain.rest);
  const mesh = bodyOf(fine), own = bodyOf({ lod: [base.scene.getObjectsByProperty('isSkinnedMesh', true)] }).geometry;
  assert.notEqual(mesh.geometry, own);
  fine.dispose();
  assert.equal(mesh.geometry, own);
  // Another person has the skin divided alike, and one without the plugin as before.
  for (const [plugins, recipe, same] of [[[brace], { morphs: { weight: 1 }, age: 70 }, finer], [[], {}, plain]]) {
    const human = make(plugins, recipe), { position, index } = divided(human);
    assert.deepEqual(index, same.index);
    if (!recipe.age) assert.deepEqual(position, same.position);
    human.dispose();
  }
  before.dispose();
});
