import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Triangle, Vector3 } from 'three';
import { assembleHuman, contract } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { facialHair, styles } from 'parametric-human/examples/facial-hair';
import { eachFace } from './support/clearance.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const skin = level => level.find(m => m.material.name === contract.asset.materials.skin);
const beard = level => level.find(m => m.material.name === 'Facial_hair');
const world = (mesh, i) => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld);

test('a reusable facial hair plugin keeps tint, geometry and disposal local to each figure', () => {
  assert.throws(() => facialHair({ color: 'brown' }), /color/);
  const base = syntheticHuman(), plain = assembleHuman(base), plugin = facialHair({ color: '#765538' });
  const clean = plain.lod.map(level => skin(level).geometry.attributes.position.array.slice());
  const human = assembleHuman(base, { skinHex: '#bb9966' }, { plugins: [plugin] });
  const other = assembleHuman(base, {}, { plugins: [plugin] });
  const owned = new Set();
  for (const [lod, level] of human.lod.entries()) {
    assert.equal(beard(plain.lod[lod]), undefined);
    assert.deepEqual(skin(level).geometry.attributes.position.array, clean[lod]);
    assert.equal(skin(level).material.color.getHexString(), human.skinHex.slice(1));
    const mesh = beard(level), copy = beard(other.lod[lod]);
    assert.notEqual(mesh.geometry, copy.geometry);
    assert.notEqual(mesh.material, copy.material);
    assert.equal(mesh.material.color.getHexString(), '765538');
    assert.ok(mesh.material.vertexColors && mesh.geometry.index.count > 0);
    for (const name of ['position', 'color', 'normal']) {
      const attr = mesh.geometry.attributes[name];
      assert.ok(attr.array.every(Number.isFinite));
      assert.deepEqual(attr.array, copy.geometry.attributes[name].array);
    }
    human.setLOD(lod);
    assert.ok(mesh.visible && !mesh.userData.contact && !beard(human.lod[1 - lod]).visible);
    owned.add(mesh.material).add(mesh.geometry);
  }
  assert.ok(beard(human.lod[0]).geometry.index.count > beard(human.lod[1]).geometry.index.count);
  for (const resource of owned) resource.addEventListener('dispose', () => assert.ok(owned.delete(resource)));
  human.dispose();
  human.dispose();
  assert.equal(owned.size, 0);
  other.setPose({ joints: { head: { yaw: -35 } } });
  other.dispose();
  plain.dispose();
});

test('every listed style builds, and the trim is the default', () => {
  assert.throws(() => facialHair({ style: 'mullet' }), /style/);
  assert.throws(() => facialHair({ style: 'toString' }), /style/);
  assert.equal(new Set(styles.map(({ id }) => id)).size, styles.length);
  const base = syntheticHuman();
  const build = options => {
    const human = assembleHuman(base, {}, { plugins: [facialHair(options)] });
    const shape = human.lod.map(level => beard(level).geometry.attributes.position.array.slice());
    human.dispose();
    return shape;
  };
  const standard = build();
  for (const { id, label, color } of styles) {
    assert.ok(label && /^[a-z][a-z0-9_]*$/.test(id));
    const shape = build({ style: id, color });
    for (const positions of shape) assert.ok(positions.every(Number.isFinite), id);
    if (id === 'trim') assert.deepEqual(shape, standard);
  }
});

// Locate roots independently on the visible skin. A strip starts at one
// vertex at LOD0, or at the midpoint of the triangle's base at LOD1.
function attachments(human, lod) {
  const mesh = beard(human.lod[lod]), body = skin(human.lod[lod]);
  const eyes = human.bones.eye_l.getWorldPosition(new Vector3()).lerp(human.bones.eye_r.getWorldPosition(new Vector3()), .5);
  const samples = [[11, -55, 30], [-11, -55, 30], [5, -98, 27], [42, -76, 5], [-62, -35, -33]]
    .map(p => ({ target: new Vector3(...p).multiplyScalar(.001).add(eyes), distance: Infinity }));
  const root = i => lod ? world(mesh, i).lerp(world(mesh, i + 1), .5) : world(mesh, i);
  for (let i = 0; i < mesh.geometry.attributes.position.count; i += lod ? 3 : 4) {
    const p = root(i);
    for (const sample of samples) {
      const distance = p.distanceTo(sample.target);
      if (distance < sample.distance) Object.assign(sample, { distance, i, p });
    }
  }
  const triangle = new Triangle(), hit = new Vector3();
  eachFace(body, (points, box, ids) => {
    for (const sample of samples) {
      if (box.distanceToPoint(sample.p) > 1e-6) continue;
      triangle.set(...points).closestPointToPoint(sample.p, hit);
      const gap = hit.distanceTo(sample.p);
      if (gap < (sample.gap ?? Infinity)) {
        const weights = triangle.getBarycoord(hit, new Vector3());
        Object.assign(sample, { gap, weights, ids });
      }
    }
  });
  for (const { distance, gap } of samples) {
    assert.ok(distance < .012, 'missing moustache, chin, cheek or sideburn');
    assert.ok(gap < 1e-6, 'detached root before posing');
  }
  return () => {
    for (const { i, weights, ids } of samples) {
      const expected = new Vector3();
      ids.forEach((id, j) => expected.addScaledVector(world(body, id), weights.getComponent(j)));
      assert.ok(root(i).distanceTo(expected) < 2e-6, mesh.name + ' slipped on the posed skin');
    }
  };
}

const folder = process.env.HUMAN_BASES;
for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  test(file + ' trim follows the fitted jaw, lips and cheeks through poses and LOD changes', async () => {
    const base = await loadHuman(join(folder, file));
    const human = assembleHuman(base, {
      age: 'older_adult', morphs: { face_soft: .3, height_delta: .7 }, hair: 'short',
    }, { plugins: [facialHair()] });
    const check = [attachments(human, 0), attachments(human, 1)];
    for (const pose of [
      { joints: { head: { yaw: 41, pitch: -18 } }, root: { yaw: .45, x: .73 }, scale: .88, morphs: { jaw_open: 1 } },
      { joints: { spine: { twist: 22 } }, morphs: { expr_upper_lip_raise_l: .82, expr_smile_social_r: .9 } },
      { morphs: { expr_lip_pucker: 1 } }, {},
    ]) {
      human.setLOD(1);
      human.setPose(pose);
      check[1]();
      human.setLOD(0);
      check[0]();
    }
    human.dispose();

    // Skin subdivision runs after plugin installation. An earlier binding
    // would leave roots on the old, flat cheek triangles.
    const studio = assembleHuman(base, { level: 'preview' }, { plugins: [facialHair()] });
    const follow = attachments(studio, 0);
    studio.setPose({ morphs: { expr_smile_duchenne: .8, jaw_open: .5 } });
    follow();
    studio.dispose();
  });
}

// Skin points in millimetres from the midpoint of the eyes, on both sides of
// the face, and the styles that grow hair there. The rest stay clean-shaven.
const growth = {
  lip: [[11, -55, 30], ['trim', 'stubble', 'moustache', 'goatee', 'full_beard']],
  chin: [[5, -104, 24], ['trim', 'stubble', 'goatee', 'full_beard']],
  corner: [[30, -84, 15], ['trim', 'stubble', 'goatee', 'full_beard']],
  cheek: [[45, -76, -2], ['trim', 'stubble', 'full_beard']],
  sideburn: [[65, -30, -42], ['trim', 'stubble', 'full_beard']],
  cheekbone: [[45, -30, 11], []],
  mouth: [[0, -72, 28], []],
  neck: [[20, -152, -46], []],
};

for (const file of folder ? (await readdir(folder)).filter(name => name === 'male_base.glb') : []) {
  test('each style grows in its own region, within budget and rooted in the posed skin', async () => {
    const base = await loadHuman(join(folder, file));
    for (const { id } of styles) {
      const human = assembleHuman(base, {}, { plugins: [facialHair({ style: id })] });
      const eyes = human.bones.eye_l.getWorldPosition(new Vector3()).lerp(human.bones.eye_r.getWorldPosition(new Vector3()), .5);
      const triangles = human.lod.map(level => beard(level).geometry.index.count / 3);
      assert.ok(triangles[0] < 60000 && triangles[1] < triangles[0] / 2, id + ' is too heavy: ' + triangles);
      for (const lod of [0, 1]) {
        const mesh = beard(human.lod[lod]), { index, attributes: { position } } = mesh.geometry;
        // A strand of n vertices has n - 2 triangles. Spikes and cards have a
        // broad root, centred between their first two vertices.
        const strand = Math.round(2 + 2 / (3 * position.count / index.count - 1));
        assert.ok(Number.isInteger(position.count / strand));
        const broad = strand === 3 || mesh.material.map;
        const root = i => broad ? world(mesh, i).lerp(world(mesh, i + 1), .5) : world(mesh, i);
        const roots = Array.from({ length: position.count / strand }, (_, i) => root(i * strand));
        for (const [place, [point, wearers]] of Object.entries(growth)) for (const side of [1, -1]) {
          const target = new Vector3(point[0] * side, point[1], point[2]).multiplyScalar(.001).add(eyes);
          const near = roots.some(p => p.distanceTo(target) < .006);
          assert.equal(near, wearers.includes(id), id + ' LOD' + lod + ' ' + place);
        }
        human.setLOD(lod);
        human.setPose({ joints: { head: { yaw: 30, pitch: 12 } }, morphs: { jaw_open: 1, expr_smile_social_l: .8 } });
        const posed = Array.from({ length: 24 }, (_, i) => root(Math.floor((i + .5) / 24 * roots.length) * strand));
        const gaps = posed.map(() => Infinity), triangle = new Triangle(), hit = new Vector3();
        eachFace(skin(human.lod[lod]), (points, box) => posed.forEach((p, i) => {
          if (box.distanceToPoint(p) < 1e-5) gaps[i] = Math.min(gaps[i], triangle.set(...points).closestPointToPoint(p, hit).distanceTo(p));
        }));
        assert.ok(Math.max(...gaps) < 2e-6, id + ' LOD' + lod + ' left the skin');
        human.setPose({});
      }
      human.dispose();
    }
  });
}
