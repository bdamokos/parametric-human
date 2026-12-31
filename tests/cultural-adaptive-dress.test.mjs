// The robe, the tunic with its trousers, the front-opening jacket and the two caps,
// on lean, average and broad bodies, in the poses they are worn in.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Box3, Ray, Vector3 } from 'three';
import { assembleHuman, library } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { registerHeadwraps } from 'parametric-human/accessories/headwear';
import { walking } from 'parametric-human/export/formats';
import { createAid, moveAid } from 'parametric-human/props/aids';
import { evaluatePropel, planPropel, planSitting } from 'parametric-human/solvers';
import { createGarmentMotion } from 'parametric-human/solvers/garment-motion';
import { registerAdaptive } from 'parametric-human/wardrobe/adaptive';
import { cultural, registerCultural } from 'parametric-human/wardrobe/cultural';
import { planLounging } from '../src/solvers/lounging.mjs';
import { enableSeatedFolds } from '../src/wardrobe/seated-folds.mjs';
import { crossingTest, eachFace } from './support/clearance.mjs';
import { cover } from './support/cover.mjs';
import { eye } from './support/eye.mjs';
import { release } from './support/release.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

for (const id of Object.keys(cultural)) assert.ok(!library.wardrobe.has(id), id + ' is registered on demand');
registerCultural();
registerAdaptive();
registerHeadwraps();

const folder = process.env.HUMAN_BASES, on = { skip: !folder };
const outfits = {
  thobe: ['thobe', 'derby'], kurta: ['kurta', 'shalwar', 'derby'],
  jacket: ['oxford_shirt', 'easy_jacket', 'seated_trousers', 'derby'], 'jacket over a tee': ['basic_top', 'easy_jacket', 'jeans', 'derby'],
};
const builds = { lean: { build: 'lean' }, average: {}, broad: { build: 'broad' }, soft: { build: 'soft' } };
const both = (name, value) => ({ [name + '_l']: value, [name + '_r']: value });
const arms = { 'arms up': { joints: both('shoulder', { raise: 150 }) }, 'arms out': { joints: { ...both('shoulder', { abduct: 90 }) } },
  'one arm forward': { joints: { shoulder_l: { raise: 85, abduct: 10 }, elbow_l: { flex: 25 }, shoulder_r: { abduct: 12 } } } };
// The robe and the tunic hang furthest from a thin body and lie closest on a wide one.
const fixed = [{ outfit: 'thobe', build: 'lean' }, { outfit: 'kurta', build: 'broad' }, { outfit: 'jacket', build: 'soft', cut: undefined }];
const clothes = /^Garment_(top|bottom|outerwear)$/;

// Hands and wrists rest on the lap and brush past a skirt. What the clothes cover is the rest.
const covered = (human, seated) => {
  const rests = seated ? /^(lowerarm|hand|thumb|index|middle|ring|pinky)/ : /^(hand|thumb|index|middle|ring|pinky)/;
  const hands = human.skeleton.bones.map(b => rests.test(b.name));
  return ({ geometry: { attributes: { skinIndex, skinWeight } } }, ids) => !ids.some(i => {
    let share = 0;
    for (let j = 0; j < 4; j++) if (hands[skinIndex.getComponent(i, j)]) share += skinWeight.getComponent(i, j);
    return share > .05;
  });
};

// Skin that comes through a sleeve, a side seam, a collar or a lap is the fault
// that people see first. Each outfit meets every pose, the builds take turns.
for (const family of ['female', 'male']) test('no skin comes through the robe, the tunic or the jacket: ' + family, on, async t => {
  const base = await loadHuman(join(folder, family + '_base.glb')), chair = createAid('wheelchair'), faults = [];
  t.after(() => chair.dispose?.());
  for (const { outfit, build, cut } of cover({ outfit: Object.keys(outfits), build: Object.keys(builds), cut: [undefined, 'fitted'] }, { fixed })) {
    const wardrobe = outfits[outfit].map((id, i) => !i && cut ? { id, cut } : id);
    const human = assembleHuman(base, { ...builds[build], wardrobe }), motion = createGarmentMotion(human);
    const check = (pose, lod = 0) => {
      motion.settle();
      human.setLOD(lod);
      human.root.updateMatrixWorld(true);
      const shown = human.lod[lod].filter(m => m.visible), cloth = shown.filter(m => clothes.test(m.material.name));
      assert.ok(cloth.length >= 2, outfit + ' is worn');
      const hit = crossingTest(shown.filter(m => m.material.name === 'Human_skin'), covered(human, pose === 'seated'))(cloth);
      if (hit) faults.push([family, build, cut ?? '', outfit, pose, 'LOD' + lod, 'at', hit.point.toArray().map(v => v.toFixed(3)).join(' ')].join(' '));
      human.setLOD(0);
    };
    human.setPose({ surfaceY: 0 });
    for (const lod of [0, 1]) check('standing', lod);
    for (const [name, pose] of Object.entries(arms)) { human.setPose(pose); check(name); }
    const walk = walking(human);
    walk.begin();
    for (const phase of [.05, .55]) { walk.pose(phase * walk.duration); check('walking ' + phase); }
    human.setPose(planSitting(human, { seat: .43, legs: 'even', seed: 4, hands: 'thighs' }).pose);
    check('seated');
    const plan = planPropel({ rider: human, chair: 'wheelchair', route: [[0, 0], [0, 4]] });
    for (const time of [0, 1]) { moveAid(chair, evaluatePropel(human, plan, time).thing); check('wheelchair ' + time); }
    motion.dispose();
    human.dispose();
  }
  assert.deepEqual(faults, []);
});

// How much of the hands lies more than 15 mm below the cloth of the lap.
function below(human) {
  const hand = human.skeleton.bones.map(b => /^(hand|thumb|index|middle|ring|pinky)/.test(b.name)), arm = human.skeleton.bones.map((b, i) => hand[i] || /^(clavicle|scapula|upperarm|lowerarm)/.test(b.name));
  const share = ({ geometry: { attributes: { skinIndex, skinWeight } } }, i, on) => [0, 1, 2, 3].reduce((sum, j) => sum + on[skinIndex.getComponent(i, j)] * skinWeight.getComponent(i, j), 0);
  const points = [], cells = new Map(), cell = x => Math.floor(x / .02), shown = human.lod[0].filter(m => m.isSkinnedMesh && m.visible), normal = new Vector3(), edge = new Vector3();
  for (const mesh of shown) {
    if (mesh.material.name === 'Human_skin') for (let i = 0; i < mesh.geometry.attributes.position.count; i++) if (share(mesh, i, hand) > .9) points.push(mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld));
    if (clothes.test(mesh.material.name)) eachFace(mesh, (face, { min, max }, ids) => {
      const [a, b, c] = face;
      if (normal.subVectors(b, a).cross(edge.subVectors(c, a)).normalize().y < .5 || ids.some(i => share(mesh, i, arm) > .1)) return;
      for (let x = cell(min.x); x <= cell(max.x); x++) for (let z = cell(min.z); z <= cell(max.z); z++) cells.set(x + ' ' + z, [...cells.get(x + ' ' + z) ?? [], face]);
    });
  }
  const ray = new Ray(new Vector3(), new Vector3(0, 1, 0)), hit = new Vector3();
  assert.ok(points.length > 100, 'the hands are bare');
  return points.filter(p => {
    ray.origin.copy(p).y += .015;
    return cells.get(cell(p.x) + ' ' + cell(p.z))?.some(face => ray.intersectTriangle(...face, false, hit) && hit.y - p.y < .15);
  }).length / points.length;
}

// Hands that went between the knees passed through the robe and the tunic, and folded
// hands sank into the tunic, which lies higher over the lap than it was cut. A thumb may
// go under the fold at the waist.
for (const family of ['female', 'male']) test('hands lie on the lap of the robe and the tunic: ' + family, on, async () => {
  const base = await loadHuman(join(folder, family + '_base.glb')), faults = [];
  for (const outfit of ['thobe', 'kurta']) {
    const human = assembleHuman(base, { wardrobe: outfits[outfit] }), motion = createGarmentMotion(human);
    for (let seed = 0; seed < 12; seed++) {
      const { pose, hands, legs } = planSitting(human, { seat: .45, seed });
      human.setPose(pose);
      motion.settle();
      human.root.updateMatrixWorld(true);
      const share = below(human);
      if (share > .15) faults.push(`${outfit} ${seed}: ${hands}, ${legs}, ${Math.round(100 * share)}% of the hands`);
    }
    motion.dispose();
    human.dispose();
  }
  assert.deepEqual(faults, []);
});

test('an ankle on the other knee opens a robe and not a tunic over trousers', () => {
  const [thobe, kurta] = ['thobe', 'kurta'].map(outfit => assembleHuman(syntheticHuman(), { wardrobe: outfits[outfit] })), legs = 'ankle_over_knee';
  for (const plan of [planSitting, planLounging]) {
    assert.throws(() => plan(thobe, { legs }), /skirt/);
    assert.equal(plan(kurta, { legs }).legs, legs);
  }
  for (const human of [thobe, kurta]) human.dispose();
});

// A cap that is cut too small lets the scalp or the ears through, or the hair
// pressed under it. A kippah lies on the hair and hides only what is beneath it.
for (const family of ['female', 'male']) test('the caps hold the hair and clear the head when it turns: ' + family, on, async () => {
  const base = await loadHuman(join(folder, family + '_base.glb')), faults = [];
  const heads = { average: {}, narrow: { morphs: { face_narrow: 1 } }, soft: { build: 'soft', morphs: { face_soft: 1 } }, lean: { build: 'lean' } };
  const caps = { knitted: { id: 'kippah' }, velvet: { id: 'kippah', style: 'velvet' }, kufi: { id: 'kufi' } };
  for (const { cap, head, hair } of cover({ cap: Object.keys(caps), head: Object.keys(heads), hair: ['none', 'short', 'long', 'bun'] }, { pairs: [['cap', 'hair']] })) {
    const human = assembleHuman(base, { ...heads[head], wardrobe: ['kurta', 'shalwar'], hair: hair === 'none' ? undefined : hair, accessories: [caps[cap]] });
    for (const lod of [0, 1]) for (const [pose, joints] of Object.entries({ ahead: {}, left: { head: { yaw: 55 } }, right: { head: { yaw: -55 } }, down: { head: { pitch: 28 } }, up: { head: { pitch: -28 } } })) {
      human.setPose({ joints });
      human.setLOD(lod);
      human.root.updateMatrixWorld(true);
      const shown = human.lod[lod].filter(m => m.visible), worn = shown.filter(m => /^Accessory_(kippah|kufi)_/.test(m.material.name));
      assert.ok(worn.length, cap + ' is worn');
      const hit = crossingTest(worn)(shown.filter(m => m.material.name === 'Human_skin' || clothes.test(m.material.name)));
      if (hit) faults.push([family, head, cap, hair, pose, 'LOD' + lod, hit.meshB?.name ?? '', hit.point.toArray().map(v => v.toFixed(3)).join(' ')].join(' '));
    }
    human.dispose();
  }
  assert.deepEqual(faults, []);
});

// Where the pieces end on the synthetic figure. A robe that stops at the calf,
// or a jacket long enough to be sat on, would be another garment.
test('the robe reaches the ankles, the tunic the knees and the jacket stays off the seat', () => {
  const low = (wardrobe, slot) => {
    const human = assembleHuman(syntheticHuman(), { wardrobe });
    release(human);
    human.root.updateMatrixWorld(true);
    const box = new Box3(), at = bone => human.bones[bone].getWorldPosition(new Vector3()).y;
    for (const m of human.lod[0].filter(m => m.material.name === 'Garment_' + slot)) box.expandByObject(m, true);
    return { y: box.min.y, hip: at('thigh_l'), knee: at('calf_l'), ankle: at('foot_l') };
  };
  const robe = low(['thobe'], 'bottom'), tunic = low(['kurta', 'shalwar'], 'top'), jacket = low(['basic_top', 'easy_jacket', 'seated_trousers'], 'outerwear');
  assert.ok(robe.y < robe.ankle + .12 && robe.y > .02, 'robe ' + robe.y);
  assert.ok(tunic.y < tunic.hip - .22 && tunic.y > tunic.knee - .08, 'tunic ' + tunic.y);
  assert.ok(jacket.y > jacket.hip - .10 && jacket.y < jacket.hip + .10, 'jacket ' + jacket.y);
});

// A recipe that asks for a colour must not get the default one.
test('the new pieces take the colours of the recipe', () => {
  const color = '#ff0000', human = assembleHuman(syntheticHuman(), { level: 'crowd', wardrobe: [{ id: 'kurta', color }, { id: 'shalwar', color }, { id: 'easy_jacket', color }], accessories: [{ id: 'kufi', color }] });
  release(human);
  for (const name of ['Garment_bottom', 'Garment_outerwear', 'Accessory_kufi_']) {
    const { color: dye } = human.lod[0].find(m => m.material.name.startsWith(name)).geometry.attributes;
    assert.ok(dye.getX(0) > .4 && dye.getY(0) < .1, name);
  }
});

// The loose cloth under the raised hip is drawn down to the seat. The tunic did not know of it, and a pale spot came out at its side.
test('a tunic keeps loose trousers in at the hip that crossed legs raise', on, async () => {
  enableSeatedFolds();
  const step = .004, figure = assembleHuman(await loadHuman(join(folder, 'female_base.glb')), { level: 'live', wardrobe: ['kurta', 'shalwar'] }), motion = createGarmentMotion(figure);
  const of = name => figure.lod[0].filter(mesh => [mesh.material].flat().some(material => material.name === name)), tops = of('Garment_top'), bottoms = of('Garment_bottom');
  const cut = new Map(bottoms.map(mesh => [mesh, mesh.geometry.attributes.position.array.slice()])), { skeleton, bones } = figure, hip = skeleton.boneInverses[skeleton.bones.indexOf(bones.thigh_l)].clone().invert().elements[13];
  for (const [cross, side] of [['left', 1], ['right', -1]]) {
    figure.setPose(planSitting(figure, { seed: 4, seat: .45, legs: 'knee_over_knee', cross, hands: 'thighs' }).pose);
    motion.reset();
    motion.settle();
    figure.root.updateMatrixWorld(true);
    const seen = [...eye([...tops, ...bottoms], [side, .05, 0], { step }).values()].filter(({ mesh, id, outer }) => outer && cut.get(mesh)?.[3 * id + 1] > hip - .08);
    const spot = Math.round(seen.length * step ** 2 * 1e6);
    assert.ok(spot <= 100, `${cross} leg on top: ${spot} mm2 of trousers through the tunic at the hip`);
  }
  motion.dispose();
  figure.dispose();
});
