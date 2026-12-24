import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { AddEquation, DoubleSide, NormalBlending, OneFactor, OneMinusSrcAlphaFactor, Vector3, ZeroFactor } from 'three';
import { assembleHuman, contract, library } from 'parametric-human';
import { describeFigure } from 'parametric-human/export';
import { loadHuman } from 'parametric-human/node';
import { firstCrossing } from './support/clearance.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const styles = ['short', 'bob', 'ponytail', 'braid', 'bun', 'long'];
const hair = meshes => meshes.filter(m => m.material.name.startsWith('Hair_'));
const triangles = meshes => hair(meshes).reduce((sum, mesh) => sum + mesh.geometry.index.count / 3, 0);
const vertex = (mesh, i, frame) => frame.worldToLocal(mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld));

// A second application of the joint shift would raise the crown away from
// the head. Check the actual geometry in socket space across the height range.
test('hairstyles follow the fitted head once and switch detail with the body', () => {
  const base = syntheticHuman();
  for (const id of styles) {
    assert.ok(library.hair.has(id));
    const crowns = [];
    for (const height_delta of [-1, 1]) {
      const human = assembleHuman(base, { hair: { id, color: '#a75d49' }, morphs: { height_delta } });
      const socket = human.socket('head');
      human.setPose({ root: { yaw: 17 }, joints: { head: { yaw: 37, pitch: -12 } } });
      assert.ok(triangles(human.lod[0]) > triangles(human.lod[1]));
      // At the default level hair shares a browser frame with other figures.
      assert.ok(triangles(human.lod[0]) < 50000, id + ' draws ' + triangles(human.lod[0]) + ' triangles');
      for (const level of [0, 1]) {
        human.setLOD(level);
        const meshes = hair(human.lod[level]);
        const crown = meshes.find(mesh => mesh.parent === socket);
        assert.ok(meshes.some(m => m.parent === socket && m.material.map?.isDataTexture));
        assert.ok(crown && meshes.every(m => m.visible && m.userData.contact === false));
        assert.ok(hair(human.lod[1 - level]).every(m => !m.visible));
        assert.equal(crown.material.color.getHexString(), 'a75d49');
        assert.ok(crown.geometry.attributes.normal.getY(0) > 0, 'crown faces outward');
        if (!level) crowns.push(vertex(crown, 0, socket));
        for (const mesh of meshes) {
          for (const name of ['position', 'normal', 'color']) {
            assert.ok(mesh.geometry.attributes[name].array.every(Number.isFinite));
          }
        }
      }
      const owned = new Set(hair(human.lod.flat()).flatMap(m => [m.geometry, m.material, m.material.map].filter(Boolean)));
      let released = 0;
      for (const resource of owned) resource.addEventListener('dispose', () => released++);
      human.dispose();
      assert.equal(released, owned.size);
    }
    assert.ok(crowns[0].distanceTo(crowns[1]) < 1e-6, id);
    assert.ok(crowns[0].y > .15 && crowns[0].y < .24, id);
  }
});

// An opaque fallback or a missing UV channel still passes a silhouette
// test. Check both the atlas mask and how the cards actually sample it.
test('card quality selects a cutout atlas with more strands for portraits', () => {
  const base = syntheticHuman();
  let standard;
  for (const [quality, override, cards] of [
    ['live', undefined, true], ['preview', undefined, true], ['crowd', undefined, false],
    ['crowd', 'cards', true], ['preview', 'solid', false],
  ]) {
    const human = assembleHuman(base, { hair: 'ponytail', level: { name: quality, ...override && { hair: override } } });
    const layers = hair(human.lod.flat()).filter(m => m.material.map);
    assert.equal(layers.length > 0, cards);
    if (cards) {
      const material = layers[0].material;
      assert.ok(layers.every(m => m.material === material));
      assert.ok(material.map.isDataTexture && material.side === DoubleSide && material.alphaTest > 0);
      const { data, width, height } = material.map.image;
      assert.ok(data instanceof Uint8Array && data.length === width * height * 4);
      const cut = 255 * material.alphaTest;
      let solid = 0, empty = 0;
      for (let i = 3; i < data.length; i += 4) {
        if (data[i] >= cut) solid++;
        else empty++;
      }
      assert.ok(solid > width * height * .1 && empty > width * height * .1);
      for (const layer of layers) {
        const { position, uv } = layer.geometry.attributes;
        assert.equal(uv.count, position.count);
        assert.ok(uv.array.every(v => v >= 0 && v <= 1));
        assert.ok(uv.array.includes(0) && uv.array.includes(1));
      }
      const count = triangles(human.lod[0].filter(m => m.material.map));
      if (quality === 'live') standard = count;
      if (quality === 'preview') assert.ok(count > standard);
    }
    human.dispose();
  }
});

// The cover of a fibre is its alpha. Written over the body as it is, it lets
// the page behind the canvas shine through the hair as light specks.
test('cards that are cut out by coverage leave the picture behind them whole', () => {
  const base = syntheticHuman(), share = { [ZeroFactor]: () => 0, [OneFactor]: () => 1, [OneMinusSrcAlphaFactor]: alpha => 1 - alpha };
  const written = (m, alpha, under) => {
    if (m.blending === NormalBlending && !m.transparent) return alpha;
    assert.equal(m.blendEquationAlpha ?? m.blendEquation, AddEquation);
    return Math.min(1, alpha * share[m.blendSrcAlpha ?? m.blendSrc](alpha) + under * share[m.blendDstAlpha ?? m.blendDst](alpha));
  };
  let count = 0;
  for (const id of ['bob', 'curly_bob']) {
    const human = assembleHuman(base, { hair: id });
    for (const { material } of hair(human.lod.flat()).filter(m => m.material.alphaToCoverage)) {
      count++;
      assert.equal(written(material, .4, 1), 1, id);
      assert.deepEqual([material.blendSrc, material.blendDst], [OneFactor, ZeroFactor], 'the colour of a covered sample is not mixed');
    }
    human.dispose();
  }
  assert.ok(count >= 4);
});

test('long hair bends between the head and upper spine', () => {
  const base = syntheticHuman();
  for (const id of ['braid', 'ponytail', 'long']) {
    const human = assembleHuman(base, { hair: id, morphs: { height_delta: 1 } });
    for (const level of [0, 1]) {
      const lengths = hair(human.lod[level]).filter(m => m.isSkinnedMesh);
      assert.ok(lengths.some(m => m.material.map) && lengths.some(m => !m.material.map));
      for (const mesh of lengths) {
        assert.equal(mesh.skeleton, human.skeleton);
        const { position, skinWeight, skinIndex } = mesh.geometry.attributes;
        let top = 0, bottom = 0, middle;
        const { spine_03: back, neck_01: neck, head } = human.bones;
        const share = (i, bone) => [0, 1, 2, 3].reduce((sum, j) =>
          sum + (mesh.skeleton.bones[skinIndex.getComponent(i, j)] === bone ? skinWeight.getComponent(i, j) : 0), 0);
        for (let i = 0; i < skinWeight.count; i++) {
          const w = share(i, back), n = share(i, neck);
          assert.ok(w >= 0 && w <= 1 && Math.abs(share(i, head) + w + n - 1) < 1e-6);
          if (w > .4 && w < .6 && !n) middle = i;
          if (position.getY(i) > position.getY(top)) top = i;
          if (position.getY(i) < position.getY(bottom)) bottom = i;
        }
        // The backing ends inside the lock, above the tips of its strands.
        assert.ok(share(top, head) === 1 && share(bottom, back) > (mesh.material.map ? .95 : .8) && middle !== undefined, id);
        human.setPose({});
        const anchors = [top, middle, bottom].map(i => [i, vertex(mesh, i, head), vertex(mesh, i, back)]);
        human.setPose({ joints: { spine: { lean: 12 }, head: { yaw: 40 } } });
        for (const [i, a, b] of anchors) {
          const expected = head.localToWorld(a).lerp(back.localToWorld(b), share(i, back));
          const actual = mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld);
          assert.ok(actual.distanceTo(expected) < 1e-6, id);
        }
      }
    }
    human.dispose();
  }
});

const folder = process.env.HUMAN_BASES;
for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  test(file + ' hair clears the posed head, ears and shoulders at both LODs', async () => {
    const base = await loadHuman(join(folder, file));
    const turn = { build: 'soft', morphs: { height_delta: 1, face_soft: 1 }, pose: { joints: { head: { yaw: 45 } } } };
    const down = { age: 75, morphs: { height_delta: -1, face_narrow: 1 }, pose: { joints: { head: { pitch: 25 } } } };
    // Denser roots near the ear, the plait and long tips can clip in
    // poses that are clear with fewer cards.
    const portraits = { bun: turn, braid: down, long: down };
    for (const id of styles) for (const options of [
      {}, turn, down,
      ...(portraits[id] ? [{ ...portraits[id], level: 'preview' }] : []),
    ]) {
      const human = assembleHuman(base, { hair: id, level: 'live', ...options });
      for (const meshes of human.lod) {
        const skin = meshes.find(m => m.material.name === contract.asset.materials.skin);
        const hit = firstCrossing([skin], hair(meshes));
        if (hit) assert.fail(hit.meshB.name + ' crosses skin at ' + hit.point.toArray() + ' for ' + JSON.stringify(options));
      }
      human.dispose();
    }
  });
}

// Whatever reads or replaces the strands must not have to know their second layer.
test('the blended layer of the strands follows them and is nobody else\'s concern', () => {
  const human = assembleHuman(syntheticHuman(), { hair: 'long', level: 'live' }), hair = human.lod.map(lod => lod.filter(m => m.material.name === 'Hair_long_cards'));
  const layers = mesh => mesh.children.filter(m => m.userData.again);
  assert.ok(hair[1].length && hair[1].every(mesh => !layers(mesh).length), 'the light level has none');
  for (const mesh of hair[0]) {
    const [layer] = layers(mesh);
    assert.ok(layer && !human.lod.flat().includes(layer) && !layer.castShadow && !layer.material.depthWrite);
    const { geometry } = mesh;
    mesh.geometry = geometry.clone();
    assert.equal(layer.geometry, mesh.geometry);
    assert.equal(layer.skeleton, mesh.skeleton);
    mesh.geometry.dispose();
    mesh.geometry = geometry;
  }
  assert.ok(describeFigure(human).meshes.every(({ name }) => !/_edge/.test(name)));
  assert.ok(describeFigure(human, { film: false }).meshes.every(({ name }) => !/_edge/.test(name)));
  human.dispose();
});
