// What of a figure reaches the graphics card, and how much of it.
import assert from 'node:assert/strict';
import test from 'node:test';
import { BufferAttribute, BufferGeometry, Float32BufferAttribute, Mesh, MeshBasicMaterial, MeshStandardMaterial, PerspectiveCamera, ShaderLib } from 'three';
import { WebGLMorphtargets } from 'three/src/renderers/webgl/WebGLMorphtargets.js';
import { assembleHuman } from 'parametric-human';
import { addIdentity } from '../src/geometry.mjs';
import { shareMorphs } from '../src/shared/morphs.mjs';
import { upload } from '../src/shared/upload.mjs';
import { generator } from '../src/strands.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

// Several solvers write to one attribute before it is drawn. What one of them
// changed must not get lost because another one asked for less.
test('everything written since the last frame reaches the graphics card, whoever wrote it', () => {
  const orders = [[[[0, 6]], [[30, 9]]], [[[3, 9]], [[6, 12]], [[0, 3]]], [null, [[12, 3]]], [[[12, 3]], null], [[[0, 3], [27, 3]], [[3, 24]]]];
  for (const writes of orders) {
    const attribute = new BufferAttribute(new Float32Array(60), 3), card = attribute.array.slice(), { array, updateRanges } = attribute;
    for (let frame = 1; frame < 4; frame++) {
      writes.forEach((ranges, i) => {
        for (const [start, count] of ranges ?? [[0, 60]]) array.fill(10 * frame + i, start, start + count);
        upload(attribute, ranges ?? undefined);
      });
      // As Three.js does it: the listed ranges, or everything if there are none.
      if (!updateRanges.length) card.set(array);
      for (const { start, count } of updateRanges) card.set(array.subarray(start, start + count), start);
      attribute.clearUpdateRanges();
      attribute.onUploadCallback();
      assert.deepEqual([...card], [...array], JSON.stringify(writes) + ' in frame ' + frame);
    }
  }
});

const skinOf = human => human.lod[0].find(mesh => mesh.material.name === 'Human_skin');
function compiled(material) {
  const shader = { uniforms: {}, vertexShader: ShaderLib.physical.vertexShader, fragmentShader: ShaderLib.physical.fragmentShader };
  material.onBeforeCompile(shader);
  return shader;
}

// Shapes and expressions lie packed in tables. A slip in a bit or an index would
// move other vertices than those the clothes and the hair were fitted to.
test('the tables on the card move and tilt every vertex as the targets in the page do', () => {
  const count = 300, base = 40, alone = 2, random = generator(5);
  // Each target of the base moves some of the vertices, one of a figure all.
  const target = (_, t) => new Float32BufferAttribute(Float32Array.from({ length: 3 * count }, (_, k) => (t >= base || (7 * t + Math.floor(k / 3)) % 11 < 3 ? 2 * random() - 1 : 0)), 3);
  const [moves, tilts] = [0, 1].map(() => Array.from({ length: base + alone }, target)), geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(new Float32Array(3 * count), 3));
  geometry.morphAttributes = { position: moves.slice(0, base), normal: tilts.slice(0, base) };
  geometry.morphTargetsRelative = true;
  const mesh = new Mesh(geometry, new MeshStandardMaterial());
  for (let t = base; t < base + alone; t++) addIdentity(mesh, 'own ' + t, moves[t], tilts[t], () => {});
  shareMorphs(mesh, () => {});
  const { morphTable: { value: { image: { data: shared } } }, morphOwn: { value: { image: { data: single } } } } = compiled(mesh.material).uniforms;
  // The same steps as in the shader.
  const three = (data, at) => [data[at] << 11, (data[at] >>> 21 | data[at + 1] << 11) << 11, data[at + 1] << 1].map(v => (v >> 11) * 2 ** -19);
  for (let i = 0; i < count; i++) for (let t = 0, at = shared[4 * i]; t < base + alone; t++) {
    const moved = t < base && shared[4 * i + 1 + (t >> 5)] >>> t & 1, [data, entry] = t < base ? [shared, moved ? at++ : -1] : [single, i * alone + t - base];
    for (const [k, list] of [moves, tilts].entries()) {
      const got = entry < 0 ? [0, 0, 0] : three(data, 4 * entry + 2 * k);
      got.forEach((v, c) => assert.ok(Math.abs(v - list[t].getComponent(i, c)) < 2e-6, `target ${t} moves vertex ${i} by ${v}`));
    }
  }
});

// Three.js keeps a texture of 80 MB for each body unless it finds a small one when
// it looks. Should it look another way one day, no picture would tell. And whoever
// draws the body in another way needs the whole of it, or gets a body without shape.
test('three.js makes no texture of its own for a body, except for those who read it', () => {
  const base = syntheticHuman(), [one, two] = [0, 1].map(() => assembleHuman(base, { level: 'preview' })), camera = new PerspectiveCamera(), read = new WeakMap(), sent = [], seen = new Set();
  const morphs = WebGLMorphtargets({}, { maxTextureSize: 4096 }), uniforms = { setValue: (gl, name, value) => { if (name === 'morphTargetsTexture') sent.push(value.image.data.length); } };
  const renderer = {
    isWebGLRenderer: true, properties: { get: material => read.get(material) ?? {} },
    renderBufferDirect(camera, scene, geometry, material, object) {
      if (!read.has(material)) read.set(material, compiled(material));
      morphs.update(object, geometry, { getUniforms: () => uniforms });
      seen.add(read.get(material).uniforms.morphTable?.value);
    },
  };
  // Numbers in the texture that three.js has for a mesh once it is drawn.
  const draw = (mesh, material = mesh.material) => {
    mesh.onBeforeRender(renderer, {}, camera, mesh.geometry, material, null);
    renderer.renderBufferDirect(camera, {}, mesh.geometry, material, mesh, null);
    mesh.onAfterRender(renderer, {}, camera, mesh.geometry, material, null);
    return sent.at(-1);
  };
  const [body, other] = [one, two].map(skinOf), { position } = body.geometry.morphAttributes, all = 4 * position.length * position[0].count;
  // The shadow comes first, when the renderer does not know the skin yet.
  body.onBeforeShadow(renderer, body, camera, camera, body.geometry, body.customDepthMaterial, null);
  renderer.renderBufferDirect(camera, null, body.geometry, body.customDepthMaterial, body, null);
  body.onAfterShadow();
  draw(body);
  assert.ok(Math.max(...sent) < all / 100, 'the first draws made ' + Math.max(...sent) + ' numbers');
  assert.equal(seen.size, 1, 'the first draws read another table');
  assert.equal(body.geometry.morphAttributes.position, position);
  assert.ok(draw(body) < all / 100, 'a look at the targets costs a whole texture');

  const [table, same] = [body, other].map(mesh => (draw(mesh), read.get(mesh.material).uniforms.morphTable.value));
  const outline = Object.assign(new Mesh(body.geometry, new MeshBasicMaterial()), { morphTargetInfluences: body.morphTargetInfluences });
  draw(body);
  assert.ok(draw(outline) >= all, 'a second mesh over the body finds no targets');
  assert.ok(draw(body) >= all, 'the second mesh still needs them');
  assert.ok(draw(other) < all / 100);
  assert.ok(draw(other, new MeshBasicMaterial()) >= all, 'another material finds no targets');
  other.geometry.dispose();
  assert.ok(draw(other) < all / 100);
  const { material } = other;
  other.material = body.material;
  assert.ok(draw(other) >= all, 'a material that two figures have reads the table of one of them');
  assert.ok(!compiled(body.material).uniforms.morphTable);
  other.material = material;

  // Both figures read one table, which goes with the last of them.
  let gone = false;
  table.addEventListener('dispose', () => { gone = true; });
  assert.equal(table, same);
  const { data } = table.image, before = data.slice();
  table.onUpdate(table);
  assert.notEqual(table.image.data, data, 'the page keeps a copy');
  assert.ok(before.every((v, i) => v === table.image.data[i]), 'a second renderer gets other numbers');
  one.dispose();
  assert.ok(!gone);
  two.dispose();
  assert.ok(gone);
});
