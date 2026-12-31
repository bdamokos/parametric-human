// Three.js rewrites its shaders from release to release. Here every change that the library
// makes to them has to find its line, or say which part of a figure has lost it.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { MeshStandardMaterial, REVISION, ShaderLib } from 'three';
import { assembleHuman, measureDevice } from 'parametric-human';
import { createPhotoStudio } from 'parametric-human/studio';
import { edit, reshade } from '../src/shared/shader-edit.mjs';
import { edited, editedMaterials } from './support/edited-materials.mjs';
import { compiled } from './support/shader-budget.mjs';
import { unknown } from './support/shader-names.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const source = fileURLToPath(new URL('../src/', import.meta.url)), files = (await readdir(source, { recursive: true })).filter(file => file.endsWith('.mjs'));
const packed = process.env.HUMAN_AGAIN === 'lean', stages = ['vertexShader', 'fragmentShader'];
const all = { STANDARD: 1, PHYSICAL: 1, USE_MAP: 1, USE_NORMALMAP: 1, USE_NORMALMAP_TANGENTSPACE: 1, USE_ROUGHNESSMAP: 1, USE_COLOR: 1, USE_CLEARCOAT: 1, USE_SHEEN: 1, USE_ENVMAP: 1, ENVMAP_TYPE_PMREM: 1,
  USE_SHADOWMAP: 1, SHADOWMAP_TYPE_PCF: 1, USE_SKINNING: 1, USE_MORPHTARGETS: 1, NUM_DIR_LIGHTS: 1, NUM_DIR_LIGHT_SHADOWS: 1, NUM_HEMI_LIGHTS: 1 };

test('every change of a shader finds its line, and a part whose line is gone is named or does the rest as before', async t => {
  const strange = [], warned = [], silent = [], seen = new Set();
  t.mock.method(console, 'warn', message => warned.push(message));
  await editedMaterials((label, material) => {
    const whole = edited(material), key = whole.vertexShader + whole.fragmentShader;
    if (seen.has(key)) return;
    seen.add(key);
    assert.deepEqual(warned.splice(0), [], label);
    if (material.isMeshStandardMaterial) for (const stage of stages) for (const name of unknown(compiled(whole[stage], all), whole[stage])) strange.push(`${label}: ${name}`);
    if (packed) return;
    const given = edited(Object.assign(Object.create(material), { onBeforeCompile() {} }));
    for (const stage of stages) for (const line of new Set(given[stage].match(/#include <\w+>|void main\(\) \{/g))) {
      let now;
      try { now = edited(material, shader => Object.assign(shader, { [stage]: shader[stage].replace(line, '') })); }
      catch ({ message }) {
        assert.match(message, new RegExp(`^The shader for [^]+ does not fit, it has no [^]+r${REVISION}`), label);
        continue;
      }
      if (!warned.splice(0).length && !stages.every(name => now[name] === (name === stage ? whole[name].replace(line, '') : whole[name]))) silent.push(`${label}: ${line}`);
    }
  }, packed ? '' : process.env.HUMAN_BASES);
  assert.deepEqual(strange, [], `names that three.js r${REVISION} does not have, or calls with another number of values`);
  assert.deepEqual(silent, [], 'changes that say nothing when their line is gone');
});

test('no file changes a shader behind the back of `edit`', async () => {
  const found = [];
  for (const file of files) for (const line of (await readFile(join(source, file), 'utf8')).split('\n')) if (/(?:(?:vertex|fragment)Shader|ShaderChunk\.\w+)\s*\.replace(?:All)?\(/.test(line)) found.push(file + ': ' + line.trim());
  assert.deepEqual(found, []);
});

test('a missing line names the part, the line and the release', () => {
  assert.equal('' + edit('hair', 'a b a').replace('a', 'c').replace(/a/g, 'd'), 'c b d');
  for (const line of ['#include <gone>', /gone/]) assert.throws(() => edit('hair', ShaderLib.physical.vertexShader).replace(line, ''), new RegExp(`hair does not fit, it has no [^]*gone[^]*r${REVISION}[^]*r187 or r188`));
});

// A program is shared by materials with the same key, and layers go in any order.
test('a layer on a shader has a key of its own and goes away beneath another', () => {
  const read = material => {
    const shader = { vertexShader: '', fragmentShader: '' };
    material.onBeforeCompile(shader);
    return [shader.fragmentShader, material.customProgramCacheKey()];
  };
  const plain = new MeshStandardMaterial(), other = Object.assign(new MeshStandardMaterial(), { onBeforeCompile(shader) { shader.fragmentShader += 'x'; } });
  const bare = [plain, other].map(read), add = letter => shader => { shader.fragmentShader += letter; };
  const [first, same] = [plain, other].map(material => reshade(material, ' a', add('a')));
  assert.deepEqual([plain, other].map(material => read(material)[0]), ['a', 'xa']);
  assert.notEqual(read(plain)[1], read(other)[1]);
  const second = reshade(plain, () => ' b', add('b')), { version } = plain;
  assert.deepEqual(read(plain), ['ab', bare[0][1] + ' a b']);
  first();
  assert.deepEqual(read(plain), ['b', bare[0][1] + ' b']);
  assert.ok(plain.version > version);
  second();
  same();
  assert.deepEqual([plain, other].map(read), bare);
});

test('WebGPURenderer is named once, and refused by what cannot work with it', async t => {
  const said = [], renderer = { isRenderer: true, isWebGPURenderer: true }, human = assembleHuman(syntheticHuman());
  t.mock.method(console, 'warn', message => said.push(message));
  for (const mesh of human.lod.flat()) for (const other of [renderer, renderer]) mesh.onBeforeRender(other, null, null, mesh.geometry, mesh.material, null);
  assert.equal(said.length, 1);
  assert.match(said[0], /WebGLRenderer.*WebGPURenderer/);
  await assert.rejects(measureDevice(renderer), /measureDevice needs the WebGLRenderer/);
  assert.throws(() => createPhotoStudio({ renderer }), /createPhotoStudio needs the WebGLRenderer/);
  human.dispose();
});

const again = async (hook, ...words) => {
  const { NODE_TEST_CONTEXT, NODE_OPTIONS, ...env } = process.env;
  await promisify(execFile)(process.execPath, ['--import', new URL(`./support/${hook}.mjs`, import.meta.url).href, ...words, fileURLToPath(import.meta.url)], { env: { ...env, HUMAN_AGAIN: hook }, maxBuffer: 1e8 })
    .catch(({ stdout, stderr }) => assert.fail(stdout.slice(-6000) + stderr.slice(-2000)));
};
const skip = (process.env.HUMAN_AGAIN || REVISION !== '187') && 'this run has other files, or release ' + REVISION;

test('all of this holds with the newest release of three.js too', { skip }, () => again('three-next'));

// `scripts/pack.mjs` takes the comments out of the shaders. An edit that looks for one would then find nothing.
test('the shaders of the packed library still find their lines', { skip }, () => again('lean', '--test-name-pattern=^every change'));
