// A figure stands and moves alike with every release of three.js that the package accepts.
// In 188 `Mesh.prototype.getVertexPosition` began to pose skinned meshes: no error, but arms, hair and hands lay elsewhere.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { REVISION, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { createHairPhysics } from 'parametric-human/solvers';
import { unposed } from '../src/shared/own-geometry.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

// Places in metres of joints and of some corners of every mesh.
function places() {
  const base = syntheticHuman(), out = {}, p = new Vector3();
  const note = (name, human) => {
    human.root.updateMatrixWorld(true);
    out[name + ', joints'] = human.skeleton.bones.flatMap(bone => bone.getWorldPosition(p).toArray());
    human.lod[0].forEach((mesh, k) => {
      const { count } = mesh.geometry.attributes.position;
      out[`${name}, ${mesh.name || mesh.material.name} ${k}`] = Array.from({ length: 60 }, (_, i) => mesh.getVertexPosition(Math.floor(i * count / 60), p).applyMatrix4(mesh.matrixWorld).toArray()).flat();
    });
  };
  const dressed = assembleHuman(base, { wardrobe: ['hoodie', 'jeans', 'derby'], hair: 'long_waves' });
  note('at rest', dressed);
  const physics = createHairPhysics(dressed);
  dressed.setPose({ joints: { head: { yaw: 50, pitch: 10 }, spine: { lean: 15 }, shoulder_r: { raise: 60 }, elbow_r: { flex: 70 } } });
  for (let i = 0; i < 30; i++) physics.step(1 / 60);
  note('bent', dressed);
  physics.dispose();
  dressed.dispose();
  return out;
}

if (process.argv.includes('places')) process.stdout.write(JSON.stringify(places()));
else {
  test('arms, clothes and hair take the same place with the oldest and the newest release', { skip: REVISION !== '187' && 'this run has release ' + REVISION }, async () => {
    const { NODE_TEST_CONTEXT, NODE_OPTIONS, ...env } = process.env;
    const { stdout } = await promisify(execFile)(process.execPath, ['--import', new URL('./support/three-next.mjs', import.meta.url).href, fileURLToPath(import.meta.url), 'places'], { env, maxBuffer: 1e8 });
    const other = JSON.parse(stdout), moved = [];
    for (const [name, at] of Object.entries(places())) {
      const most = Math.max(...at.map((x, i) => Math.abs(x - other[name][i])));
      if (!(most < 1e-5)) moved.push(`${name}: ${(1000 * most).toFixed(2)} mm`);
    }
    assert.deepEqual(moved, []);
  });

  test('an unposed corner has the shapes of the figure and not its pose', () => {
    const human = assembleHuman(syntheticHuman(), { wardrobe: ['hoodie'] }), p = new Vector3(), q = new Vector3();
    const body = human.lod[0][0], some = Array.from({ length: 40 }, (_, i) => Math.floor(i * body.geometry.attributes.position.count / 40));
    human.setPose({ joints: { hip_l: { raise: 80 }, shoulder_r: { raise: 90 } }, root: { yaw: 70 } });
    assert.ok(some.some(i => body.getVertexPosition(i, p).distanceTo(unposed(body, i, q)) > .1));
    body.morphTargetInfluences.fill(0);
    assert.deepEqual(some.map(i => unposed(body, i, p).toArray()), some.map(i => p.fromBufferAttribute(body.geometry.attributes.position, i).toArray()));
    human.dispose();
  });

  test('nobody asks `Mesh` for the unposed corner of a skinned mesh', async () => {
    const source = new URL('../src/', import.meta.url), found = [];
    for (const file of await readdir(source, { recursive: true })) if (file.endsWith('.mjs')) {
      const text = (await readFile(new URL(file, source), 'utf8')).replace(/\/\*[^]*?\*\/|^\s*\/\/.*/gm, '');
      if (/\bMesh\s*\.\s*prototype\s*\.\s*getVertexPosition/.test(text)) found.push(file);
    }
    assert.deepEqual(found, [], 'use `unposed` of shared/own-geometry.mjs');
  });
}
