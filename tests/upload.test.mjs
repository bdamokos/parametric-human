// What of a figure reaches the graphics card, and how much of it.
import assert from 'node:assert/strict';
import test from 'node:test';
import { BufferAttribute, Mesh, MeshBasicMaterial, PerspectiveCamera, ShaderLib, Vector3 } from 'three';
import { WebGLMorphtargets } from 'three/src/renderers/webgl/WebGLMorphtargets.js';
import { assembleHuman } from 'parametric-human';
import { upload } from '../src/shared/upload.mjs';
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
test('the tables on the card move every vertex as far as the targets in the page', () => {
  const human = assembleHuman(syntheticHuman(), { level: 'preview', hair: 'low_ponytail', face: { nose_width: .6 }, proportions: { thigh: 1.05 } }), body = skinOf(human);
  const { morphTable: { value: table }, morphOwn: { value: own } } = compiled(body.material).uniforms, { count } = body.geometry.attributes.position;
  const names = Object.keys(body.morphTargetDictionary), base = names.indexOf('face'), alone = names.length - base;
  assert.ok(base > 33 && alone === 2, 'the case needs targets beyond the first 32, and two of its own');
  body.morphTargetInfluences.forEach((_, i, all) => { all[i] = (i % 5 - 2) / 3; });
  const three = (data, at) => [data[at] << 11, (data[at] >>> 21 | data[at + 1] << 11) << 11, data[at + 1] << 1].map(v => (v >> 11) * 2 ** -19);
  const shared = table.image.data, single = own.image.data, p = new Vector3(), q = new Vector3();
  for (let i = 0; i < count; i++) {
    p.fromBufferAttribute(body.geometry.attributes.position, i);
    let at = shared[4 * i];
    body.morphTargetInfluences.forEach((w, t) => {
      if (t >= base) p.addScaledVector(q.fromArray(three(single, 4 * (i * alone + t - base))), w);
      else if (shared[4 * i + 1 + (t >> 5)] >>> t & 1) p.addScaledVector(q.fromArray(three(shared, 4 * at++)), w);
    });
    const off = p.distanceTo(Mesh.prototype.getVertexPosition.call(body, i, q));
    assert.ok(off < 1e-5, `vertex ${i} is ${1e3 * off} mm off`);
  }
  human.dispose();
});

// Three.js keeps a texture of 80 MB for each body unless it finds a small one when
// it looks. Should it look another way one day, no picture would tell.
test('three.js makes no texture of its own for a body, except for a material that reads it', () => {
  const base = syntheticHuman(), [one, two] = [0, 1].map(() => assembleHuman(base, { level: 'preview' })), camera = new PerspectiveCamera(), read = new WeakMap(), sent = [];
  const morphs = WebGLMorphtargets({}, { maxTextureSize: 4096 }), uniforms = { setValue: (gl, name, value) => { if (name === 'morphTargetsTexture') sent.push(value.image.data.length); } };
  const renderer = {
    isWebGLRenderer: true, properties: { get: material => read.get(material) ?? read.set(material, compiled(material)).get(material) },
    renderBufferDirect: (camera, scene, geometry, material, object) => morphs.update(object, geometry, { getUniforms: () => uniforms }),
  };
  const draw = (mesh, material = mesh.material) => {
    mesh.onBeforeRender(renderer, {}, camera, mesh.geometry, material, null);
    renderer.renderBufferDirect(camera, {}, mesh.geometry, material, mesh, null);
    return sent.at(-1);
  };
  const [body, other] = [one, two].map(skinOf), { position } = body.geometry.morphAttributes, all = 4 * position.length * position[0].count;
  assert.ok(draw(body) < all / 100, 'the first draw made ' + draw(body) + ' numbers');
  assert.equal(body.geometry.morphAttributes.position, position);
  assert.ok(draw(body, new MeshBasicMaterial()) >= all, 'another material finds no targets');
  assert.ok(draw(body) >= all, 'the other material still needs them');
  assert.ok(draw(other) < all / 100);

  // Both figures read one table, which goes with the last of them.
  const [table, same] = [body, other].map(mesh => read.get(mesh.material).uniforms.morphTable.value);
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
