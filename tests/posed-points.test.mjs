import assert from 'node:assert/strict';
import test from 'node:test';
import { Bone, BufferAttribute, BufferGeometry, InterleavedBuffer, InterleavedBufferAttribute, MeshBasicMaterial, Skeleton, SkinnedMesh, Vector3 } from 'three';
import { unposed } from '../src/shared/own-geometry.mjs';
import { skinner } from '../src/shared/posed-points.mjs';

// The loop over plain numbers must give what three.js reads from the attributes.
const POINTS = [.1, .2, .3, -.4, .5, .6, .7, -.8, .9], MOVES = [[.01, .02, 0, 0, .25, 0, .5, 0, -.125], [0, -.5, .0625, .3, 0, 0, 0, 0, .75]];
const stores = {
  floats: list => new BufferAttribute(Float32Array.from(list), 3),
  'whole numbers': list => new BufferAttribute(Int16Array.from(list, v => Math.round(v * 32767)), 3, true),
  interleaved: list => new InterleavedBufferAttribute(new InterleavedBuffer(Float32Array.from({ length: 12 }, (_, k) => k % 4 < 3 ? list[3 * (k >> 2) + k % 4] : 9), 4), 3, 0),
};
function figure(store, relative) {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', store(POINTS));
  geometry.setAttribute('skinIndex', new BufferAttribute(new Uint8Array(12), 4));
  geometry.setAttribute('skinWeight', new BufferAttribute(Float32Array.from({ length: 12 }, (_, k) => Number(k % 4 === 0)), 4));
  geometry.morphAttributes.position = MOVES.map(store);
  geometry.morphTargetsRelative = relative;
  const mesh = new SkinnedMesh(geometry, new MeshBasicMaterial()), bone = new Bone();
  mesh.add(bone);
  mesh.bind(new Skeleton([bone]));
  bone.position.set(0, 1, 0);
  mesh.updateMatrixWorld(true);
  return mesh;
}

for (const [name, store] of Object.entries(stores)) for (const relative of [true, false]) test(`points in shapes of ${name}, ${relative ? 'relative' : 'absolute'}, are where three.js has them`, () => {
  const mesh = figure(store, relative), points = skinner(mesh, [2, 0, 1]), groups = skinner(mesh, [2, 0, 1]).group(1, .01);
  for (const shares of [[0, 0], [.5, 0], [.5, -.25], [0, 1], [0, 0]]) {
    mesh.morphTargetInfluences = shares;
    const want = [2, 0, 1].flatMap(i => unposed(mesh, i, new Vector3()).add(new Vector3(0, 1, 0)).toArray());
    let box;
    assert.deepEqual([...points.pose()], [...Float32Array.from(want)], 'shares ' + shares);
    // The boxes round the groups must follow as well.
    groups.visit((...ball) => { box = ball; return false; }, (i, x, y, z) => assert.ok(Math.hypot(x - box[0], y - box[1], z - box[2]) <= box[3], 'a point outside its box'));
  }
});
