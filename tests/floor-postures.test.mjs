// People on the floor: what bears weight touches it and stays there, nothing goes
// below it, joints bend no further than people's do, and clothes come along.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Line3, Matrix4, Quaternion, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { FLOOR_LIMITS, FLOOR_POSTURES, KNEEL_TASKS, createFloorPosture, floorToStand, standToFloor } from 'parametric-human/solvers/floor-postures';
import { registerCultural } from 'parametric-human/wardrobe/cultural';
import { MASS } from '../src/solvers/segment-mass.mjs';
import { bellyInThighs } from './support/belly.mjs';
import { release } from './support/release.mjs';
import { bare, placed, showing, sides } from './support/showing.mjs';
import { sinking } from './support/sinking.mjs';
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

// An arm that swings from one place to the next went through a thigh, and its elbow
// through the ribs.
test('no arm goes through the trunk or a thigh', () => {
  const { bones, boneInverses } = plain.skeleton, chest = boneInverses[bones.indexOf(plain.bones.spine_03)], inverse = new Matrix4();
  for (const from of FLOOR_POSTURES) for (const support of ['none', 'floor']) {
    const rise = floorToStand(plain, { from, support });
    for (let t = 0; t <= rise.duration; t += 1 / 30) {
      rise.sample(t);
      inverse.multiplyMatrices(plain.bones.spine_03.matrixWorld, chest).invert();
      ['l', 'r'].forEach((s, i) => {
        const elbow = at(plain, 'lowerarm_' + s).applyMatrix4(inverse).sub(at(plain, 'spine_03').applyMatrix4(inverse)), out = (i ? -1 : 1) * elbow.x;
        assert.ok(Math.hypot(Math.max(0, out) / .15, elbow.z / .13) > 1, `${from}, ${support}: the ${s} elbow is in the trunk at ${t} s, ${elbow.toArray()}`);
        for (const thigh of ['l', 'r']) {
          const near = new Line3(at(plain, 'thigh_' + thigh), at(plain, 'calf_' + thigh)).closestPointToPoint(at(plain, 'hand_' + s), true, new Vector3()).distanceTo(at(plain, 'hand_' + s));
          assert.ok(near > .07, `${from}, ${support}: the ${s} hand is ${near} m from the middle of a thigh at ${t} s`);
        }
      });
    }
  }
});

test('the seat leaves the floor without a jolt', () => {
  for (const from of ['cross_legged', 'side_sit']) for (const [support, age] of [['none', 35], ['floor', 75]]) {
    const rise = floorToStand(plain, { from, support, age }), high = [];
    for (let i = 0; i <= rise.duration * 60; i++) high.push(rise.sample(i / 60).hips.y);
    const hardest = Math.max(...high.slice(2).map((y, i) => Math.abs(y - 2 * high[i + 1] + high[i]) * 3600));
    assert.ok(hardest < 25, `${from}, ${age}: the hips take ${hardest} m/s²`);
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

// On raised heels the body was 6 cm behind the balls of the feet, where nobody could stay.
for (const family of ['synthetic', 'female', 'male']) test(`somebody who squats has the weight over the feet, ${family}`, { skip: family !== 'synthetic' && skip }, async () => {
  const human = family === 'synthetic' ? plain : await figure(family, { wardrobe: ['basic_top', 'jeans', 'court_sneaker'] }), middle = name => at(human, name + '_l').lerp(at(human, name + '_r'), .5);
  const parts = [['thigh', 'upperarm', 'trunk', 1], ['upperarm', 'lowerarm', 'upper', 2], ['lowerarm', 'hand', 'fore', 2], ['thigh', 'calf', 'thigh', 2], ['calf', 'foot', 'shank', 2], ['foot', 'ball', 'foot', 2]];
  for (const options of [{ heels: 'flat' }, { heels: 'raised' }, { flexibility: .1 }]) {
    const own = createFloorPosture(human, { posture: 'deep_squat', ...options });
    own.pose();
    human.root.updateMatrixWorld(true);
    let sum = MASS.head[0] * at(human, 'head').z, mass = MASS.head[0];
    for (const [from, to, part, count] of parts) { const [share, along] = MASS[part]; sum += count * share * middle(from).lerp(middle(to), along).z; mass += count * share; }
    const ball = middle('ball').z, back = options.heels === 'flat' ? middle('foot').z : ball - .015, off = sum / mass;
    assert.ok(off > back && off < ball + .05, `${JSON.stringify(options)}: ${Math.round(100 * (off - ball))} cm from the balls of the feet`);
    own.dispose();
  }
});

// The bow lies on the instep, halfway from the ankle to the ball of the front foot.
function fromTheBow(human) {
  const front = at(human, 'calf_l').y > at(human, 'calf_r').y ? 'l' : 'r', ankle = at(human, 'foot_' + front), bow = ankle.clone().lerp(at(human, 'ball_' + front), .5).setY(ankle.y + .01);
  return ['l', 'r'].map(s => 100 * at(human, 'index_03_' + s).lerp(at(human, 'thumb_03_' + s), .5).distanceTo(bow));
}
for (const [family, weeks, most] of [['female', 0, 4], ['male', 0, 4], ['female', 16, 6]]) test(`both hands reach the bow of the front shoe on one knee, ${family} in week ${weeks}`, { skip }, async () => {
  const human = await figure(family, { pregnancy: weeks, wardrobe: ['long_sleeve', 'jeans', 'derby'] });
  for (const side of ['left', 'right']) {
    const own = createFloorPosture(human, { posture: 'one_knee', task: 'shoelace', side });
    within(own.pose().feet, side);
    human.root.updateMatrixWorld(true);
    for (const off of fromTheBow(human)) assert.ok(off < most, `${side}: the fingers stop ${off} cm from the bow`);
    own.dispose();
  }
});

// With the front foot halfway out the near arm went right through the knee.
for (const weeks of [16, 21, 24, 28]) test(`the arms go beside the front knee at the shoelaces in week ${weeks}`, { skip }, async () => {
  const human = await figure('female', { pregnancy: weeks }), own = createFloorPosture(human, { posture: 'one_knee', task: 'shoelace' });
  own.pose();
  human.root.updateMatrixWorld(true);
  const along = (names, from, to) => Array.from({ length: 40 }, (_, i) => from + (to - from) * i / 39).map(t => at(human, names[Math.floor(t)]).lerp(at(human, names[Math.floor(t) + 1]), t % 1));
  const front = at(human, 'calf_l').y > at(human, 'calf_r').y ? 'l' : 'r', leg = along(['thigh', 'calf', 'foot'].map(name => `${name}_${front}`), .4, 1.7);
  for (const s of 'lr') {
    const arm = along(['upperarm', 'lowerarm', 'hand'].map(name => `${name}_${s}`), 0, 1.7), room = 100 * Math.min(...arm.flatMap(q => leg.map(k => k.distanceTo(q))));
    assert.ok(room > 6.9, `the middle of the ${s} arm is ${room} cm from the middle of the leg`);
  }
  own.dispose();
});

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

// The postures were made for a flat belly: at term a thigh went 5 cm into it in a
// squat, and 7 cm on the way up from one knee.
for (const [family, pregnancy] of [['female', 38], ['female', 26], ['male', 34]]) test(`the thighs go beside the belly on one knee and in a squat in week ${pregnancy}, ${family}`, { skip }, async () => {
  const human = await figure(family, { pregnancy }), depth = bellyInThighs(human);
  for (const from of ['one_knee', 'deep_squat']) {
    const rise = floorToStand(human, { from });
    for (let i = 0; i <= 14; i++) {
      within(rise.sample(i / 20 * rise.duration).feet, `${from} at ${i / 20}`);
      human.root.updateMatrixWorld(true);
      const deep = depth();
      assert.ok(deep < .035, `${from} at ${i / 20}: ${Math.round(1000 * deep)} mm`);
    }
    rise.dispose();
  }
});

// A front foot that is turned out as far as on one knee lifted the hips 15 cm off the floor.
test('with a belly the hips stay on the floor until the front foot stands', () => {
  const human = assembleHuman(syntheticHuman(), { pregnancy: 38 }), rise = floorToStand(human, { from: 'side_sit' }), height = i => {
    rise.sample(i / 20 * rise.duration);
    return human.bones.pelvis.getWorldPosition(new Vector3()).y;
  };
  const seated = height(0);
  for (const i of [1, 2, 3]) assert.ok(height(i) < seated + .06, `at ${i / 20} the hips are ${Math.round(100 * (height(i) - seated))} cm up`);
  rise.dispose();
});

test('a tall man gets up at 60 frames a second within what his ankles bend', { skip }, async () => {
  const human = await figure('male', { build: 'athletic', stature: 'tall', wardrobe: ['henley', 'chinos', 'court_sneaker'] });
  const rise = floorToStand(human);
  for (let i = 0; i <= rise.duration * 60; i++) within(rise.sample(i / 60).feet, `at ${i / 60} s`);
});

const LAYERS = { 'a skirt under a coat': ['peacoat', 'pleated_skirt', 'chelsea_boot'], 'trousers under a coat': ['peacoat', 'trousers', 'chelsea_boot'] };
for (const [name, wardrobe] of Object.entries(LAYERS)) for (const family of ['female', 'male']) test(`${name}: nothing comes out through what lies on it, ${family}`, { skip }, async () => {
  const human = await figure(family, { wardrobe }), worn = part => human.lod[0].filter(mesh => mesh.material.name === part);
  const [skin] = worn('Human_skin'), below = worn('Garment_bottom')[0], tails = worn('Garment_outerwear').find(mesh => mesh.userData.contact === false), { skinIndex } = skin.geometry.attributes;
  const leg = Uint8Array.from({ length: skinIndex.count }, (_, i) => /^(pelvis|thigh|calf)/.test(human.skeleton.bones[skinIndex.getX(i)].name) ? 1 : 0);
  for (const options of [{}, { posture: 'side_sit' }, { posture: 'one_knee' }, { posture: 'one_knee', task: 'pick_up' }, { posture: 'deep_squat' }]) {
    const own = createFloorPosture(human, options), label = JSON.stringify(options);
    own.pose();
    human.root.updateMatrixWorld(true);
    for (const mesh of [tails, below]) assert.ok(placed(mesh).every(Number.isFinite), `${label}: ${mesh.material.name} has points nowhere`);
    // Knees in trousers stand in front of a coat that hangs open over them.
    const sits = !options.posture || options.posture === 'side_sit';
    // On one knee, and beside bent legs, most of a skirt that lies before the coat is behind other folds. Count what can be seen of it.
    const seen = below.userData.hangs && /^(one_knee|side_sit)$/.test(options.posture), drawn = seen ? human.lod[0].filter(mesh => /^(Human_skin|Garment_)/.test(mesh.material.name)) : [];
    // On the man who sits to one side, his hand pushes its edge up over the knee, and 7.1 cm² of it lie on the hem of the coat.
    const most = !seen ? 20 : family === 'male' && options.posture === 'side_sit' ? 8 : 4;
    if (sits || below.userData.hangs) { const out = showing(tails, [below], () => 1, undefined, drawn); assert.ok(out < most, `${label}: ${out} cm² of the ${below.userData.hangs ? 'skirt' : 'trousers'} show through the coat`); }
    if (below.userData.hangs) { const out = showing(below, [skin], (mesh, i) => mesh === skin ? leg[i] : 1); assert.ok(out < 14, `${label}: ${out} cm² of the legs show through the skirt`); }
    if (options.posture === 'one_knee') {
      // The front of the coat hangs over the raised thigh or beside it, not through it.
      const side = at(human, 'calf_l').y > at(human, 'calf_r').y ? 'l' : 'r', hip = at(human, 'thigh_' + side), way = at(human, 'calf_' + side).sub(hip), across = new Vector3(0, 1, 0).cross(way).normalize(), down = way.clone().cross(across).normalize(), points = placed(tails);
      if (down.y > 0) down.negate();
      const under = [...new Set(tails.geometry.index.array)].filter(i => { p.fromArray(points, 3 * i).sub(hip); const along = p.dot(way) / way.lengthSq(); return along > .3 && along < 1 && Math.abs(p.dot(across)) < .05 && p.dot(down) > .07; });
      assert.equal(under.length, 0, `${label}: ${under.length} points of the coat hang out of the thigh below`);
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

// Whether a point is in a cloth: seen from there it fills more than half of the view.
const a = new Vector3(), b = new Vector3(), c = new Vector3();
function wrapped(cloth, faces, point) {
  let view = 0;
  for (let k = 0; k < faces.length; k += 3) {
    a.subVectors(cloth[faces[k]], point); b.subVectors(cloth[faces[k + 1]], point); c.subVectors(cloth[faces[k + 2]], point);
    const [x, y, z] = [a.length(), b.length(), c.length()];
    view += 2 * Math.atan2(a.dot(q.crossVectors(b, c)), x * y * z + a.dot(b) * z + b.dot(c) * x + c.dot(a) * y);
  }
  return Math.abs(view) > 2 * Math.PI;
}

// Raised heels bring the knees up, and the forearms went through them.
test('the arms go round the knees of somebody who squats in a skirt', { skip }, async () => {
  for (const family of ['female', 'male']) {
    const human = await figure(family, { wardrobe: ['peacoat', 'pleated_skirt', 'chelsea_boot'] });
    for (const heels of ['flat', 'raised']) {
      const own = createFloorPosture(human, { posture: 'deep_squat', heels });
      own.pose();
      const { hands, sleeves } = sinking(human), deep = 1000 * Math.max(hands, sleeves);
      assert.ok(deep < 9, `${family}, heels ${heels}: an arm lies ${deep} mm deep in the skirt`);
      own.dispose();
    }
  }
});

// In trousers the forearms went through both knees, 5 cm deep, on raised heels.
for (const family of ['female', 'male']) test(`the forearms lie on the knees of somebody who squats in trousers, not in them, ${family}`, { skip }, async () => {
  const human = await figure(family, { wardrobe: ['basic_top', 'trousers', 'court_sneaker'] });
  for (const heels of ['flat', 'raised']) {
    const own = createFloorPosture(human, { posture: 'deep_squat', heels });
    own.pose();
    const { hands, sleeves } = sinking(human), deep = Math.round(1000 * Math.max(hands, sleeves));
    assert.ok(deep < 9, `heels ${heels}: an arm lies ${deep} mm deep in a knee`);
    own.dispose();
  }
});

// On the way from the knees to the sides a hand went up to 62 mm deep through a hip that pregnancy has made wider.
for (const weeks of [26, 38]) test(`the hands go round the hips as somebody in week ${weeks} gets up from a squat`, { skip }, async () => {
  const human = await figure('female', { pregnancy: weeks, wardrobe: ['basic_top', 'jeans', 'court_sneaker'] });
  for (const heels of ['flat', 'raised']) {
    const rise = floorToStand(human, { from: 'deep_squat', heels });
    for (const share of [.7, .75, .8, .85, .9]) {
      rise.sample(share * rise.duration);
      const deep = Math.round(1000 * sinking(human).hands);
      assert.ok(deep < 10, `heels ${heels}: at ${share} of the way a hand is ${deep} mm deep in a hip`);
    }
    rise.dispose();
  }
});

// The waistband came out through the back of the coat for a moment.
test('the waist of a skirt stays under a coat on the way up', { skip }, async () => {
  const human = await figure('female', { wardrobe: LAYERS['a skirt under a coat'] }), skirt = human.lod[0].find(mesh => mesh.userData.hangs), tails = human.lod[0].find(mesh => mesh.material.name === 'Garment_outerwear' && mesh.userData.contact === false);
  const { position } = skirt.geometry.attributes, high = Array.from({ length: position.count }, (_, i) => position.getY(i)), top = Math.max(...high), waist = high.map(y => y > top - .07 ? 1 : 0), rise = floorToStand(human, { from: 'cross_legged' });
  for (const time of [3.1, 3.17, 3.25, 3.33, 3.4]) {
    rise.sample(time);
    human.root.updateMatrixWorld(true);
    const out = showing(tails, [skirt], (_, i) => waist[i], [sides.left, sides.right]);
    assert.ok(out < .5, `at ${time} s ${out} cm² of the waistband show through the coat`);
  }
});

// Who looked in under the hem saw a thigh that ended in the air.
test('the thigh on the floor stays whole under a skirt that the other knee lifts', { skip }, async () => {
  const human = await figure('male', { wardrobe: LAYERS['a skirt under a coat'] }), { geometry, skeleton } = human.lod[0].find(mesh => mesh.material.name === 'Human_skin'), { fullIndex, fullPosition } = geometry.userData;
  const { skinIndex } = geometry.attributes, bone = i => skeleton.bones[skinIndex.getX(i)].name, high = name => new Vector3().setFromMatrixPosition(skeleton.boneInverses[skeleton.bones.findIndex(bone => bone.name === name)].clone().invert()).y, hip = high('thigh_l'), knee = high('calf_l');
  const middle = i => /^thigh.*l$/.test(bone(i)) && Math.abs((hip - fullPosition.getY(i)) / (hip - knee) - .5) < .2, faces = Array.from({ length: fullIndex.count / 3 }, (_, k) => [0, 1, 2].map(e => fullIndex.getX(3 * k + e))).filter(face => face.every(middle));
  const down = standToFloor(human, { to: 'side_sit' });
  for (const time of [3.9, 4.2, 4.45]) {
    down.sample(time);
    const { array } = geometry.index, drawn = new Set();
    for (let k = 0; k < array.length; k += 3) drawn.add(array.slice(k, k + 3).join());
    const share = faces.filter(face => drawn.has(face.join())).length / faces.length;
    assert.ok(share > .75, `at ${time} s only ${100 * share} % of the middle of the thigh is there`);
  }
});

test('a skirt starts down as it hangs, with the hands outside', { skip }, async () => {
  const human = await figure(...PEOPLE.skirt), down = standToFloor(human, { to: 'cross_legged' });
  const skirt = human.lod[0].find(mesh => mesh.userData.hangs), skin = human.lod[0].find(mesh => mesh.material.name === 'Human_skin'), { array } = skirt.geometry.index, { skinIndex } = skin.geometry.attributes;
  const points = () => Array.from({ length: skirt.geometry.attributes.position.count }, (_, i) => skirt.getVertexPosition(i, new Vector3()).applyMatrix4(skirt.matrixWorld));
  const palms = [...new Set(skin.geometry.index.array)].filter(i => /^(hand|thumb|index|middle|ring|pinky)_/.test(human.skeleton.bones[skinIndex.getX(i)].name)).filter((_, n) => !(n % 8));
  let hem, first;
  for (const time of [0, .1, .2, down.duration / 22, down.duration / 11]) {
    down.sample(time);
    human.root.updateMatrixWorld(true);
    const cloth = points(), lowest = Math.min(...cloth.map(({ y }) => y));
    hem ??= cloth.flatMap(({ y }, i) => y < lowest + .02 ? [i] : []);
    const high = hem.map(i => cloth[i].y).sort((a, b) => a - b)[hem.length >> 1];
    first ??= high;
    if (time <= .2) assert.ok(high < first + .005, `the hem jumps up by ${1000 * (high - first)} mm in ${time} s`);
    const caught = palms.filter(i => wrapped(cloth, array, skin.getVertexPosition(i, p).applyMatrix4(skin.matrixWorld)));
    assert.equal(caught.length, 0, `${caught.length} of ${palms.length} points of the hands are in the skirt at ${time} s`);
  }
});

test('legs that swing stay in a pleated skirt, and a hand that leaves the thigh stays out of it', { skip }, async () => {
  const human = await figure('male', { wardrobe: ['basic_top', 'pleated_skirt', 'court_sneaker'] }), skirt = human.lod[0].find(mesh => mesh.userData.hangs), skin = human.lod[0].find(mesh => mesh.material.name === 'Human_skin');
  const { index, attributes: { skinIndex } } = skin.geometry, bone = i => human.skeleton.bones[skinIndex.getX(i)].name, leg = Uint8Array.from({ length: skinIndex.count }, (_, i) => /^(pelvis|thigh|calf)/.test(bone(i)) ? 1 : 0);
  const palms = [...new Set(index.array)].filter(i => /^(hand|thumb|index|middle|ring|pinky)_/.test(bone(i))).filter((_, n) => !(n % 9)), worn = human.lod[0].filter(mesh => /^(Human_skin|Garment_)/.test(mesh.material.name));
  for (const [name, plan] of [['up', floorToStand(human, { from: 'cross_legged' })], ['down', standToFloor(human, { to: 'cross_legged' })]]) {
    for (let time = .7; time < 5; time += .1) {
      plan.sample(time);
      human.root.updateMatrixWorld(true);
      const out = showing(skirt, [skin], (mesh, i) => mesh === skin ? leg[i] : 1, undefined, worn);
      assert.ok(out < 15, `${name} at ${time} s: ${out} cm² of the legs show through the skirt`);
      if (name === 'down' || time < 2.45 || time > 3.4) continue;
      const cloth = Array.from({ length: skirt.geometry.attributes.position.count }, (_, i) => skirt.getVertexPosition(i, new Vector3()).applyMatrix4(skirt.matrixWorld));
      const caught = palms.filter(i => wrapped(cloth, skirt.geometry.index.array, skin.getVertexPosition(i, p).applyMatrix4(skin.matrixWorld)));
      assert.ok(caught.length < .1 * palms.length, `${name} at ${time} s: ${caught.length} of ${palms.length} points of the hands are in the skirt`);
    }
    plan.dispose();
  }
});

// The hand pushed the cloth apart over the knee as it slipped off it.
test('a skirt stays whole over the knee that a hand leaves', { skip }, async () => {
  const human = await figure('male', { wardrobe: LAYERS['a skirt under a coat'] }), skirt = human.lod[0].find(mesh => mesh.userData.hangs), skin = human.lod[0].find(mesh => mesh.material.name === 'Human_skin');
  const { skinIndex } = skin.geometry.attributes, leg = Uint8Array.from({ length: skinIndex.count }, (_, i) => /^(thigh|calf)/.test(human.skeleton.bones[skinIndex.getX(i)].name) ? 1 : 0), down = standToFloor(human, { to: 'side_sit' });
  for (const time of [2.15, 2.167, 2.183, 2.2]) {
    down.sample(time);
    human.root.updateMatrixWorld(true);
    // From above, where the knee is highest.
    const out = showing(skirt, [skin], (mesh, i) => mesh === skin ? leg[i] : 1, [[2, 0, 1, 1]]);
    assert.ok(out < 2, `at ${time} s ${out} cm² of the knee show through the skirt`);
  }
  down.dispose();
});

// It was too narrow for two bent legs, and slid up to the hips in a bundle.
test('a robe is wide enough for crossed legs and for a raised knee', { skip }, async () => {
  registerCultural();
  const human = await figure('male', { wardrobe: ['thobe', 'penny_loafer'] }), robe = human.lod[0].find(mesh => mesh.userData.hangs), skin = human.lod[0].find(mesh => mesh.material.name === 'Human_skin');
  const { skinIndex } = skin.geometry.attributes, leg = Uint8Array.from({ length: skinIndex.count }, (_, i) => /^(thigh|calf)/.test(human.skeleton.bones[skinIndex.getX(i)].name) ? 1 : 0);
  for (const posture of ['cross_legged', 'one_knee']) {
    const floor = createFloorPosture(human, { posture });
    floor.pose();
    human.root.updateMatrixWorld(true);
    const out = bare([robe], [skin], (_, i) => leg[i], [[0, 1, 2, 1]]);
    assert.ok(out < 30, `${posture}: ${out} cm² of the legs are bare in front`);
    floor.dispose();
  }
});

// How far the nearest cloth is straight over a point, and straight under it.
function beside(cloth, faces, x, y, z) {
  let over = Infinity, under = Infinity;
  for (let k = 0; k < faces.length; k += 3) {
    const [a, b, c] = [3 * faces[k], 3 * faces[k + 1], 3 * faces[k + 2]], bx = cloth[b] - cloth[a], bz = cloth[b + 2] - cloth[a + 2], cx = cloth[c] - cloth[a], cz = cloth[c + 2] - cloth[a + 2], area = bx * cz - cx * bz, X = x - cloth[a], Z = z - cloth[a + 2], u = (X * cz - Z * cx) / area, v = (Z * bx - X * bz) / area;
    if (!(u >= 0 && v >= 0 && u + v <= 1)) continue;
    const high = cloth[a + 1] + u * (cloth[b + 1] - cloth[a + 1]) + v * (cloth[c + 1] - cloth[a + 1]) - y;
    if (high > 0) over = Math.min(over, high); else under = Math.min(under, -high);
  }
  return { over, under };
}

// It went under the skirt on its way to the thigh, and came out again.
test('a hand comes down on the skirt over a thigh and stays on it', { skip }, async () => {
  const human = await figure('female', { wardrobe: ['basic_top', 'pleated_skirt', 'court_sneaker'] }), skirt = human.lod[0].find(mesh => mesh.userData.hangs), skin = human.lod[0].find(mesh => mesh.material.name === 'Human_skin');
  const { index, attributes: { skinIndex } } = skin.geometry, points = [...new Set(index.array)].filter(i => /^(hand|thumb|index|middle|ring|pinky)_.*l$/.test(human.skeleton.bones[skinIndex.getX(i)].name)).filter((_, n) => !(n % 7));
  const down = standToFloor(human, { to: 'cross_legged' });
  for (let time = 3.3; time < 4; time += .1) {
    down.sample(time);
    human.root.updateMatrixWorld(true);
    const cloth = placed(skirt), body = placed(skin), covered = points.filter(i => beside(cloth, skirt.geometry.index.array, ...body.subarray(3 * i, 3 * i + 3)).over < .1);
    assert.ok(covered.length < .05 * points.length, `${covered.length} of ${points.length} points of the hand are under the skirt at ${time} s`);
  }
  down.dispose();
});

test('hands lie on a skirt, not in it and not above it', { skip }, async () => {
  const human = await figure('female', { wardrobe: ['basic_top', 'pleated_skirt', 'court_sneaker'] }), skirt = human.lod[0].find(mesh => mesh.userData.hangs), skin = human.lod[0].find(mesh => mesh.material.name === 'Human_skin');
  const { index, attributes: { skinIndex } } = skin.geometry, bone = i => human.skeleton.bones[skinIndex.getX(i)].name, points = [...new Set(index.array)].filter(i => /^(hand|thumb|index|middle|ring|pinky)_/.test(bone(i))).filter((_, n) => !(n % 7));
  for (const options of [{}, { variant: 'relaxed' }, { posture: 'side_sit' }, { posture: 'one_knee' }, { posture: 'one_knee', task: 'speak' }]) {
    const own = createFloorPosture(human, options), { hands } = own.pose(), label = JSON.stringify(options);
    human.root.updateMatrixWorld(true);
    const cloth = placed(skirt), body = placed(skin), faces = skirt.geometry.index.array;
    for (const side of ['l', 'r']) {
      let sunk = 0, gap = Infinity;
      const all = points.filter(i => bone(i).endsWith('_' + side));
      // The nearest cloth straight over and under each point.
      for (const i of all) {
        const [x, y, z] = body.subarray(3 * i, 3 * i + 3);
        const { over, under } = beside(cloth, faces, x, y, z);
        gap = Math.min(gap, under);
        if (over < .015) sunk++;
      }
      assert.ok(sunk < .06 * all.length, `${label}: ${sunk} of ${all.length} points of the ${side} hand are just under the skirt`);
      if (hands[side === 'l' ? 'left' : 'right'].contact === 'thigh') assert.ok(gap < .008, `${label}: the ${side} hand hovers ${1000 * gap} mm over the skirt`);
    }
    own.dispose();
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
