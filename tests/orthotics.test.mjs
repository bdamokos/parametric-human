import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { BufferAttribute, BufferGeometry, DoubleSide, Mesh, MeshBasicMaterial, Raycaster, Vector3 } from 'three';
import { assembleHuman, library } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createGarmentMotion, evaluateLocomotionPose, evaluateSitToStandPose, planFootsteps, planSitToStand } from 'parametric-human/solvers';
import { registerHeadwraps } from 'parametric-human/accessories/headwear';
import { fitOrthotics, orthotics, registerOrthotics } from 'parametric-human/accessories/orthotics';
import { placed } from './support/showing.mjs';
import { specks } from './support/specks.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const folder = process.env.HUMAN_BASES;
const bases = folder ? (await readdir(folder)).filter(file => file.endsWith('_base.glb')) : [];
const ids = Object.keys(orthotics.accessories);
const partOf = mesh => ids.find(id => mesh.material.name.startsWith('Accessory_' + id + '_'));
const worn = human => [...new Set(human.lod.flat())].filter(partOf);
const everything = ['surgical_mask', { id: 'ankle_foot_orthosis', side: 'r' }, 'hinged_knee_brace', { id: 'wrist_splint', socket: 'wrist_l' }, 'insulin_pump', { id: 'ostomy_pouch', side: 'r' }];

test('the parts are in no library until they are registered', () => {
  for (const id of ids) assert.ok(!library.accessories.ids().includes(id), id);
  assert.equal(registerOrthotics(), library);
  assert.equal(registerOrthotics(), library);
  for (const id of ids) assert.ok(library.accessories.get(id).install, id);
});

test('the module stands apart from the main package and from children', async () => {
  const source = new URL('../src/', import.meta.url);
  for (const name of await readdir(new URL('orthotics/', source))) assert.doesNotMatch(await readFile(new URL('orthotics/' + name, source), 'utf8'), /children|onBeforeCompile|ShaderMaterial/, name);
  for (const name of ['index.mjs', 'library.mjs', 'accessories/index.mjs']) assert.doesNotMatch(await readFile(new URL(name, source), 'utf8'), /orthotics/, name);
});

test('the parts follow a pose, use the attributes of a garment alone and free what they made', () => {
  registerOrthotics();
  const human = assembleHuman(syntheticHuman(), { wardrobe: ['basic_top', 'track_shorts'], accessories: everything, level: 'live' }), meshes = worn(human);
  assert.deepEqual([...new Set(meshes.map(partOf))].sort(), everything.map(a => a.id ?? a).sort());
  const before = meshes.map(m => m.geometry.attributes.position.array.slice());
  human.setPose({ joints: { hip_l: { raise: 50 }, knee_l: { flex: 70 }, elbow_l: { flex: 60 }, wrist_l: { flex: 30 } }, morphs: { jaw_open: .8 } });
  for (const [i, mesh] of meshes.entries()) {
    const { attributes } = mesh.geometry;
    for (const [name, { array }] of Object.entries(attributes)) {
      assert.ok(['color', 'normal', 'position', 'skinIndex', 'skinWeight', 'uv'].includes(name), mesh.name + ' ' + name);
      assert.ok(array.every(Number.isFinite), mesh.name + ' ' + name);
    }
    if (/knee|wrist/.test(partOf(mesh))) assert.ok(attributes.position.array.some((x, k) => Math.abs(x - before[i][k]) > 1e-4), mesh.name + ' keeps its shape');
    assert.equal(mesh.skeleton, human.skeleton);
  }
  const resources = new Set(meshes.flatMap(m => [m.geometry, m.material])), released = new Set();
  for (const resource of resources) resource.addEventListener('dispose', () => released.add(resource));
  human.dispose();
  assert.equal(released.size, resources.size);
});

test('wrong options throw', () => {
  registerOrthotics();
  const wear = accessory => assembleHuman(syntheticHuman(), { level: 'crowd', wardrobe: ['basic_top', 'trousers'], accessories: [accessory] });
  for (const wrong of [{ id: 'hinged_knee_brace', side: 'left' }, { id: 'ankle_foot_orthosis', material: 'steel' }, { id: 'respirator', clip: 'none' }]) assert.throws(() => wear(wrong), RangeError, JSON.stringify(wrong));
  for (const wrong of [{ id: 'insulin_pump', tubing: 'no' }, { id: 'insulin_pump', reading: 'high' }, { id: 'insulin_pump', reading: '1045' }, { id: 'hinged_knee_brace', over: 'yes' }, { id: 'wrist_splint', over: 1 }]) assert.throws(() => wear(wrong), /Expected/, JSON.stringify(wrong));
});

// Moves the bones without setPose, as an application does while someone walks.
const walk = (human, share, step = () => {}) => {
  const plan = planFootsteps({ skeleton: human.skeleton, targetPos: { x: 0, z: 4 } }), [, , { land }, , next] = plan.steps, end = land + share * (next.land - land);
  for (let t = Math.max(0, end - .4); t < end; t += 1 / 30) { evaluateLocomotionPose(human.skeleton, plan, t); step(1 / 30); }
};
const bent = { joints: { hip_l: { raise: 55 }, knee_l: { flex: 80 }, shoulder_l: { raise: 45, abduct: 20 }, elbow_l: { flex: 80 }, wrist_l: { flex: 25 } }, morphs: { jaw_open: .8 } };
const smile = { joints: { shoulder_l: { abduct: 25 }, shoulder_r: { abduct: 25 } }, morphs: { expr_smile_duchenne: .9, jaw_open: .2 } };
const moves = {
  bent: human => human.setPose(bent), smiling: human => human.setPose(smile),
  sat: human => { human.setPose({}); evaluateSitToStandPose(human.skeleton, planSitToStand({ skeleton: human.skeleton }), 0); fitOrthotics(human); },
  walking: human => { human.setPose({}); walk(human, .3); fitOrthotics(human); },
};
const aids = [{ id: 'hearing_aid', socket: 'ear_l' }, 'glasses'], splints = [{ id: 'wrist_splint', socket: 'wrist_l' }, { id: 'wrist_splint', socket: 'wrist_r' }];
const outfits = [
  { wardrobe: ['basic_top', 'track_shorts', 'runner'], accessories: [...aids, 'surgical_mask', { id: 'hinged_knee_brace', side: 'both' }, ...splints] },
  { wardrobe: ['oxford_shirt', { id: 'jeans', cut: 'fitted' }, 'derby'], accessories: [...aids, 'respirator', 'hinged_knee_brace', { id: 'ankle_foot_orthosis', side: 'r', over: true }, 'insulin_pump'], age: 74 },
];
// A patch of up to 1 cm² may show at a seam.
const seam = 11;
for (const file of bases) test(file + ' no skin or cloth comes through a part, bent, smiling, seated or walking', async () => {
  registerOrthotics();
  const base = await loadHuman(join(folder, file)), wrong = [];
  for (const outfit of outfits) {
    const human = assembleHuman(base, { ...outfit, hair: null, level: 'live' });
    for (const [name, move] of Object.entries(moves)) {
      move(human);
      human.root.updateMatrixWorld(true);
      for (let k = 0; k < 8; k++) for (const hole of specks(human, ids, { yaw: k * Math.PI / 4 })) {
        if (hole.cells > seam) wrong.push([hole.beneath, 'through', hole.layer, hole.cells + ' cells at', hole.at, 'from ' + 45 * k + '°', name, JSON.stringify(outfit.wardrobe)].join(' '));
      }
    }
    human.dispose();
  }
  assert.deepEqual(wrong, []);
});

for (const file of bases) test(file + ' a mask lies clear of the lips and the chin and opens with the jaw', async () => {
  registerOrthotics();
  const base = await loadHuman(join(folder, file));
  for (const id of ['surgical_mask', 'respirator']) {
    const human = assembleHuman(base, { hair: null, wardrobe: ['basic_top', 'jeans'], accessories: [id], level: 'live' }), p = new Vector3();
    const lowest = () => {
      human.root.updateMatrixWorld(true);
      let low = 9;
      for (const mesh of worn(human)) for (let i = 0; i < mesh.geometry.attributes.position.count; i++) low = Math.min(low, mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).y);
      return low - human.bones.head.getWorldPosition(p).y;
    };
    human.setPose({});
    const shut = lowest();
    human.setPose({ morphs: { jaw_open: .8 } });
    assert.ok(lowest() < shut - .004, id + ' follows the chin down: ' + shut + ' to ' + lowest());
    human.setPose({});
    assert.ok(Math.abs(lowest() - shut) < 1e-4, id + ' returns');
    human.dispose();
  }
});

// The loops once went round a scarf or the brim of a hat and showed on the outside.
for (const file of bases) test(file + ' the loops of a mask run beneath a scarf, a hat and headphones', async () => {
  registerOrthotics();
  registerHeadwraps();
  const base = await loadHuman(join(folder, file)), ray = new Raycaster(), side = new Vector3(), at = new Vector3(), wrong = [];
  for (const hat of ['hijab', 'turban', 'bucket_hat', 'headphones_everyday']) for (const mask of ['surgical_mask', 'respirator']) {
    const human = assembleHuman(base, { hair: null, wardrobe: ['basic_top', 'jeans'], accessories: ['glasses', hat, mask], level: 'live' });
    human.setPose({ joints: { head: { yaw: 25 } }, morphs: { jaw_open: .5 } });
    human.root.updateMatrixWorld(true);
    const over = human.lod[0].filter(m => m.material.name.startsWith('Accessory_' + hat));
    const loops = placed(human.lod[0].find(m => m.material.name === 'Accessory_' + mask + '_loops'));
    side.copy(human.socket('ear_l').getWorldPosition(side)).sub(human.socket('ear_r').getWorldPosition(at)).normalize();
    const middle = human.bones.head.getWorldPosition(new Vector3());
    assert.ok(over.length, hat);
    let outside = 0;
    const solids = over.map(mesh => new Mesh(new BufferGeometry().setAttribute('position', new BufferAttribute(placed(mesh), 3)).setIndex(mesh.geometry.index), new MeshBasicMaterial({ side: DoubleSide })));
    for (let k = 0; k < loops.length; k += 15) {
      at.fromArray(loops, k);
      const across = at.clone().sub(middle).dot(side), way = side.clone().multiplyScalar(Math.sign(across)), hits = () => ray.intersectObjects(solids).length;
      // What lies over the loop is on its outside alone. A soft cushion may close round it.
      ray.far = Math.max(0, Math.abs(across) - .045);
      ray.set(at, way.clone().negate());
      if (!hits()) continue;
      ray.far = .2;
      ray.set(at, way);
      if (!hits()) outside++;
    }
    if (outside) wrong.push(`${outside} points of the ${mask} lie outside the ${hat}`);
    human.dispose();
  }
  assert.deepEqual(wrong, []);
});

for (const file of bases) test(file + ' clothes gathered under a strap come out as they were, however often it is fitted', async () => {
  registerOrthotics();
  const base = await loadHuman(join(folder, file)), recipe = { hair: null, level: 'live', wardrobe: ['oxford_shirt', { id: 'jeans', cut: 'fitted' }, 'derby'] };
  const make = accessories => { const human = assembleHuman(base, { ...recipe, accessories }); return Object.assign(human, { cloth: createGarmentMotion(human) }); };
  const often = make(['insulin_pump', 'hinged_knee_brace', 'ostomy_pouch']), once = make(['insulin_pump', 'hinged_knee_brace', 'ostomy_pouch']), bare = make([]);
  const shape = human => human.lod[0].filter(m => /^Garment_(top|bottom)$/.test(m.material.name)).flatMap(m => [...m.geometry.attributes.position.array]);
  const apart = (a, b) => a.reduce((most, x, i) => Math.max(most, Math.abs(x - b[i])), 0);
  const stand = human => { human.setPose({}); human.cloth.reset(); human.cloth.settle(); fitOrthotics(human); };
  for (const share of [.2, .6, .9]) { often.setPose({}); often.cloth.reset(); often.cloth.settle(); walk(often, share, seconds => often.cloth.step(seconds)); fitOrthotics(often); fitOrthotics(often); }
  for (const human of [often, once, bare]) stand(human);
  assert.ok(apart(shape(often), shape(once)) < 1e-5, 'the clothes keep a trace of earlier poses: ' + apart(shape(often), shape(once)));
  assert.ok(apart(shape(once), shape(bare)) > .003, 'the straps gather the clothes');
  // Garment motion takes the clothes out from under the straps before it lays them.
  for (const human of [often, bare]) human.cloth.reset();
  assert.ok(apart(shape(often), shape(bare)) < 1e-5, 'the clothes hang free again');
  for (const human of [often, once, bare]) human.dispose();
});
