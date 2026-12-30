// People on the floor: what bears weight touches it and stays there, nothing goes
// below it, joints bend no further than people's do, and clothes come along.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Line3, Matrix4, Quaternion, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { FLOOR_LIMITS, FLOOR_POSTURES, KNEEL_TASKS, createFloorPosture, floorToStand, standToFloor } from 'parametric-human/solvers/floor-postures';
import { release } from './support/release.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const DEG = 180 / Math.PI, p = new Vector3(), q = new Vector3();
const at = (human, name) => human.bones[name].getWorldPosition(new Vector3());
const joints = human => ['pelvis', 'head', 'hand_l', 'hand_r', 'calf_l', 'calf_r', 'ball_l', 'ball_r'].map(name => at(human, name));
const apart = (a, b) => Math.max(...a.map((q, i) => q.distanceTo(b[i])));
const plain = assembleHuman(syntheticHuman());

function eachPoint(human, visit) {
  human.root.updateMatrixWorld(true);
  for (const mesh of human.lod[0]) {
    const { name } = mesh.material;
    if (!/^(Human_skin|Garment_)/.test(name)) continue;
    const { skinIndex } = mesh.geometry.attributes;
    for (const i of new Set(mesh.geometry.index.array)) visit(mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld), name, mesh.skeleton.bones[skinIndex.getX(i)].name, mesh.uuid + i);
  }
}
function within(feet, label) {
  for (const [side, foot] of Object.entries(feet)) for (const [joint, most] of Object.entries(FLOOR_LIMITS))
    assert.ok(foot[joint] * DEG < most, `${label}: ${joint} of the ${side} leg is ${foot[joint] * DEG}°`);
}

// How far a shin leans over its foot, measured on the joints: towards the toes
// and to the outside, in degrees.
const restAxes = new WeakMap();
function ankles(human) {
  const { bones, boneInverses } = human.skeleton;
  if (!restAxes.has(human)) restAxes.set(human, ['l', 'r'].map(s => new Quaternion().setFromRotationMatrix(new Matrix4().extractRotation(boneInverses[bones.indexOf(human.bones['foot_' + s])]))));
  return ['l', 'r'].map((s, i) => {
    const shin = at(human, 'calf_' + s).sub(at(human, 'foot_' + s)).normalize().applyQuaternion(human.bones['foot_' + s].getWorldQuaternion(new Quaternion()).multiply(restAxes.get(human)[i]).invert());
    return { ahead: Math.atan2(shin.z, shin.y) * DEG, out: Math.asin(shin.x) * (s === 'l' ? 1 : -1) * DEG };
  });
}

test('the way down begins where it is told and ends where the way up starts', () => {
  for (const side of ['left', 'right']) {
    const down = standToFloor(plain, { to: 'side_sit', side, position: { x: 3, y: .5, z: -2 }, yaw: 2 });
    down.sample(0);
    const ahead = at(plain, 'ball_l').sub(at(plain, 'foot_l')).add(at(plain, 'ball_r').sub(at(plain, 'foot_r'))), hips = at(plain, 'thigh_l').lerp(at(plain, 'thigh_r'), .5);
    assert.ok(Math.abs(Math.atan2(-ahead.x, ahead.z) - 2) < .02, `faces ${Math.atan2(-ahead.x, ahead.z)}`);
    assert.ok(Math.hypot(hips.x - 3, hips.z + 2) < .03);
    down.sample(down.duration);
    const there = joints(plain), up = floorToStand(plain, { from: 'side_sit', side, ...down.floor });
    up.sample(0);
    assert.ok(apart(there, joints(plain)) < 1e-6);
    assert.ok(Math.abs(up.stand.yaw - 2) < 1e-6 && Math.abs(up.stand.position.x - 3) < 1e-6 && up.stand.position.y === .5);
  }
});

test('floor transitions keep crowd clothes in their cut as the joints move', t => {
  const human = assembleHuman(syntheticHuman(), { level: 'crowd', wardrobe: ['breton', 'chinos'] });
  t.after(() => human.dispose());
  const meshes = new Set(human.lod.flat().filter(mesh => /^Garment_/.test(mesh.material.name)));
  const positions = [...meshes].map(mesh => mesh.geometry.attributes.position.array);
  const cut = positions.map(array => array.slice());
  assert.ok(cut.length);
  const unchanged = () => positions.every((array, mesh) => array.every((value, i) => value === cut[mesh][i]));

  for (const plan of [floorToStand(human, { from: 'side_sit' }), standToFloor(human, { to: 'side_sit' })]) {
    for (const progress of [0, .4, 1]) {
      plan.sample(progress * plan.duration);
      assert.ok(unchanged(), 'the solver deformed the crowd cloth buffers at ' + progress);
    }
    human.setPose({});
    assert.ok(unchanged(), 'the crowd cloth buffers changed after returning to rest');
    plan.dispose();
  }
});

test('any moment looks the same in any order, and no joint jumps', () => {
  for (const from of FLOOR_POSTURES) {
    const rise = floorToStand(plain, { from, support: 'floor' }), steps = Math.round(rise.duration * 60), list = [];
    for (let i = 0; i <= steps; i++) { rise.sample(i / 60); list.push(joints(plain)); }
    for (const i of [steps, 7, Math.round(steps / 2), 0]) { rise.sample(i / 60); assert.ok(apart(joints(plain), list[i]) < 1e-9, `${from} at ${i / 60} s`); }
    for (let i = 2; i <= steps; i++) list[i].forEach((q, j) => {
      const jerk = q.clone().sub(list[i - 1][j]).sub(list[i - 1][j].clone().sub(list[i - 2][j])).length() * 3600;
      assert.ok(jerk < 200, `${from}: joint ${j} takes ${jerk} m/s² at ${i / 60} s`);
    });
  }
});

test('old and weak people use their hands and take longer', () => {
  const plans = [30, 60, 85].map(age => floorToStand(plain, { from: 'one_knee', age }));
  assert.deepEqual(plans.map(({ support }) => support), ['none', 'knee', 'floor']);
  assert.ok(plans[0].duration < plans[1].duration && plans[1].duration < plans[2].duration);
  assert.equal(floorToStand(plain, { from: 'one_knee', strength: .2 }).support, 'floor');
  assert.equal(floorToStand(plain, { from: 'one_knee', duration: 9 }).duration, 9);
});

test('nonsense is refused', () => {
  assert.throws(() => createFloorPosture({}), /assembled adult/);
  for (const options of [{ posture: 'lotus' }, { variant: 'odd' }, { heels: 'high' }, { task: 'dance' }, { side: 'up' }, { age: 9 }, { strength: 2 }, { yaw: NaN }, { position: { u: 1 } }, { hands: 1 }]) assert.throws(() => createFloorPosture(plain, options), undefined, JSON.stringify(options));
  assert.throws(() => floorToStand(plain, { support: 'rope' }), /support/);
  assert.throws(() => floorToStand(plain, { duration: 0 }));
  const seat = createFloorPosture(plain);
  seat.dispose();
  assert.throws(() => seat.pose(), /disposed/);
});

const bases = process.env.HUMAN_BASES, skip = !bases && 'set HUMAN_BASES to a folder of generated bases';
const figure = async (family, recipe) => { const human = assembleHuman(await loadHuman(join(bases, family + '_base.glb')), recipe); release(human); return human; };
const PEOPLE = { jeans: ['female', { wardrobe: ['basic_top', 'jeans', 'court_sneaker'] }], coat: ['male', { build: 'soft', wardrobe: ['peacoat', 'trousers', 'chelsea_boot'] }], skirt: ['female', { build: 'athletic', stature: 'tall', wardrobe: ['basic_top', 'a_line_skirt', 'court_sneaker'] }] };

for (const [name, [family, recipe]] of Object.entries(PEOPLE)) test(`${name}: every posture rests on the floor and bends as far as people do`, { skip }, async () => {
  const human = await figure(family, recipe), y = .3;
  for (const options of [...FLOOR_POSTURES.map(posture => ({ posture })), { variant: 'relaxed' }, { posture: 'deep_squat', heels: 'raised' }, ...KNEEL_TASKS.slice(1).map(task => ({ posture: 'one_knee', task }))]) {
    const own = createFloorPosture(human, { ...options, position: { y } }), { feet, hands } = own.pose(), label = JSON.stringify(options), low = {};
    within(feet, label);
    eachPoint(human, ({ y: h }, material, bone) => { const part = material === 'Garment_feet' ? 'shoe' : /^(hand|index|middle|ring|pinky|thumb)_/.test(bone) ? 'hand' + bone.at(-1) : 'rest'; low[part] = Math.min(low[part] ?? 9, h - y); });
    for (const [part, h] of Object.entries(low)) assert.ok(h > -.001, `${label}: ${part} is ${-1000 * h} mm under the floor`);
    assert.ok(low.shoe < .004 && (options.posture === 'deep_squat' || low.rest < .008), `${label} hovers: ${JSON.stringify(low)}`);
    for (const side of ['left', 'right']) if (hands[side].contact === 'floor') assert.ok(low['hand' + side[0]] < .003, `${label}: the hand is ${low['hand' + side[0]]} m up`);
    if (name === 'coat' && !options.task) {
      const thighs = ['l', 'r'].map(s => { const knee = at(human, 'calf_' + s); return new Line3(at(human, 'thigh_' + s).lerp(knee, .25), knee); });
      const hips = at(human, 'thigh_l').y, ahead = at(human, 'pelvis').z + .18;
      let hem = 9;
      eachPoint(human, (point, material, bone) => {
        if (material !== 'Garment_outerwear' || /arm/.test(bone)) return;
        if (Math.abs(point.x) < .05 && point.z > ahead) hem = Math.min(hem, point.y);
        for (const thigh of thighs) assert.ok(thigh.closestPointToPoint(point, true, q).distanceTo(point) > .055, `${label}: a thigh comes through the coat`);
      });
      // Nothing carries the front between the thighs.
      if (options.posture === 'deep_squat') assert.ok(hem < hips + .12, `${label}: the front of the coat is ${hem - hips} m over the hips`);
    }
    own.dispose();
  }
});

for (const [name, from, support] of [['jeans', 'cross_legged', 'floor'], ['coat', 'side_sit', 'knee'], ['skirt', 'cross_legged', 'none']]) test(`${name}: nothing slides or sinks on the way up from ${from}`, { skip }, async () => {
  const human = await figure(...PEOPLE[name]), rise = floorToStand(human, { from, support }), count = Math.round(rise.duration * 20), kept = {}, last = new Map(), floors = new Set();
  let slid = 0, deep = 0, below = '';
  for (let i = 0; i <= count; i++) {
    const { feet, hands, time } = rise.sample(i / 20), now = new Map();
    within(feet, time);
    ankles(human).forEach(({ ahead, out }, i) => {
      const foot = feet[['left', 'right'][i]];
      if (foot.planted) assert.ok(out < 20 && ahead > -50, `a planted ${'lr'[i]} foot is ${out}° out and ${-ahead}° down at ${time}`);
      assert.ok(Math.abs(out - foot.ankleEversion * DEG) < .1 && Math.abs(ahead - foot.ankleDorsiflexion * DEG) < .1);
    });
    // The heel of a hand may come up over its fingertips, which roll a little.
    for (const side of ['left', 'right']) for (const [part, on, joint, most] of [['knee', feet[side].kneeDown, 'calf', .0015], ['hand', hands[side].contact === 'floor', 'hand', .0015], ['fingertip', hands[side].contact === 'floor', 'middle_03', .006]]) {
      const key = part + side, q = at(human, joint + '_' + side[0]);
      if (!on) { delete kept[key]; continue; }
      floors.add(part);
      if (part === 'hand' && Math.abs(q.y - kept[key]?.y) > .0005) delete kept[key];
      kept[key] ??= q;
      assert.ok(Math.hypot(q.x - kept[key].x, q.z - kept[key].z) < most, `the ${side} ${part} slides at ${time}`);
    }
    // A sole that touches in two frames on end has rolled at most, not slid.
    eachPoint(human, (q, material, bone, id) => {
      if (-q.y > deep) { deep = -q.y; below = `${material} at ${bone}, ${time} s`; }
      if (material !== 'Garment_feet' || q.y > .001) return;
      const was = last.get(id);
      if (was) slid = Math.max(slid, Math.hypot(q.x - was[0], q.z - was[1]));
      now.set(id, [q.x, q.z]);
    });
    last.clear();
    for (const [id, q] of now) last.set(id, q);
  }
  assert.ok(floors.has('knee') && (support !== 'floor' || floors.has('hand')));
  assert.ok(slid < .0015, `a sole slides by ${1000 * slid} mm`);
  assert.ok(deep < .0015, `${1000 * deep} mm under the floor: ${below}`);
  assert.ok(at(human, 'head').y > 1.35);
});

test('a skirt starts down as it hangs, with the hands outside', { skip }, async () => {
  const human = await figure(...PEOPLE.skirt), down = standToFloor(human, { to: 'cross_legged' });
  const skirt = human.lod[0].find(mesh => mesh.userData.hangs), skin = human.lod[0].find(mesh => mesh.material.name === 'Human_skin'), { array } = skirt.geometry.index, { skinIndex } = skin.geometry.attributes;
  const points = () => Array.from({ length: skirt.geometry.attributes.position.count }, (_, i) => skirt.getVertexPosition(i, new Vector3()).applyMatrix4(skirt.matrixWorld));
  const palms = [...new Set(skin.geometry.index.array)].filter(i => /^(hand|thumb|index|middle|ring|pinky)_/.test(human.skeleton.bones[skinIndex.getX(i)].name)).filter((_, n) => !(n % 8));
  // Seen from inside the cloth fills more than half of the view.
  const a = new Vector3(), b = new Vector3(), c = new Vector3();
  function wrapped(cloth, point) {
    let view = 0;
    for (let k = 0; k < array.length; k += 3) {
      a.subVectors(cloth[array[k]], point); b.subVectors(cloth[array[k + 1]], point); c.subVectors(cloth[array[k + 2]], point);
      const [x, y, z] = [a.length(), b.length(), c.length()];
      view += 2 * Math.atan2(a.dot(q.crossVectors(b, c)), x * y * z + a.dot(b) * z + b.dot(c) * x + c.dot(a) * y);
    }
    return Math.abs(view) > 2 * Math.PI;
  }
  let hem, first;
  for (const time of [0, .1, .2, down.duration / 22, down.duration / 11]) {
    down.sample(time);
    human.root.updateMatrixWorld(true);
    const cloth = points(), lowest = Math.min(...cloth.map(({ y }) => y));
    hem ??= cloth.flatMap(({ y }, i) => y < lowest + .02 ? [i] : []);
    const high = hem.map(i => cloth[i].y).sort((a, b) => a - b)[hem.length >> 1];
    first ??= high;
    if (time <= .2) assert.ok(high < first + .005, `the hem jumps up by ${1000 * (high - first)} mm in ${time} s`);
    const caught = palms.filter(i => wrapped(cloth, skin.getVertexPosition(i, p).applyMatrix4(skin.matrixWorld)));
    assert.equal(caught.length, 0, `${caught.length} of ${palms.length} points of the hands are in the skirt at ${time} s`);
  }
});

test('a skirt spreads without tearing and has its cut again afterwards', { skip }, async () => {
  const human = await figure(...PEOPLE.skirt), meshes = human.lod[0].filter(mesh => /^(Human_skin|Garment_)/.test(mesh.material.name)), skirt = meshes.filter(mesh => mesh.userData.hangs);
  assert.ok(skirt.length);
  const cut = () => meshes.map(({ geometry: { index, attributes: { position } } }) => [index.array.length, Array.from(position.array)]);
  const points = mesh => Array.from({ length: mesh.geometry.attributes.position.count }, (_, i) => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld));
  human.setPose({ surfaceY: 0 });
  human.root.updateMatrixWorld(true);
  const before = cut(), stood = skirt.map(points), hips = at(human, 'thigh_l').y - .04;
  for (const posture of ['cross_legged', 'side_sit']) {
    const seat = createFloorPosture(human, { posture });
    seat.pose();
    human.root.updateMatrixWorld(true);
    let long = 0, all = 0;
    skirt.forEach((mesh, m) => {
      const now = points(mesh), { array } = mesh.geometry.index;
      for (let k = 0; k < array.length; k++) {
        const a = array[k], b = array[k % 3 === 2 ? k - 2 : k + 1], rest = stood[m][a].distanceTo(stood[m][b]);
        // The band at the hips stretches with the body; below it the cloth hangs.
        if (rest < .004 || stood[m][a].y > hips) continue;
        all++;
        if (now[a].distanceTo(now[b]) > 1.8 * rest) long++;
      }
    });
    assert.ok(long / all < .01, `${posture}: ${long} of ${all} threads tear`);
    seat.dispose();
  }
  human.setPose({ surfaceY: 0 });
  assert.deepEqual(cut(), before);
});
