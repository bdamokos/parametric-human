import assert from 'node:assert/strict';
import test from 'node:test';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { Box3, Vector3 } from 'three';
import { assembleHuman, contract, definePlugin, fittedPositions } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { eachFace, firstCrossing } from './support/clearance.mjs';
import { syntheticHuman } from './support/synthetic.mjs';
import { release } from './support/release.mjs';

const skin = meshes => meshes.find(mesh => mesh.material.name === contract.asset.materials.skin);
const clothes = meshes => meshes.filter(mesh => mesh.material.name.startsWith('Garment_'));
const both = (name, value) => ({ [name + '_l']: value, [name + '_r']: value });
const standing = { surfaceY: 0, joints: both('shoulder', { abduct: 13 }) };
const seated = {
  surfaceY: .45, seat: true,
  joints: { ...standing.joints, ...both('hip', { raise: 100, abduct: 8 }), ...both('knee', { flex: 110 }) },
};

test('wardrobe fit, occlusion and disposal do not depend on recipe order', () => {
  const base = syntheticHuman(), bare = assembleHuman(base), original = base.scene.getObjectByName('LOD0_body').geometry;
  const wardrobe = ['long_sleeve', 'jacket', 'trousers', 'shoes'];
  const first = assembleHuman(base, { wardrobe });
  const other = assembleHuman(base, { wardrobe: wardrobe.toReversed() });
  for (const level of [0, 1]) {
    const meshes = first.lod[level], reverse = other.lod[level];
    assert.deepEqual(skin(meshes).geometry.index.array, skin(reverse).geometry.index.array);
    // Bare feet have more points than feet in shoes, so points count by where they lie.
    const places = mesh => { const p = fittedPositions(mesh); return Array.from({ length: p.length / 3 }, (_, i) => p.slice(3 * i, 3 * i + 3).join()); };
    const whole = new Set(places(skin(bare.lod[level])));
    assert.ok(places(skin(meshes)).every(place => whole.has(place)), 'clothes changed the body under them');
    assert.equal(clothes(meshes).length, 3); // the closed jacket hides the inner shirt
    for (const mesh of clothes(meshes)) {
      const match = reverse.find(m => m.material.name === mesh.material.name);
      assert.deepEqual(mesh.geometry.attributes.position.array, match.geometry.attributes.position.array);
      const { skinWeight, skinIndex } = mesh.geometry.attributes;
      for (let i = 0; i < skinWeight.count; i++) {
        let total = 0;
        for (let j = 0; j < 4; j++) {
          assert.ok(mesh.skeleton.bones[skinIndex.getComponent(i, j)]);
          total += skinWeight.getComponent(i, j);
        }
        assert.ok(Math.abs(total - 1) < 1e-5);
      }
    }
  }
  first.dispose();
  assert.ok(skin(first.lod[0]).geometry === original);
  assert.ok(skin(other.lod[0]).geometry !== original);
  other.dispose();
  bare.dispose();
});

function checkSkin(meshes, label) {
  const garments = clothes(meshes);
  assert.ok(garments.length && garments.every(mesh => mesh.visible && mesh.geometry.index.count > 0));
  const hit = firstCrossing([skin(meshes)], garments);
  if (hit) assert.fail(label + ' skin crosses ' + hit.meshB.material.name + ' at ' + hit.point.toArray());
}

function checkSoles(meshes) {
  const shoe = meshes.find(mesh => mesh.material.name === 'Garment_feet');
  const box = [new Box3(), new Box3()];
  eachFace(shoe, face => face.forEach(p => {
    assert.ok(p.y >= -1e-5, 'sole below ground');
    if (p.y < .001) box[Number(p.x > 0)].expandByPoint(p);
  }));
  for (const contact of box) {
    const extent = contact.getSize(new Vector3());
    assert.ok(extent.x > .05 && extent.z > .1, 'contact under both sides and both ends of each foot');
  }
}

// Exercise every build against each of the three outfits, including a
// right-angle seat where the inner hem meets the back of the knee.
function* outfits() {
  yield { wardrobe: ['basic_top', 'basic_shorts'] };
  yield { wardrobe: ['basic_top', 'basic_shorts'], morphs: { weight: 1 } };
  yield { wardrobe: ['long_sleeve', 'trousers', 'shoes'], build: 'lean', morphs: { height_delta: -1 } };
  yield { wardrobe: ['jacket', 'trousers', 'shoes'], build: 'soft', morphs: { height_delta: 1 } };
  if (!process.env.HUMAN_SWEEP) return;
  for (const build of Object.keys(contract.presets.build)) {
    yield { build, wardrobe: ['basic_top', 'basic_shorts'] };
    yield { build, wardrobe: ['long_sleeve', 'trousers', 'shoes'] };
    yield { build, wardrobe: ['jacket', 'trousers', 'shoes'] };
  }
}

// Forward lean brings the thigh up against the front of the short hem.
// The hands hang just outside the knees, as in the seated gallery pose.
const leaning = { seat: true, surfaceY: .387, joints: {
  ...both('hip', { raise: 100, abduct: 8 }), ...both('knee', { flex: 110 }),
  ...both('ankle', { flex: -10 }), ...both('shoulder', { raise: 17, abduct: 20 }),
  ...both('elbow', { flex: 52 }), spine: { lean: 10 },
} };
const poses = [standing, seated, leaning];
if (process.env.HUMAN_SWEEP) poses.push({
  ...seated, joints: { ...standing.joints, ...both('hip', { raise: 90 }), ...both('knee', { flex: 90 }) },
});

const folder = process.env.HUMAN_BASES;

// Measure the kink in a posed fabric patch as the sum of squared distances
// from vertices to the mean of their neighbours. A crease can collapse
// without hitting any visible skin, so a clearance check alone misses it.
function bending(mesh, patch) {
  const { position } = mesh.geometry.attributes, ids = mesh.geometry.index.array;
  const points = Array.from({ length: position.count }, (_, i) => mesh.getVertexPosition(i, new Vector3()));
  const centre = new Vector3(), neighbours = new Map(patch.map(i => [i, new Set()]));
  for (let k = 0; k < ids.length; k += 3) for (let j = 0; j < 3; j++) {
    const adjacent = neighbours.get(ids[k + j]);
    if (adjacent) for (const n of [1, 2]) adjacent.add(points[ids[k + (j + n) % 3]]);
  }
  let energy = 0;
  for (const [i, adjacent] of neighbours) {
    centre.setScalar(0);
    for (const p of adjacent) centre.add(p);
    energy += centre.divideScalar(adjacent.size).distanceToSquared(points[i]);
  }
  return energy;
}

for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  const base = await loadHuman(join(folder, file));
  test(file + ' the raised sleeve bridges the shoulder crease and relaxes on lowering', () => {
    const h = assembleHuman(base, { level: 'live', build: 'athletic', wardrobe: ['basic_top', 'basic_shorts'] });
    const top = h.lod.map(meshes => meshes.find(m => m.material.name === 'Garment_top'));
    const rest = top.map(m => m.geometry.attributes.position.array.slice());
    const high = { surfaceY: 0, joints: { shoulder_l: { raise: 170, abduct: -8 }, shoulder_r: { abduct: 12 } } };
    h.setPose(high);
    const raised = top.map((m, i) => {
      h.setLOD(i);
      return m.geometry.attributes.position.array.slice();
    });
    for (const [i, mesh] of top.entries()) {
      h.setLOD(i);
      checkSkin(h.lod[i], 'overhead');
      const { position } = mesh.geometry.attributes;
      const patch = [];
      for (let k = 0; k < position.count; k++) if (position.getX(k) !== rest[i][3 * k]) patch.push(k);
      assert.ok(patch.length > 100 && patch.every(k => rest[i][3 * k] > 0), 'only the raised side needs to move');
      const smooth = bending(mesh, patch);
      position.array.set(rest[i]);
      assert.ok(smooth < bending(mesh, patch) * .5, 'crease remains in raised sleeve');
      position.array.set(raised[i]);
    }
    for (const [pose, shape] of [[high, raised], [standing, rest]]) {
      h.setPose(pose);
      top.forEach((m, i) => {
        h.setLOD(i);
        assert.ok(m.geometry.attributes.position.array.every((v, k) => v === shape[i][k]), 'the sleeve took another shape');
      });
    }
    h.dispose();
  });
  // Posed subdivision can move new vertices through a sleeve even when
  // the coarser triangle cleared it. Check the final surface on both sides.
  if (process.env.HUMAN_SWEEP) test(file + ' keeps the sleeves clear with both arms raised', () => {
    for (const build of [undefined, ...Object.keys(contract.presets.build)]) {
      const figure = assembleHuman(base, { build, wardrobe: ['basic_top', 'basic_shorts'] });
      for (const raise of [90, 170]) {
        figure.setPose({ surfaceY: 0, joints: { ...both('shoulder', { raise }), ...both('elbow', { flex: 7 }) } });
        for (const level of [0, 1]) {
          figure.setLOD(level);
          figure.refinePaused();
          checkSkin(figure.lod[level], (build ?? 'standard') + ' LOD' + level + ' lift ' + raise);
        }
      }
      figure.dispose();
    }
  });
  test(file + ' keeps the visible skin inside the hems standing and in a deep seat', () => {
    for (const recipe of outfits()) {
      const figure = assembleHuman(base, recipe);
      for (const pose of poses) {
        figure.setPose(pose);
        for (const level of [0, 1]) {
          figure.setLOD(level);
          checkSkin(figure.lod[level], JSON.stringify(recipe) + ' LOD' + level + ' hip ' + (pose.joints.hip_l?.raise ?? 0));
          if (!pose.seat && recipe.wardrobe.includes('shoes')) checkSoles(figure.lod[level]);
        }
      }
      figure.dispose();
    }
  });
}

test('a plugin sees the hands where the settled clothes leave them', () => {
  const at = {}, seen = {}, place = (figure, out) => {
    figure.root.updateMatrixWorld(true);
    for (const name of ['hand_l', 'index_03_r']) out[name] = figure.bones[name].getWorldPosition(new Vector3());
  };
  const watch = definePlugin({ id: 'watch', install: ({ figure }) => ({ afterPose: () => place(figure, seen) }) });
  const figure = assembleHuman(syntheticHuman(), { wardrobe: ['peacoat', 'trousers'] }, { plugins: [watch] });
  release(figure);
  for (const joints of [{}, { hip_l: { raise: 50 }, knee_l: { flex: 50 } }]) {
    figure.setPose({ joints });
    place(figure, at);
    for (const [name, p] of Object.entries(at)) assert.ok(p.distanceTo(seen[name]) < 1e-9, name + ' moved after the hook');
  }
});

test('free arms rest in the same place whichever level is on display', () => {
  const figure = assembleHuman(syntheticHuman(), { wardrobe: ['peacoat', 'trousers'] });
  release(figure);
  const arms = level => {
    figure.setLOD(level);
    figure.setPose({ joints: { hip_l: { raise: 50 }, knee_l: { flex: 50 } } });
    figure.root.updateMatrixWorld(true);
    return ['hand_l', 'hand_r', 'index_03_l'].map(name => figure.bones[name].getWorldPosition(new Vector3()));
  };
  const near = arms(0);
  // Each level reads its own cloth, which lies within a hair of the other.
  arms(1).forEach((p, i) => assert.ok(p.distanceTo(near[i]) < .002, 'the arm moved ' + p.distanceTo(near[i])));
});
