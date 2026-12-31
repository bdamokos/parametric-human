// The shirt that is sewn and simulated for each base and comes with it.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { describeFigure } from 'parametric-human/export';
import { parseGLB } from 'parametric-human/node';
import { createGarmentMotion } from 'parametric-human/solvers';
import { release } from './support/release.mjs';
import { insideOut, placed, showing } from './support/showing.mjs';

const families = ['female', 'male'], file = family => join(process.env.HUMAN_BASES ?? '', family + '_base.glb');
const options = { skip: !(process.env.HUMAN_BASES && families.every(family => existsSync(file(family)))) && 'needs the human bases' };
const loaded = {}, base = async family => loaded[family] ??= parseGLB(await readFile(file(family)));
const dress = async (family, recipe) => {
  const human = assembleHuman(await base(family), { family, level: 'live', wardrobe: ['oxford_shirt', 'chinos', 'derby'], ...recipe });
  release(human);
  return human;
};
// The largest difference between two lists of numbers.
const apart = (a, b) => a.length === b.length ? a.reduce((most, v, i) => Math.max(most, Math.abs(v - b[i])), 0) : Infinity;
const shirt = human => human.lod[0].find(mesh => mesh.userData.sewn);
const both = (name, value) => ({ [name + '_l']: value, [name + '_r']: value }), hang = both('shoulder', { abduct: 8 });
const seated = { seat: true, surfaceY: .45, joints: { ...both('hip', { raise: 84, abduct: 8 }), ...both('knee', { flex: 84 }) } };
const poses = {
  standing: {},
  hanging: { joints: hang },
  reaching: { joints: { ...both('shoulder', { raise: 80 }), ...both('elbow', { flex: 20 }) } },
  'elbow at 100': { joints: { ...hang, ...both('elbow', { flex: 100 }) } },
  'elbow at 135': { joints: { ...both('shoulder', { raise: 30, abduct: 10 }), ...both('elbow', { flex: 135 }) } },
  'arms up': { joints: both('shoulder', { abduct: 150 }) },
  walking: { joints: { ...hang, hip_l: { raise: 30 }, hip_r: { raise: -15 }, knee_r: { flex: 25 } } },
  seated,
};

test('a figure wears the shirt of its base where it has the look for it', options, async () => {
  for (const family of families) {
    const human = await dress(family);
    assert.ok(shirt(human), family);
    assert.ok(human.lod[1].includes(shirt(human)), 'one mesh serves both levels');
    assert.equal(human.lod[0].filter(mesh => mesh.material.name === 'Garment_top').length, 1, 'nothing of the tailored shirt is left');
  }
  for (const recipe of [{ level: 'crowd' }, { accessories: ['dress_watch'] }, { wardrobe: [{ id: 'oxford_shirt', buttoned: false }, 'chinos'] }, { wardrobe: ['oxford_shirt', 'blazer', 'chinos'] }]) {
    const human = await dress('female', recipe);
    assert.ok(!shirt(human) && human.lod[0].some(mesh => /^Garment_(top|outerwear)$/.test(mesh.material.name)), JSON.stringify(recipe));
  }
  // A page that hands over the scene alone gets the tailored shirt.
  const human = assembleHuman((await base('male')).scene, { family: 'male', level: 'live', wardrobe: ['oxford_shirt'] });
  release(human);
  assert.ok(!shirt(human));
});

test('the shirt takes the colours of the recipe', options, async () => {
  const human = await dress('male', { wardrobe: [{ id: 'oxford_shirt', color: '#803020' }, 'chinos'] }), { color } = shirt(human).geometry.attributes;
  const plain = shirt(await dress('male')).geometry.attributes.color, red = (list, i) => list.getX(i) > 2 * list.getZ(i);
  let dyed = 0, before = 0;
  for (let i = 0; i < color.count; i++) dyed += red(color, i), before += red(plain, i);
  assert.ok(dyed > .9 * color.count && before < .01 * color.count, dyed + ' and ' + before + ' of ' + color.count);
});

test('neither skin nor trousers come through the sewn shirt', options, async t => {
  // The sleeves of short thick arms go back a long way, to where the arm is thicker.
  const stout = { morphs: { weight: 1, body_fat_soft: 1 }, proportions: { upperarm: { length: .9, girth: 1.28 }, forearm: { length: .77, girth: 1.12 } } };
  for (const [who, family, recipe, tried] of [...families.map(family => [family, family, {}, Object.keys(poses)]), ['short thick arms', 'female', stout, ['standing', 'walking']]]) {
    const human = await dress(family, recipe), cloth = shirt(human), body = human.lod[0].filter(mesh => /^(Human_skin|Garment_bottom)$/.test(mesh.material.name));
    // Left arm, right arm, or trunk and legs. The inside of a turned edge lies
    // behind the arm that comes out of it.
    const inside = new Set(), { index } = cloth.geometry;
    for (const { name, start, count } of (await base(family)).scenes.find(({ name }) => name === 'clothes').getObjectByName('shirt').userData.parts) {
      if (name === 'rim' || name === 'band') for (let k = start; k < start + count; k++) inside.add(index.getX(k));
    }
    const part = human.skeleton.bones.map(({ name }) => /^(hand|thumb|index|middle|ring|pinky)_/.test(name) ? 0 : /^(upper|lower)arm/.test(name) ? name.endsWith('_l') ? 1 : 2 : 3), known = new Map();
    const parts = (mesh, i) => {
      if (mesh === cloth && inside.has(i)) return 0;
      const { skinIndex, skinWeight } = mesh.geometry.attributes, list = known.get(mesh) ?? known.set(mesh, new Int8Array(skinIndex.count).fill(-1)).get(mesh);
      if (list[i] < 0) list[i] = part[skinIndex.getComponent(i, [0, 1, 2, 3].reduce((most, k) => skinWeight.getComponent(i, k) > skinWeight.getComponent(i, most) ? k : most))];
      return list[i];
    };
    for (const name of tried) {
      human.setPose(poses[name]);
      const area = showing(cloth, body, parts);
      t.diagnostic(`${who} ${name}: ${area.toFixed(2)} cm2`);
      assert.ok(area < 1, `${who} ${name}: ${area.toFixed(2)} cm2 come through`);
    }
  }
});

test('a pose gives one shape of the shirt, whatever came before', options, async () => {
  const [one, other] = [await dress('female'), await dress('female')], at = human => shirt(human).geometry.attributes.position.array.slice(), names = ['reaching', 'seated', 'elbow at 135'];
  const first = names.map(name => (one.setPose(poses[name]), at(one)));
  for (const [k, name] of [...names.entries()].reverse()) {
    other.setPose(poses['arms up']);
    other.setPose(poses[name]);
    assert.equal(apart(at(other), first[k]), 0, name);
  }
  // And so does motion once it has settled.
  const motion = createGarmentMotion(one);
  one.setPose(poses.reaching);
  motion.settle();
  const settled = at(one);
  one.setPose(seated);
  motion.step(1 / 60);
  one.setPose(poses.reaching);
  motion.settle();
  assert.equal(apart(at(one), settled), 0, 'in motion');
  motion.dispose();
});

test('the shirt moves without a jump', options, async t => {
  const ways = {
    'raising an arm': s => ({ joints: { ...hang, shoulder_l: { raise: 150 * s, abduct: 8 } } }),
    'bending an elbow': s => ({ joints: { ...hang, elbow_l: { flex: 135 * s } } }),
    'lifting an arm sideways': s => ({ joints: { ...hang, shoulder_l: { abduct: 8 + 140 * s } } }),
    'sitting down': s => ({ joints: { ...hang, ...both('hip', { raise: 84 * s, abduct: 8 * s }), ...both('knee', { flex: 84 * s }) } }),
  };
  const human = await dress('male'), cloth = shirt(human), steps = 50;
  for (const [name, way] of Object.entries(ways)) {
    let [before, last] = [], worst = 0;
    for (let k = 0; k <= steps; k++) {
      human.setPose(way(k / steps));
      const now = placed(cloth);
      if (before) for (let i = 0; i < now.length; i += 3) worst = Math.max(worst, Math.hypot(...[0, 1, 2].map(a => now[i + a] - 2 * last[i + a] + before[i + a])));
      [before, last] = [last, now];
    }
    t.diagnostic(`${name}: ${(1000 * worst).toFixed(1)} mm`);
    assert.ok(worst < .012, `${name}: a stitch jumps by ${(1000 * worst).toFixed(1)} mm`);
  }
});

test('someone seated sits on the tail of the shirt', options, async () => {
  for (const family of families) {
    const human = await dress(family), trousers = human.lod[0].find(mesh => mesh.material.name === 'Garment_bottom'), hip = human.bones.pelvis;
    human.setPose(seated);
    const { z } = hip.getWorldPosition(new Vector3()), low = points => {
      let lowest = Infinity;
      for (let i = 0; i < points.length; i += 3) if (points[i + 2] < z + .1) lowest = Math.min(lowest, points[i + 1]);
      return lowest;
    };
    const seat = low(placed(trousers)), past = seat - low(placed(shirt(human)));
    assert.ok(Math.abs(seat - seated.surfaceY) < .002, `${family}: sits at ${seat.toFixed(3)} m`);
    assert.ok(past < .004, `${family}: the tail reaches ${(1000 * past).toFixed(0)} mm into the seat`);
  }
});

test('the front of the shirt lies on a lap without a crease that folds under', options, async () => {
  for (const family of families) {
    const human = await dress(family), standing = Float32Array.from(placed(shirt(human))), hip = human.bones.pelvis.getWorldPosition(new Vector3());
    human.setPose(seated);
    const points = placed(shirt(human)), rows = [];
    for (let i = 0; i < points.length; i += 3) if (Math.abs(standing[i]) < .1 && standing[i + 2] > hip.z + .06 && standing[i + 1] < hip.y + .02) (rows[Math.floor((hip.y + .02 - standing[i + 1]) / .015)] ??= []).push(points[i + 2]);
    const far = rows.filter(row => row?.length > 40).map(row => row.reduce((a, b) => a + b) / row.length);
    assert.ok(far.length > 5 && far.every((z, i) => !i || z > far[i - 1] + .001), `${family}: ${far.map(z => z.toFixed(3))}`);
  }
});

// The trunk used to push the front down through the thighs, and it came out again in the
// wrong order: 16 to 158 cm2 of it. The inside of the hem over a gap between the thighs may show.
test('the front of the shirt does not turn its inside out as the trunk comes down on the lap', options, async t => {
  const lean = (raise, by) => ({ ...seated, joints: { ...both('hip', { raise, abduct: 7 }), ...both('knee', { flex: raise + 2 }), ...both('shoulder', { abduct: 14, raise: 18 }), ...both('elbow', { flex: 45 }), spine: { lean: by } } });
  for (const family of families) {
    const human = await dress(family), cloth = shirt(human), rest = cloth.geometry.attributes.position.array.slice(), hips = human.bones.pelvis.getWorldPosition(new Vector3()).y, areas = {};
    for (const [name, pose] of Object.entries({ upright: lean(88, 0), leaning: lean(88, 30), 'knees up': lean(105, 0), 'knees up, leaning': lean(105, 20) })) {
      human.setPose(pose);
      human.root.updateMatrixWorld(true);
      areas[name] = insideOut(cloth, human.lod[0].filter(mesh => mesh.visible), 25, i => rest[3 * i + 2] > 0 && Math.abs(rest[3 * i]) < .2 && Math.abs(rest[3 * i + 1] - hips) < .3);
      t.diagnostic(`${family} ${name}: ${areas[name].toFixed(1)} cm2`);
    }
    for (const [name, area] of Object.entries(areas)) assert.ok(area < 5, `${family} ${name}: ${area.toFixed(1)} cm2 of the inside shows`);
  }
});

test('the bases carry little more than the cloth, apart from the figure', options, async () => {
  for (const family of families) {
    const raw = await readFile(file(family)), document = JSON.parse(raw.subarray(20, 20 + raw.readUInt32LE(12))), scene = document.scenes.find(({ name }) => name === 'clothes');
    assert.notEqual(document.scenes[document.scene ?? 0], scene, 'a viewer shows the figure without them');
    let bytes = 0;
    for (const node of scene.nodes) for (const { attributes, indices } of document.meshes[document.nodes[node].mesh].primitives) {
      for (const accessor of [...Object.values(attributes), indices]) bytes += document.bufferViews[document.accessors[accessor].bufferView].byteLength;
    }
    assert.ok(bytes < 1.5e6 * scene.nodes.length, family + ' ' + bytes);
  }
});

test('the shirt leaves whole for rendering offline', options, async () => {
  const human = await dress('male');
  human.setPose(poses['elbow at 100']);
  const cloth = shirt(human), points = placed(cloth), { meshes, skipped } = describeFigure(human), sent = meshes.find(mesh => mesh.garment === cloth.userData.garment && mesh.position.length === points.length);
  assert.deepEqual(skipped, []);
  assert.ok(sent.position.every((v, i) => Math.abs(v - points[i]) < 1e-5));
  // Its rest is the shirt as it hung when it was sewn, whatever the pose. Only the
  // sleeves were drawn back from the hands, by up to 3 cm.
  const { position, _edge: edge } = (await base('male')).scenes.find(({ name }) => name === 'clothes').getObjectByName('shirt').geometry.attributes;
  const trunk = list => list.filter((_, k) => edge.getW(Math.floor(k / 3)) < 0);
  assert.ok(trunk(position.array).length > .5 * position.array.length);
  assert.equal(apart(trunk(sent.rest), trunk(position.array)), 0);
  assert.ok(apart(sent.rest, position.array) < .03);
});
