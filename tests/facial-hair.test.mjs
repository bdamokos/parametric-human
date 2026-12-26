import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Triangle, Vector3 } from 'three';
import { assembleHuman, contract, library } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { appearanceOf } from 'parametric-human/population/bodies';
import { facialHairCatalog as styles } from '../src/facial-hair.mjs';
import { eachFace } from './support/clearance.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const skin = level => level.find(m => m.material.name === contract.asset.materials.skin);
const beard = level => level.find(m => m.material.name === 'Facial_hair');
const world = (mesh, i) => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld);

test('facial hair keeps tint, geometry and disposal local to each figure', () => {
  const base = syntheticHuman(), plain = assembleHuman(base), facialHair = { id: 'trim', color: '#765538' };
  assert.throws(() => assembleHuman(base, { facialHair: { id: 'trim', color: 'brown' } }), /color/);
  assert.throws(() => assembleHuman(base, { facialHair: { id: 'trim', style: 'goatee' } }), /style/);
  const clean = plain.lod.map(level => skin(level).geometry.attributes.position.array.slice());
  const human = assembleHuman(base, { skinHex: '#bb9966', facialHair });
  const other = assembleHuman(base, { facialHair });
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

test('every style of the library is listed, builds and takes the colour of the hair', () => {
  const base = syntheticHuman();
  assert.throws(() => assembleHuman(base, { facialHair: 'mullet' }), /mullet/);
  assert.deepEqual(styles.map(({ id }) => id).sort(), library.facialHair.ids().sort());
  for (const { id, label, color } of styles) {
    assert.ok(label && /^[a-z][a-z0-9_]*$/.test(id));
    const human = assembleHuman(base, { hair: { id: 'short', color }, facialHair: id });
    for (const level of human.lod) {
      assert.ok(beard(level).geometry.attributes.position.array.every(Number.isFinite), id);
      assert.equal('#' + beard(level).material.color.getHexString(), color);
    }
    human.dispose();
  }
});

// On dark hair the pale fibres stand out from the pigment. Count opaque
// texels on cards and lit tips on stubble, where the sheet is only an average.
function paleBeard({ material, geometry: { attributes: { color, spread } } }) {
  let pale = 0, count = 0;
  if (material.map) {
    const { data } = material.map.image;
    for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 250) {
      count++;
      pale += material.color.r * (data[i] / 255) ** 2.2 > .15;
    }
  } else {
    for (let i = 2; i < color.count && !spread.getW(i); i += 3) {
      count++;
      pale += material.color.r * color.getX(i) > .15;
    }
  }
  assert.ok(count > 0);
  return pale / count;
}

function greying(base, age, grey, id) {
  const color = '#222222', human = assembleHuman(base, {
    level: 'live', age, ageing: { grey },
    hair: { id: 'short', color }, facialHair: { id, color },
  });
  try {
    const level = human.lod[0], cards = level.filter(mesh => mesh.material.name.startsWith('Hair_'));
    let white = 0, count = 0;
    for (const { geometry: { attributes: { aged } } } of cards) if (aged) {
      for (let i = 0; i < aged.count; i++) white += aged.getX(i);
      count += aged.count;
    }
    return { scalp: count ? white / count : 0, beard: paleBeard(beard(level)) };
  } finally {
    human.dispose();
  }
}

const folder = process.env.HUMAN_BASES;
if (folder) test('beard cards and stubble keep pace with scalp greying', async () => {
  const base = await loadHuman(join(folder, 'male_base.glb'));
  for (const id of ['trim', 'stubble']) {
    let previous = -1;
    for (const age of [25, 43, 55, 67, 87]) {
      const { scalp, beard } = greying(base, age, 0, id);
      const at = `${id} at ${age}: beard ${beard}, scalp ${scalp}`;
      assert.ok(Math.abs(beard - scalp) < .13, at);
      assert.ok(beard > previous, at);
      if (age === 25) assert.equal(beard + scalp, 0, at);
      if (age === 43) assert.ok(beard < .09, at);
      if (age === 87) assert.ok(beard > .85 && scalp > .85, at);
      previous = beard;
    }
  }
});

if (folder) test('the seeded greying trait changes the scalp and beard at the same age', async () => {
  const base = await loadHuman(join(folder, 'male_base.glb')), age = 56;
  const traits = Array.from({ length: 12 }, (_, seed) => appearanceOf({ sex: 'male', age }, { seed }).ageing.grey);
  for (const id of ['trim', 'stubble']) {
    const late = greying(base, age, Math.min(...traits), id);
    const early = greying(base, age, Math.max(...traits), id);
    assert.ok(early.scalp - late.scalp > .1 && early.beard - late.beard > .1, `${id}: ${JSON.stringify({ late, early })}`);
  }
});

// Fails when stubble gets lighter or darker from further off, when its shade
// leaves the skin, or when an export or a bake finds the shade beside the hairs.
test('the shade that stands for stubble far off lies on the skin and holds as much hair', () => {
  const human = assembleHuman(syntheticHuman(), { facialHair: 'stubble' });
  human.setPose({ joints: { head: { yaw: 25 } } });
  for (const level of human.lod) {
    const { index, attributes: { position, spread } } = beard(level).geometry, face = new Triangle();
    const corners = t => [0, 1, 2].map(k => index.getX(3 * t + k)), at = i => new Vector3().fromBufferAttribute(position, i);
    let hair = 0, shade = 0, closed = 0;
    for (let t = 0; t < index.count / 3; t++) {
      const [a, b, c] = corners(t), area = face.set(at(a), at(b), at(c)).getArea();
      if (!spread.getW(a)) { hair += area; continue; }
      closed = Math.max(closed, area);
      const [d, e, f] = [a, b, c].map(i => at(i).add(new Vector3(spread.getX(i), spread.getY(i), spread.getZ(i))));
      shade += face.set(d, e, f).getArea() * ([a, b, c].reduce((sum, i) => sum + spread.getW(i), 0) / 3 - 1);
    }
    assert.ok(hair > 0 && closed < 1e-12);
    assert.ok(Math.abs(shade / hair - 1) < .1, `${shade / hair} of the hair`);
    const mesh = beard(level), body = skin(level), open = new Vector3(), found = new Vector3();
    for (let i = 0; i < spread.count; i += 97) if (spread.getW(i)) {
      open.copy(at(i)).add(new Vector3(spread.getX(i), spread.getY(i), spread.getZ(i))).applyMatrix4(mesh.matrixWorld);
      let least = Infinity;
      for (let v = 0; v < body.geometry.attributes.position.count; v++) least = Math.min(least, open.distanceTo(body.getVertexPosition(v, found).applyMatrix4(body.matrixWorld)));
      assert.ok(least < .0004, `${least} m off the skin`);
    }
  }
  human.dispose();
});

// Locate roots independently on the visible skin. A tuft starts midway between
// its first two vertices.
function attachments(human, lod) {
  const mesh = beard(human.lod[lod]), body = skin(human.lod[lod]);
  const eyes = human.bones.eye_l.getWorldPosition(new Vector3()).lerp(human.bones.eye_r.getWorldPosition(new Vector3()), .5);
  const samples = [[11, -55, 30], [-11, -55, 30], [5, -98, 27], [42, -76, 5], [-62, -35, -33]]
    .map(p => ({ target: new Vector3(...p).multiplyScalar(.001).add(eyes), distance: Infinity }));
  const root = i => world(mesh, i).lerp(world(mesh, i + 1), .5);
  for (let i = 0; i < mesh.geometry.attributes.position.count; i += 4) {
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

for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  test(file + ' trim follows the fitted jaw, lips and cheeks through poses and LOD changes', async () => {
    const base = await loadHuman(join(folder, file));
    const human = assembleHuman(base, {
      age: 75, morphs: { face_soft: .3, height_delta: .7 }, hair: 'short', facialHair: 'trim',
    });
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

    // Skin subdivision runs after the hair is installed. An earlier binding
    // would leave roots on the old, flat cheek triangles.
    const studio = assembleHuman(base, { level: 'preview', facialHair: 'trim' });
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
      const human = assembleHuman(base, { facialHair: id });
      const eyes = human.bones.eye_l.getWorldPosition(new Vector3()).lerp(human.bones.eye_r.getWorldPosition(new Vector3()), .5);
      const triangles = human.lod.map(level => beard(level).geometry.index.count / 3);
      assert.ok(triangles[0] < 60000 && triangles[1] < triangles[0] / 2, id + ' is too heavy: ' + triangles);
      for (const lod of [0, 1]) {
        const mesh = beard(human.lod[lod]), { index, attributes: { position } } = mesh.geometry;
        // A strand of n vertices has n - 2 triangles. Its broad root is centred
        // between its first two vertices.
        // The shade of stubble comes after the strands.
        const { spread } = mesh.geometry.attributes, count = spread ? spread.array.findIndex((v, i) => i % 4 === 3 && v) >> 2 : position.count;
        const strand = spread ? 3 : Math.round(2 + 2 / (3 * count / index.count - 1));
        assert.ok(Number.isInteger(count / strand));
        const root = i => world(mesh, i).lerp(world(mesh, i + 1), .5);
        const roots = Array.from({ length: count / strand }, (_, i) => root(i * strand));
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
