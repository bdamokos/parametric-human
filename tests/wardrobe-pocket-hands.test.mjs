import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createGarmentMotion, createPocketHands, evaluateLocomotionPose, planFootsteps } from 'parametric-human/solvers';
import { motionStates } from '../src/shared/cloth.mjs';
import { pocketCloth, pocketsOf } from '../src/shared/pocket-cloth.mjs';
import { eachFace } from './support/clearance.mjs';
import { release } from './support/release.mjs';

const folder = process.env.HUMAN_BASES;
const base = family => loadHuman(join(folder, family + '_base.glb'));
const dress = async (family, wardrobe, level = 'live') => {
  const figure = assembleHuman(await base(family), { family, level, wardrobe: [...wardrobe, 'court_sneaker'] });
  release(figure);
  return figure;
};
const clothes = figure => figure.lod.flat().filter(mesh => mesh.material.name.startsWith('Garment_') && !mesh.name.startsWith('Pocket_'));
const cast = figure => clothes(figure).flatMap(({ geometry: { attributes, index } }) =>
  [attributes.position.array.slice(), attributes.normal.array.slice(), index?.array.slice()]);
// Compare long arrays without printing them.
function same(figure, before, label) {
  cast(figure).forEach((array, i) => {
    assert.equal(array?.length, before[i]?.length, label + ': another number of stitches in array ' + i);
    assert.equal(array ? array.findIndex((v, k) => v !== before[i][k]) : -1, -1, label + ': array ' + i + ' differs');
  });
}

// How far the fingers and knuckles come through the cloth of the pocket, seen
// along the back of the hand. Skin with no cloth over it counts as out.
function outside(figure, side, level, depth = 1) {
  figure.root.updateMatrixWorld(true);
  const s = side[0], at = name => figure.bones[name + '_' + s].getWorldPosition(new Vector3());
  const along = at('middle_01').sub(at('hand')), length = along.length();
  along.normalize();
  const out = at('index_01').sub(at('pinky_01')).cross(along).multiplyScalar(s === 'l' ? 1 : -1).normalize(), across = along.clone().cross(out);
  const flat = p => [p.dot(across), p.dot(along), p.dot(out)], cell = .01, bins = new Map();
  const patch = figure.lod[level].find(mesh => mesh.name.startsWith('Pocket_') && /_(both|[lr])$/.exec(mesh.name)[1][0].replace('b', s) === s);
  assert.ok(patch, 'no open pocket on the ' + side);
  eachFace(patch, face => {
    const f = face.map(flat), [u, v] = [0, 1].map(a => f.map(p => Math.floor(p[a] / cell)));
    for (let i = Math.min(...u); i <= Math.max(...u); i++) for (let j = Math.min(...v); j <= Math.max(...v); j++) {
      const key = i + '_' + j;
      bins.set(key, [...bins.get(key) ?? [], f]);
    }
  });
  const skin = figure.lod[level].find(mesh => mesh.material.name === 'Human_skin'), { skinIndex, skinWeight, position } = skin.geometry.attributes;
  const digits = skin.skeleton.bones.map(bone => /^(index|middle|ring|pinky)_/.test(bone.name) && bone.name.endsWith('_' + s));
  const used = new Set(skin.geometry.index.array), root = at('hand').dot(along), p = new Vector3();
  let worst = -Infinity, seen = 0;
  for (let i = 0; i < position.count; i++) {
    if (!used.has(i) || ![0, 1, 2, 3].some(k => digits[skinIndex.getComponent(i, k)] && skinWeight.getComponent(i, k) > .3)) continue;
    const [x, y, z] = flat(skin.getVertexPosition(i, p).applyMatrix4(skin.matrixWorld));
    // The knuckles can stand in the mouth, and above it on the way in.
    if (y < root + (.8 + 2.6 * (1 - depth)) * length) continue;
    let top = -Infinity;
    for (const [a, b, c] of bins.get(Math.floor(x / cell) + '_' + Math.floor(y / cell)) ?? []) {
      const bu = b[0] - a[0], bv = b[1] - a[1], cu = c[0] - a[0], cv = c[1] - a[1], det = bu * cv - cu * bv;
      if (Math.abs(det) < 1e-13) continue;
      const v = ((x - a[0]) * cv - cu * (y - a[1])) / det, w = (bu * (y - a[1]) - (x - a[0]) * bv) / det;
      if (v >= -1e-3 && w >= -1e-3 && v + w <= 1.001) top = Math.max(top, a[2] + v * (b[2] - a[2]) + w * (c[2] - a[2]));
    }
    seen++;
    worst = Math.max(worst, z - top);
  }
  assert.ok(seen > 40, 'only ' + seen + ' points of the fingers found');
  return worst;
}

// The side seam is a ridge narrower than the finer piece of a pocket. With no
// column on it, the ridge broke up into dashes as soon as a hand went in. The
// pattern of the cloth runs up to the seam from both sides and is largest there.
function seamKept(figure, level) {
  const shell = figure.lod[level].find(mesh => mesh.geometry.userData.sewnIndex), patches = figure.lod[level].filter(mesh => mesh.name.startsWith('Pocket_front'));
  const { attributes: { uv }, index, userData } = shell.geometry, left = new Set(index.array), under = [...new Set(userData.sewnIndex.array)].filter(i => !left.has(i));
  const ridge = Math.max(...under.map(i => uv.getX(i))), gone = under.filter(i => uv.getX(i) > ridge - 1e-4);
  assert.ok(gone.length > 20, 'only ' + gone.length + ' stitches of the side seams are under the finer pieces');
  const kept = patches.flatMap(({ geometry: { attributes: { uv } } }) => Array.from({ length: uv.count }, (_, i) => [uv.getX(i), uv.getY(i)])).filter(([u]) => u > ridge - 1e-2).map(([, v]) => v);
  return gone.filter(i => !kept.some(v => Math.abs(v - uv.getY(i)) < .1)).length;
}

test('hands stay under the cloth of their pockets, standing and at the ends of a stride', { skip: !folder }, async t => {
  // Close denim over a walking thigh, and one pouch for two hands across the
  // seam at the waist.
  for (const [family, ...wardrobe] of [['female', 'western_shirt', 'jeans'], ['male', 'hoodie', 'jeans']]) {
    const figure = await dress(family, wardrobe), hands = createPocketHands(figure, { left: 'auto', right: 'auto' });
    const plan = planFootsteps({ skeleton: figure.skeleton, targetPos: { x: 0, z: 4 } });
    for (const level of [0, 1]) {
      figure.setLOD(level);
      // Nearly in, all the way in, and one end of a stride each.
      for (const [depth, time] of level ? [[1, null], [1, 1.6]] : [[.8, null], [1, null], [1, 1.05]]) {
        hands.set({ left: { depth }, right: { depth } });
        if (time === null) figure.setPose({}); else evaluateLocomotionPose(figure.skeleton, plan, time);
        hands.apply();
        if (family === 'female') assert.equal(seamKept(figure, level), 0, 'stitches of the side seam missing at level ' + level);
        for (const side of ['left', 'right']) {
          const gap = outside(figure, side, level, depth);
          assert.ok(gap < 0, `${wardrobe[0]} on ${family}, ${side} hand at ${time ?? 'rest'}, depth ${depth}, level ${level}: skin ${(1000 * gap).toFixed(1)} mm out`);
        }
      }
    }
  }
});

for (const family of ['female', 'male']) test(`both hands can slide past the middle knuckles into the hoodie pouch on the ${family} base`, { skip: !folder }, async t => {
  const figure = await dress(family, ['hoodie', 'jeans']), p = new Vector3();
  const pouch = pocketsOf(figure).find(p => p.level === 0 && p.name === 'pouch');
  const cloth = pocketCloth(figure, pouch, motionStates.get(figure).layers.cut);
  t.after(() => cloth.dispose());
  const hands = createPocketHands(figure);
  for (const thumb of ['out', 'in']) {
    figure.setPose({});
    hands.set({ left: { pocket: 'pouch', thumb }, right: { pocket: 'pouch', thumb } }).apply();
    for (const side of ['left', 'right']) for (const digit of ['index', 'middle']) {
      figure.bones[digit + '_02_' + side[0]].getWorldPosition(p);
      const [x, y] = cloth.chart.to(p.x, p.y, p.z, [0, 0, 0]), { d, along } = cloth.line.near(x, y);
      assert.ok(d < -.02 && along > 0 && along < cloth.line.length, `${side} ${digit} with thumb ${thumb}: ${(-1000 * d).toFixed(1)} mm inside the rim`);
    }
  }
});

test('taking the hands out leaves the clothes as they were, and a pose looks the same however it was reached', { skip: !folder }, async () => {
  const figure = await dress('male', ['western_shirt', 'blazer', 'jeans']), motion = createGarmentMotion(figure);
  figure.setPose({});
  const still = cast(figure), pose = { joints: { hip_l: { raise: 24 }, knee_l: { flex: 12 } } };
  const hands = createPocketHands(figure, { left: 'front', right: 'side' });
  figure.setPose(pose);
  hands.apply();
  const inside = cast(figure), arm = figure.bones.upperarm_l.quaternion.toArray();
  // That read both levels, and only one is on display.
  assert.deepEqual(figure.lod.map(level => level.filter(mesh => mesh.visible && mesh.name.startsWith('Pocket_')).length), [2, 0], 'pieces of both levels show');
  assert.ok(inside.some((array, i) => array?.some((v, k) => Math.abs(v - still[i][k]) > .03)), 'the front of the jacket has not moved');
  figure.setPose({});
  same(figure, still, 'after setPose');
  hands.apply();
  motion.settle();
  figure.setPose(pose);
  hands.apply();
  same(figure, inside, 'the pose reached another way');
  assert.deepEqual(figure.bones.upperarm_l.quaternion.toArray(), arm);
  hands.set({ left: null, right: null }).apply();
  figure.setPose({});
  same(figure, still, 'after both hands came out');
  hands.dispose();
  assert.ok(!figure.root.children.some(child => child.name.startsWith('Pocket_')), 'a piece of the pocket stayed behind');
});

test('clothes without a pocket in reach say so', { skip: !folder }, async () => {
  const track = await dress('female', ['breton', 'track_shorts'], 'crowd');
  assert.throws(() => createPocketHands(track, { left: 'auto' }), /no pocket for the left hand/);
  // Nobody gets under a buttoned coat to the trousers.
  const coat = await dress('male', ['western_shirt', 'peacoat', 'jeans'], 'crowd'), hands = createPocketHands(coat);
  assert.throws(() => hands.set({ right: 'front' }), /No pocket front on the right.*side/);
  assert.throws(() => hands.set({ right: { depth: 1.2 } }), /depth from 0 to 1/);
});
