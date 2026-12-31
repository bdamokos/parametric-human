import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { DoubleSide, Mesh, MeshBasicMaterial, Raycaster, Vector3 } from 'three';
import { assembleHuman, library } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { evaluateLocomotionPose, evaluateSitToStandPose, createGarmentMotion, planFootsteps, planSitToStand } from 'parametric-human/solvers';
import { fitWorkwear, registerWorkwear, workwear } from 'parametric-human/wardrobe/workwear';
import { poses, tried } from './support/catalog.mjs';
import { crossingTest } from './support/clearance.mjs';
import { specks } from './support/specks.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const folder = process.env.HUMAN_BASES;
const bases = folder ? (await readdir(folder)).filter(file => file.endsWith('_base.glb')) : [];
const layers = ['hi_vis_vest', 'bib_apron', 'waist_apron', 'utility_belt', 'id_lanyard'];
const isLayer = mesh => /^Accessory_(hi_vis_vest|bib_apron|waist_apron|utility_belt|id_lanyard|lab_coat)_/.test(mesh.material.name);
const worn = human => [...new Set(human.lod.flat())].filter(isLayer);

test('the parts are in no library until they are registered', () => {
  const ids = Object.entries(workwear).flatMap(([registry, parts]) => Object.keys(parts).map(id => [registry, id]));
  for (const [registry, id] of ids) assert.ok(!library[registry].ids().includes(id), id);
  registerWorkwear(library);
  assert.equal(registerWorkwear(library), library);
  for (const [registry, id] of ids) assert.ok(library[registry].get(id).install, id);
});

test('the layers follow a pose, use the attributes of a garment alone and leave no trace', () => {
  registerWorkwear(library);
  const recipe = { wardrobe: ['oxford_shirt', 'chinos', { id: 'lab_coat', color: '#d7e3ea' }], accessories: ['hi_vis_vest', 'bib_apron', 'utility_belt', 'id_lanyard'], level: 'live' };
  const human = assembleHuman(syntheticHuman(), recipe), meshes = worn(human);
  const top = human.lod[0].find(m => m.material.name === 'Garment_top'), sleeves = top.geometry.index.count - top.geometry.drawRange.count;
  assert.ok(sleeves > 0, 'the sleeves inside the coat are not drawn');
  const before = meshes.map(m => m.geometry.attributes.position.array.slice());
  human.setPose({ joints: { shoulder_l: { raise: 90 }, shoulder_r: { abduct: 80 }, spine: { lean: 15 } } });
  meshes.forEach((mesh, i) => {
    const { attributes } = mesh.geometry;
    assert.deepEqual(Object.keys(attributes).sort(), ['color', 'normal', 'position', 'skinIndex', 'skinWeight', 'uv'], mesh.name);
    for (const [name, { array }] of Object.entries(attributes)) assert.ok(array.every(Number.isFinite), mesh.name + ' ' + name);
    assert.ok(attributes.position.array.some((x, k) => Math.abs(x - before[i][k]) > 1e-4), mesh.name + ' keeps its shape');
    assert.equal(mesh.skeleton, human.skeleton);
    assert.ok(human.lod[0].includes(mesh) && human.lod[1].includes(mesh));
  });
  const { geometry } = top, resources = new Set(meshes.flatMap(m => [m.geometry, m.material]));
  const released = new Set();
  for (const resource of resources) resource.addEventListener('dispose', () => released.add(resource));
  human.dispose();
  assert.equal(released.size, resources.size);
  assert.equal(geometry.drawRange.count, Infinity);
});

test('the options change the piece, and wrong ones throw', () => {
  registerWorkwear(library);
  const wear = (accessories, wardrobe = []) => assembleHuman(syntheticHuman(), { level: 'crowd', wardrobe: ['basic_top', 'trousers', ...wardrobe], accessories });
  const lowest = human => { let low = 9; for (const m of worn(human)) { m.geometry.computeBoundingBox(); low = Math.min(low, m.geometry.boundingBox.min.y); } human.dispose(); return low; };
  assert.ok(lowest(wear([], [{ id: 'lab_coat', length: 1.2 }])) < lowest(wear([], [{ id: 'lab_coat', length: .8 }])) - .1);
  const zipped = wear(['hi_vis_vest']), stuck = wear([{ id: 'hi_vis_vest', closure: 'velcro' }]);
  assert.ok(worn(zipped).length > worn(stuck).length, 'no zip on a vest with hook and loop');
  zipped.dispose();
  stuck.dispose();
  assert.throws(() => wear([{ id: 'hi_vis_vest', closure: 'magnets' }]), RangeError);
  for (const wrong of [{ length: 3 }, { cut: 'tight' }, { closed: 'no' }]) assert.throws(() => wear([], [{ id: 'lab_coat', ...wrong }]), /Expected/);
});

// Moves the bones without setPose, as an application does while someone walks.
const moves = {
  sat: human => evaluateSitToStandPose(human.skeleton, planSitToStand({ skeleton: human.skeleton }), 0),
  walking: human => {
    const plan = planFootsteps({ skeleton: human.skeleton, targetPos: { x: 0, z: 4 } }), [, , { land }, , next] = plan.steps;
    evaluateLocomotionPose(human.skeleton, plan, land + .3 * (next.land - land));
  },
};
const raised = { joints: { shoulder_l: { abduct: 150 }, shoulder_r: { abduct: 150 }, elbow_l: { flex: 20 }, elbow_r: { flex: 20 } } };
const site = ['hi_vis_vest', 'utility_belt', 'id_lanyard'];
const outfits = [
  { wardrobe: ['oxford_shirt', 'jeans'], accessories: site },
  { wardrobe: ['bomber_jacket', 'jeans'], accessories: site },
  { wardrobe: ['cable_sweater', 'chinos'], accessories: ['bib_apron'] },
  { wardrobe: ['oxford_shirt', 'pencil_skirt'], accessories: ['waist_apron'] },
  { wardrobe: ['scrub_top', 'scrub_trousers', 'lab_coat'], accessories: ['id_lanyard'] },
  { wardrobe: ['cable_sweater', 'chinos', { id: 'lab_coat', closed: false }] },
];
if (bases.includes('male_base.glb')) test('the vest stays on the shoulders and its zip reaches below the belt when seated', async t => {
  registerWorkwear(library);
  const human = assembleHuman(await loadHuman(join(folder, 'male_base.glb')), {
    family: 'male', level: 'live', wardrobe: ['bomber_jacket', 'cargo_pants', 'work_boot'], accessories: ['hi_vis_vest', 'utility_belt'],
  });
  t.after(() => human.dispose());
  const motion = createGarmentMotion(human), at = name => human.bones[name].getWorldPosition(new Vector3());
  const points = name => {
    const mesh = human.lod[0].find(m => m.material.name === 'Accessory_' + name);
    return Array.from({ length: mesh.geometry.attributes.position.count }, (_, i) => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld));
  };
  const settle = () => { motion.reset(); motion.settle(); fitWorkwear(human); human.root.updateMatrixWorld(true); };
  human.setPose({ joints: { shoulder_l: { abduct: 14 }, shoulder_r: { abduct: 14 }, elbow_l: { flex: 8 }, elbow_r: { flex: 8 } } });
  settle();
  const shoulder = at('upperarm_l'), edge = points('hi_vis_vest_binding').filter(p => Math.abs(p.y - shoulder.y) < .085);
  assert.ok(edge.length && Math.max(...edge.map(p => Math.abs(p.x))) < shoulder.x, 'armhole rides out over the sleeve');
  human.setPose({});
  moves.sat(human);
  settle();
  const front = at('spine_01').z, belt = points('utility_belt_webbing').filter(p => Math.abs(p.x) < .03 && p.z > front);
  const bottom = list => Math.min(...list.map(p => p.y));
  assert.ok(belt.length && bottom(points('hi_vis_vest_zip_tape')) < bottom(belt), 'front folds up above the buckle');
});

// A patch of up to 1 cm² may show at a seam.
const seam = 11;
for (const file of bases) test(file + ' nothing beneath comes through a layer, standing, reaching, sitting or walking', async () => {
  registerWorkwear(library);
  const base = await loadHuman(join(folder, file)), wrong = [];
  for (const [i, outfit] of outfits.entries()) {
    const identity = [...tried, { chest: { size: 1 } }][(i + bases.indexOf(file)) % (tried.length + 1)];
    const human = assembleHuman(base, { ...outfit, ...identity, hair: null, level: 'live' }), ids = [...layers.slice(0, 3), 'lab_coat'];
    for (const [name, move] of [['neutral', poses.neutral], ['raised', raised], ...Object.entries(moves)]) {
      human.setPose(typeof move === 'function' ? {} : move);
      if (typeof move === 'function') { move(human); fitWorkwear(human); }
      human.root.updateMatrixWorld(true);
      for (let k = i % 2; k < 8; k += 2) for (const hole of specks(human, ids, { yaw: k * Math.PI / 4 })) {
        if (hole.cells > seam) wrong.push([hole.beneath, 'through', hole.layer, hole.cells + ' cells at', hole.at, 'from ' + 45 * k + '°', name, JSON.stringify(outfit.wardrobe), JSON.stringify(identity)].join(' '));
      }
    }
    human.dispose();
  }
  assert.deepEqual(wrong, []);
});

// Catches a bag that is laid on the clothes beneath, so that the coat or the
// vest swallows its straps, and one that depends on its place in the list.
for (const file of bases) test(file + ' bags lie on a coat and a vest, whichever is put on first', async () => {
  registerWorkwear(library);
  const base = await loadHuman(join(folder, file)), clothes = ['basic_top', 'jeans'], bags = ['backpack', 'crossbody_bag'], wrong = [];
  const looks = [[[...clothes, 'lab_coat'], bags], [clothes, ['hi_vis_vest', ...bags]], [clothes, [...bags, 'hi_vis_vest']]];
  const [, first, second] = looks.map(([wardrobe, accessories]) => {
    const human = assembleHuman(base, { wardrobe, accessories, hair: null, level: 'live' });
    const carried = human.lod[0].filter(mesh => bags.some(id => mesh.material.name.startsWith('Accessory_' + id)));
    // The sleeves of the coat hang beside the bags.
    const arms = human.skeleton.bones.map(bone => /^(upperarm|lowerarm|hand)_/.test(bone.name));
    const onTrunk = ({ geometry: { attributes: { skinIndex, skinWeight } } }, ids) => ids.every(i => ![0, 1, 2, 3].some(j => skinWeight.getComponent(i, j) && arms[skinIndex.getComponent(i, j)]));
    for (const [name, move] of [['walking', moves.walking], ['neutral', poses.neutral], ['turn', poses.turn]]) {
      human.setPose(typeof move === 'function' ? {} : move);
      if (typeof move === 'function') { move(human); fitWorkwear(human); }
      human.root.updateMatrixWorld(true);
      const crosses = crossingTest(worn(human), onTrunk);
      for (const mesh of carried) if (crosses([mesh])) wrong.push([mesh.name, name, wardrobe, accessories].join(' '));
    }
    const shapes = carried.map(mesh => mesh.geometry.attributes.position.array.slice());
    human.dispose();
    return shapes;
  });
  assert.deepEqual(first, second, 'the bags depend on the order');
  assert.deepEqual(wrong, []);
});

// Catches a strap that lies on the collar of a coat, or that shows as a strip along its edge.
for (const file of bases.filter(file => /^(fe)?male_/.test(file))) test(file + ' the strap of a badge goes round the neck under the collar of a lab coat', async t => {
  registerWorkwear(library);
  const human = assembleHuman(await loadHuman(join(folder, file)), { hair: null, level: 'live', wardrobe: ['oxford_shirt', 'jeans', 'lab_coat'], accessories: ['id_lanyard'] });
  t.after(() => human.dispose());
  human.root.updateMatrixWorld(true);
  const named = name => human.lod[0].find(mesh => mesh.material.name === name), still = mesh => {
    const geometry = mesh.geometry.clone(), { position } = geometry.attributes, p = new Vector3();
    for (let i = 0; i < position.count; i++) position.setXYZ(i, ...mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld));
    return new Mesh(geometry, new MeshBasicMaterial({ side: DoubleSide }));
  };
  const coat = still(named('Accessory_lab_coat_cloth')), neck = human.bones.neck_01.getWorldPosition(new Vector3()), middle = neck.clone().add(new Vector3(0, -.09, -.01)), look = new Raycaster();
  look.far = .04;
  let behind = 0, bare = 0;
  for (const mesh of human.lod[0].filter(mesh => mesh.material.name === 'Accessory_id_lanyard_strap')) {
    const { position } = still(mesh).geometry.attributes, p = new Vector3();
    for (let i = 0; i < position.count; i++) if (p.fromBufferAttribute(position, i).z < neck.z) {
      look.set(p, p.clone().sub(middle).normalize());
      behind++;
      bare += !look.intersectObject(coat).length;
    }
  }
  assert.ok(behind > 20 && bare < .02 * behind, `${bare} of ${behind} places of the strap are not under the collar`);
});

for (const file of bases.slice(0, 1)) test(file + ' cloth keeps its shape under a coat when it swings, and the coat is fitted to it again', async () => {
  registerWorkwear(library);
  const human = assembleHuman(await loadHuman(join(folder, file)), { hair: null, level: 'live', wardrobe: ['cable_sweater', 'chinos', 'lab_coat'] }), motion = createGarmentMotion(human);
  human.setPose(raised);
  motion.reset();
  motion.settle();
  fitWorkwear(human);
  for (const mesh of human.lod[0].filter(m => /^Garment_|lab_coat/.test(m.material.name))) for (const name of ['position', 'normal']) assert.ok(mesh.geometry.attributes[name].array.every(Number.isFinite), mesh.name + ' ' + name);
  // The cuffs of the coat reach the wrists of the raised arms.
  const cloth = human.lod[0].find(m => m.material.name === 'Accessory_lab_coat_cloth'), p = new Vector3(), hand = human.bones.hand_l.getWorldPosition(new Vector3());
  let near = 9;
  for (let i = 0; i < cloth.geometry.attributes.position.count; i++) near = Math.min(near, cloth.getVertexPosition(i, p).applyMatrix4(cloth.matrixWorld).distanceTo(hand));
  assert.ok(near < .08, 'the sleeve ends ' + near + ' m from the wrist');
  human.dispose();
});
