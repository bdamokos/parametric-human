import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Ray, Vector3 } from 'three';
import { assembleHuman, contract, library } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { crossingTest, eachFace, firstCrossing } from './support/clearance.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const all = ['glasses', 'stud', 'collar', 'watch', 'bracelet', 'ring'].flatMap(id =>
  library.accessories.get(id).sockets.map(socket => ({ id, socket })));
const isPart = mesh => mesh.name.startsWith('Accessory_'), parts = human => human.lod[0].filter(isPart);
// What the parts must stay clear of. The ribbon of a collar follows the skin itself.
const wearer = (human, level) => human.lod[level].filter(mesh => mesh.isSkinnedMesh && !isPart(mesh));

test('every measured socket has a built-in part that follows it at both LODs', () => {
  const human = assembleHuman(syntheticHuman(), { accessories: all, morphs: { height_delta: 1 } });
  const meshes = parts(human);
  const parents = new Set(meshes.filter(m => !m.isSkinnedMesh).map(m => m.parent));
  for (const name of new Set(all.map(part => part.socket))) assert.ok(parents.has(human.socket(name)), name);
  assert.equal(parents.size, 16);
  let released = 0;
  for (const mesh of meshes) {
    for (const resource of [mesh.geometry, mesh.material]) resource.addEventListener('dispose', () => released++);
    assert.ok(mesh.geometry.index.count > 0);
    for (const name of ['position', 'normal']) assert.ok(mesh.geometry.attributes[name].array.every(Number.isFinite));
    assert.equal(mesh.userData.contact, false);
  }
  human.setLOD(1);
  human.setPose({ root: { yaw: 25 }, joints: { head: { yaw: 40 }, shoulder_l: { raise: 110 }, elbow_r: { flex: 90 } } });
  for (const mesh of meshes) {
    assert.ok(human.lod[1].includes(mesh) && mesh.visible);
    assert.ok(mesh.matrixWorld.equals(mesh.parent.matrixWorld), mesh.name);
  }
  human.dispose();
  assert.equal(released, 2 * meshes.length);
});

test('the ring defaults to the left ring finger and accepts a custom metal colour', () => {
  const human = assembleHuman(syntheticHuman(), { accessories: [{ id: 'ring', color: '#b5c5d5' }] });
  const [ring] = parts(human);
  assert.equal(ring.parent, human.socket('finger_ring_l'));
  assert.equal(ring.material.color.getHexString(), 'b5c5d5');
  human.dispose();
});

// Check posed triangles independently of the radial fitting code.
function checkClearance(human, level) {
  human.root.updateMatrixWorld(true);
  const crosses = crossingTest(wearer(human, level));
  for (const mesh of parts(human)) {
    const contact = crosses([mesh]);
    // The post on each stud is the only intentional skin penetration.
    assert.equal(Boolean(contact), mesh.material.name === 'Accessory_stud_setting', 'LOD' + level + ' ' + mesh.name);
  }
}

// A detached or oversized band could pass the intersection check. From each
// socket, rays through both sides must meet skin just before the band.
function radialFit(human) {
  const bands = parts(human).filter(m => /_(ring_band|watch_strap|bracelet_cuff)$/.test(m.material.name));
  assert.equal(bands.length, 14);
  const probes = bands.flatMap(mesh => {
    mesh.geometry.computeBoundingBox();
    const origin = mesh.geometry.boundingBox.getCenter(new Vector3());
    origin.set(0, origin.y, 0).applyMatrix4(mesh.matrixWorld);
    return [-1, 1].map(side => ({
      mesh, ray: new Ray(origin, new Vector3(side, 0, 0).transformDirection(mesh.matrixWorld)),
      band: Infinity, skin: Infinity,
    }));
  });
  const point = new Vector3();
  function sample(mesh, rays, key) {
    eachFace(mesh, (face, box) => {
      for (const probe of rays) if (probe.ray.intersectsBox(box) && probe.ray.intersectTriangle(...face, false, point)) {
        probe[key] = Math.min(probe[key], point.distanceTo(probe.ray.origin));
      }
    });
  }
  sample(human.lod[0].find(m => m.material.name === contract.asset.materials.skin), probes, 'skin');
  for (const mesh of bands) sample(mesh, probes.filter(p => p.mesh === mesh), 'band');
  for (const { mesh, band, skin } of probes) {
    const gap = band - skin;
    const limit = mesh.material.name === 'Accessory_ring_band' ? .003 : .009;
    assert.ok(gap > 0 && gap < limit, mesh.name + ' gap ' + gap);
  }
}

const folder = process.env.HUMAN_BASES;
for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  if (process.env.HUMAN_SWEEP) test(file + ' pendant and band clear turned necklines', async () => {
    const base = await loadHuman(join(folder, file));
    const identities = [
      {}, { morphs: { height_delta: 1, face_narrow: 1, weight: .4 } },
      ...Object.keys(contract.presets.build).map(build => ({ build, age: 75, stature: 'tall' })),
    ];
    for (const top of ['basic_top', 'long_sleeve', 'jacket']) for (const recipe of identities) {
      const human = assembleHuman(base, { ...recipe, wardrobe: [top], accessories: ['collar'] });
      for (const yaw of [0, -30, 30]) {
        human.setPose({ joints: {
          head: { yaw, pitch: yaw ? 6 : 0 }, shoulder_l: { abduct: 14 }, shoulder_r: yaw ? { raise: 75 } : { abduct: 14 },
        } });
        for (const level of [0, 1]) {
          human.setLOD(level);
          const hit = firstCrossing(wearer(human, level), parts(human));
          if (hit) assert.fail([top, JSON.stringify(recipe), yaw, level, hit.meshB.name, hit.point.toArray()].join(' '));
        }
      }
      human.dispose();
    }
  });

  test(file + ' accessories clear both levels of skin and the neckline', async () => {
    const base = await loadHuman(join(folder, file));
    for (const recipe of [
      {},
      { wardrobe: ['long_sleeve'], morphs: { height_delta: 1, face_narrow: 1, weight: .4 } },
      { wardrobe: ['jacket'], build: 'broad', age: 75, stature: 'tall' },
    ]) {
      const human = assembleHuman(base, { ...recipe, accessories: all });
      const pose = recipe.wardrobe ? {
        head: { yaw: 30, pitch: 6 }, shoulder_l: { abduct: 14 }, shoulder_r: { raise: 75 },
        elbow_l: { flex: 65 }, wrist_l: { flex: 20 }, wrist_r: { twist: -22 },
      } : { shoulder_l: { abduct: 12 }, shoulder_r: { abduct: 12 } };
      human.setPose({ joints: pose });
      for (const level of [0, 1]) {
        human.setLOD(level);
        checkClearance(human, level);
      }
      if (!recipe.wardrobe) radialFit(human);
      human.dispose();
    }
  });
}
