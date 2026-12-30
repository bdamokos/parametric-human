import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Matrix4, Triangle, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { evaluateSitToStandPose, planSitToStand } from 'parametric-human/solvers';
import { fitOrthotics, registerOrthotics } from 'parametric-human/accessories/orthotics';
import { placed } from './support/showing.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const folder = process.env.HUMAN_BASES;
const bases = folder ? (await readdir(folder)).filter(file => file.endsWith('_base.glb')) : [];
const id = 'ostomy_pouch';
const piece = (human, name) => human.lod[0].find(m => m.material.name === 'Accessory_' + id + '_' + name);
const skinOf = human => human.lod[0].find(m => m.material.name === 'Human_skin');
const styles = [{ id }, { id, side: 'r', style: 'drainable', fill: 1 }];
const sit = human => { human.setPose({}); evaluateSitToStandPose(human.skeleton, planSitToStand({ skeleton: human.skeleton }), 0); fitOrthotics(human); human.root.updateMatrixWorld(true); };

// The triangles of the skin round a point, also those that the clothes leave out.
function faces(mesh, centre) {
  const points = placed(mesh), { array } = mesh.geometry.userData.fullIndex ?? mesh.geometry.index, list = [];
  for (let k = 0; k < array.length; k += 3) {
    const face = new Triangle(...[0, 1, 2].map(j => new Vector3().fromArray(points, 3 * array[k + j])));
    if (face.a.distanceTo(centre) < .3) list.push(face);
  }
  return list;
}

// The corners of the triangles that are drawn.
function drawn(mesh) {
  const points = placed(mesh), { index, drawRange } = mesh.geometry, used = new Set(index.array.subarray(0, Math.min(index.count, drawRange.count)));
  return [...used].map(i => new Vector3().fromArray(points, 3 * i));
}

// The area in square centimetres of the bag that a viewer sees in front of the clothes over it, up to
// 30 mm off, at worst among views from the front, both sides and a little above. `through` leaves out
// what hangs together with the part above the waistband: it leans over the edge and comes through nothing.
// `over` counts all of it up to 10 mm off. Further off is the far side of the waistband, past the bag.
function seen(bag, clothes) {
  const step = .003, sheet = mesh => [placed(mesh), mesh.geometry.index.array.subarray(0, Math.min(mesh.geometry.index.count, mesh.geometry.drawRange.count))];
  const sheets = [bag, ...clothes].map(sheet);
  const worst = { over: 0, through: 0 };
  for (const yaw of [-70, -35, 0, 35, 70]) for (const pitch of [0, 20]) {
    const turn = new Matrix4().makeRotationX(pitch * Math.PI / 180).multiply(new Matrix4().makeRotationY(-yaw * Math.PI / 180)), p = new Vector3();
    const [under, ...over] = sheets.map(([points, index]) => {
      const near = new Map(), at = Float32Array.from(points);
      for (let i = 0; i < at.length; i += 3) p.fromArray(points, i).applyMatrix4(turn).toArray(at, i);
      for (let k = 0; k < index.length; k += 3) {
        const [a, b, c] = [0, 1, 2].map(j => 3 * index[k + j]), ax = at[a] / step, ay = at[a + 1] / step, bx = at[b] / step - ax, by = at[b + 1] / step - ay, cx = at[c] / step - ax, cy = at[c + 1] / step - ay, area = bx * cy - by * cx;
        if (Math.abs(area) < 1e-9) continue;
        for (let y = Math.ceil(ay + Math.min(0, by, cy)); y <= ay + Math.max(0, by, cy); y++) for (let x = Math.ceil(ax + Math.min(0, bx, cx)); x <= ax + Math.max(0, bx, cx); x++) {
          const s = ((x - ax) * cy - (y - ay) * cx) / area, t = (bx * (y - ay) - by * (x - ax)) / area, key = x * 65536 + y, depth = at[a + 2] + s * (at[b + 2] - at[a + 2]) + t * (at[c + 2] - at[a + 2]);
          if (s >= 0 && t >= 0 && s + t <= 1 && !(near.get(key) >= depth)) near.set(key, depth);
        }
      }
      return near;
    });
    const front = new Set(), open = [];
    let close = 0;
    for (const [key, depth] of under) { const out = depth - Math.max(...over.map(near => near.get(key) ?? -9)); if (out >= .03) open.push(key); else if (out > .0003) { front.add(key); if (out < .01) close++; } }
    const note = (kind, count) => { worst[kind] = Math.max(worst[kind], count * step * step * 1e4); };
    note('over', close);
    while (open.length) { const key = open.pop(); for (const next of [key - 1, key + 1, key - 65536, key + 65536]) if (front.delete(next)) open.push(next); }
    note('through', front.size);
  }
  return worst;
}

test('wrong sides, styles and amounts throw', () => {
  registerOrthotics();
  for (const wrong of [{ side: 'both' }, { side: 'left' }, { style: 'open' }, { fill: -.1 }, { fill: 1.1 }, { fill: NaN }, { fill: 'full' }]) {
    assert.throws(() => assembleHuman(syntheticHuman(), { level: 'crowd', accessories: [{ id, ...wrong }] }), RangeError, JSON.stringify(wrong));
  }
});

for (const file of bases) test(file + ' the barrier lies on the skin beside the navel on every build, standing and seated', async () => {
  registerOrthotics();
  const base = await loadHuman(join(folder, file)), wrong = [];
  for (const body of [{ build: 'lean' }, {}, { morphs: { weight: .65 }, bodyFat: { belly_fold: .5 } }]) for (const accessory of styles) {
    const human = assembleHuman(base, { hair: null, level: 'live', wardrobe: ['shoes'], accessories: [accessory], ...body });
    for (const pose of [() => human.setPose({}), () => sit(human)]) {
      pose();
      human.root.updateMatrixWorld(true);
      const nearest = new Vector3(), skin = faces(skinOf(human), human.bones.pelvis.getWorldPosition(new Vector3())), points = drawn(piece(human, 'barrier')), way = accessory.side === 'r' ? -1 : 1, label = JSON.stringify([body, accessory.side ?? 'l', pose.toString()]);
      const middle = points.reduce((sum, p) => sum.add(p), new Vector3()).divideScalar(points.length), pelvis = human.bones.pelvis.getWorldPosition(new Vector3());
      if (!(way * (middle.x - pelvis.x) > .045 && way * (middle.x - pelvis.x) < .09)) wrong.push('off its side ' + middle.x + label);
      // From every eighth corner to the surface of the skin.
      let far = 0;
      for (let k = 0; k < points.length; k += 8) far = Math.max(far, Math.min(...skin.map(face => face.closestPointToPoint(points[k], nearest).distanceTo(points[k]))));
      if (far > .004) wrong.push('off the skin by ' + (1000 * far).toFixed(1) + ' mm ' + label);
      // A thigh may well be in front of the bag of someone seated.
      const through = accessory === styles[0] && /setPose/.test(pose) ? seen(skinOf(human), [piece(human, 'cover')]).through : 0;
      if (through > .2) wrong.push('skin through the bag ' + through.toFixed(2) + ' cm² ' + label);
    }
    human.dispose();
  }
  assert.deepEqual(wrong, []);
});

for (const file of bases) test(file + ' a fuller bag stands further off and keeps its place', async () => {
  registerOrthotics();
  const base = await loadHuman(join(folder, file)), front = fill => {
    const human = assembleHuman(base, { hair: null, level: 'live', wardrobe: ['shoes'], accessories: [{ id, fill }] });
    human.root.updateMatrixWorld(true);
    const points = drawn(piece(human, 'cover')), most = [Math.max(...points.map(p => p.z)), Math.max(...points.map(p => p.y))];
    human.dispose();
    return most;
  }, [empty, half, full] = [0, .5, 1].map(front);
  assert.ok(half[0] > empty[0] + .002 && full[0] > half[0] + .002 && full[0] < empty[0] + .03, [empty, half, full].join(' '));
  assert.ok(Math.abs(full[1] - empty[1]) < .003, 'the top stays where it is');
});

for (const file of bases) test(file + ' the bag stays under a shirt and trousers and shows above a waistband', async () => {
  registerOrthotics();
  const base = await loadHuman(join(folder, file)), wrong = [];
  for (const wardrobe of [['basic_top', 'jeans'], ['oxford_shirt', 'chinos'], ['jeans']]) for (const accessory of styles) {
    const human = assembleHuman(base, { hair: null, level: 'live', wardrobe, accessories: [accessory] });
    const poses = { stood: () => human.setPose({}), bent: () => human.setPose({ joints: { hip_l: { raise: 55 }, knee_l: { flex: 80 } } }), sat: () => sit(human) };
    for (const [name, pose] of Object.entries(poses)) {
      pose();
      human.root.updateMatrixWorld(true);
      const clothes = human.lod[0].filter(m => /^Garment_(top|bottom)$/.test(m.material.name)), found = ['cover', 'barrier'].map(part => seen(piece(human, part), clothes));
      if (found.some(({ over, through }) => through > .2 || over > 2)) wrong.push([JSON.stringify(found), name, wardrobe.join('+'), accessory.style ?? 'closed'].join(' '));
      if (wardrobe.length === 1 && !drawn(piece(human, 'cover')).length) wrong.push('nothing shows over the waistband ' + name);
    }
    human.dispose();
  }
  assert.deepEqual(wrong, []);
});
