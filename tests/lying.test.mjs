// People who lie down: carried by the bed, no limb inside another part, and
// breathing without a jump.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Mesh, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createTouch } from '../src/solvers/touch.mjs';
import { eachWornPoint, lyingDouble, gapBetween } from '../src/solvers/lying-body.mjs';
import { LYING_WAYS, planLying } from '../src/solvers/lying.mjs';
import { posing, smooth, touching } from './support/continuity.mjs';

test('nonsense is refused before anything moves', () => {
  const refused = (options, pattern) => assert.throws(() => planLying(null, options), pattern);
  refused({ way: 'upside' }, /Expected supine/);
  refused({ way: 'toString' }, /Expected supine/);
  refused({ side: 'up' }, /left or right/);
  refused({ way: 'supine', side: 'left' }, /Leave out side/);
  refused({ softness: 5 }, /softness/);
  refused({ arms: 'juggling' }, /Expected sides/);
  refused({ pillow: { height: 2 } }, /pillow height/);
  refused({ pillow: { depth: 1 } }, /Unknown option depth/);
  refused({ backrest: { angle: 40 } }, /Only reclined/);
  refused({ way: 'reclined', backrest: { angle: 90 } }, /backrest angle/);
  refused({ way: 'prone', knees: true }, /knees/);
  refused({ root: { yaw: '1' } }, /finite root/);
  refused({ matress: 1 }, /Unknown option matress/);
});

const bases = process.env.HUMAN_BASES, night = ['long_sleeve', 'joggers'];
const builds = { female: { hair: 'pixie', build: 'soft', wardrobe: night }, male: { hair: 'textured_crop', heightScale: 1.05, wardrobe: night } };
// What must be carried by the bed in each way. What lies on the body is not listed.
const carried = {
  supine: ['pelvis', 'chest', 'head', 'calf_l', 'calf_r', 'foot_l', 'foot_r', 'hand_l', 'hand_r'],
  prone: ['pelvis', 'chest', 'head', 'calf_l', 'calf_r', 'foot_l', 'foot_r', 'hand_l', 'hand_r'],
  lateral: ['pelvis', 'shoulder_l', 'head', 'forearm_l', 'hand_l', 'hand_r', 'thigh_l', 'calf_l', 'foot_l', 'foot_r'],
  curled: ['pelvis', 'shoulder_l', 'head', 'forearm_l', 'hand_l', 'hand_r', 'thigh_l', 'calf_l', 'foot_l', 'foot_r'],
  recovery: ['pelvis', 'shoulder_l', 'forearm_l', 'hand_l', 'hand_r', 'calf_l', 'foot_l', 'calf_r', 'foot_r'],
  reclined: ['pelvis', 'chest', 'head', 'calf_l', 'calf_r', 'foot_l', 'foot_r'],
};
const apart = [...['l', 'r'].flatMap(s => ['forearm_', 'hand_', 'fingers_'].flatMap(p => ['chest', 'pelvis', 'head'].map(q => [p + s, q]))), ['calf_l', 'calf_r'], ['foot_l', 'foot_r'], ['calf_r', 'thigh_l'], ['calf_l', 'thigh_r'], ['hand_l', 'hand_r'], ['forearm_l', 'forearm_r']];

const onSide = way => ['lateral', 'curled', 'recovery'].includes(way);
function bedContacts(body, plan, drop, softness) {
  const { way, arms } = plan, lower = plan.side?.[0] ?? 'l', misses = [];
  // At normal viewing distance 12 mm can read as contact on soft bedding, while more than 8 mm inside cloth or skin shows as clipping.
  const handRoom = softness ? .012 : .008;
  const check = (part, points, name, limit) => {
    const cloud = body.clouds[part].points;
    let gap = Infinity;
    for (const i of points) {
      const [x, y, z] = cloud.subarray(3 * i, 3 * i + 3);
      gap = Math.min(gap, y + drop - plan.pressed(x, z));
    }
    if (!(gap >= -.014 && gap < limit)) misses.push(`${name} is ${(1000 * gap).toFixed(1)} mm from the support`);
  };
  for (const s of ['l', 'r']) {
    if (s !== lower && way === 'lateral' && arms === 'along') continue;
    const { heel, palm, ulnarHeel, ulnarPalm, forearm } = body.armBands(s);
    check('hand_' + s, [...heel, ...palm, ...ulnarHeel, ...ulnarPalm], s + ' palm or heel', handRoom);
    if (s === lower || !onSide(way)) {
      check('forearm_' + s, forearm, s + ' mid-forearm', softness ? .015 : .008);
    }
  }
  return misses;
}

// The skin of both wrists in slices of 7.5 mm from the forearm to the palm. The
// size of a slice is the spread of its points about their middle.
function wristSlices(human) {
  const { bones, boneInverses } = human.skeleton, mesh = human.lod[0].find(m => m.material.name === 'Human_skin'), p = new Vector3();
  const joint = name => new Vector3().setFromMatrixPosition(boneInverses[bones.indexOf(human.bones[name])].clone().invert());
  const rings = ['l', 'r'].map(s => {
    const elbow = joint('lowerarm_' + s), along = joint('hand_' + s).sub(elbow), length = along.length(), slices = Array.from({ length: 11 }, () => []);
    along.normalize();
    for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
      Mesh.prototype.getVertexPosition.call(mesh, i, p).applyMatrix4(mesh.bindMatrix).sub(elbow);
      const h = p.dot(along);
      if (p.addScaledVector(along, -h).length() < .06) slices[Math.floor((h - length + .0475) / .0075)]?.push(i);
    }
    return slices;
  });
  const measure = () => rings.map(slices => {
    human.root.updateMatrixWorld(true);
    const points = slices.map(slice => slice.map(i => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld)));
    const middles = points.map(slice => slice.reduce((sum, q) => sum.add(q), new Vector3()).divideScalar(slice.length));
    return points.map((slice, k) => {
      const along = middles[Math.min(10, k + 1)].clone().sub(middles[Math.max(0, k - 1)]).normalize();
      const u = new Vector3(1, .01, 0).cross(along).normalize(), w = along.clone().cross(u);
      let uu = 0, ww = 0, uw = 0;
      for (const q of slice) { const x = q.sub(middles[k]).dot(u), y = q.dot(w); uu += x * x; ww += y * y; uw += x * y; }
      return Math.sqrt(Math.max(0, uu * ww - uw * uw)) / slice.length;
    });
  });
  human.setPose({ surfaceY: 0 });
  const rest = measure();
  // A wrist that takes the whole turn of the hand would wring to a thread.
  return () => measure().forEach((slices, i) => {
    const least = Math.min(...slices.map((size, k) => size / rest[i][k]));
    assert.ok(least >= .8, `the ${i ? 'right' : 'left'} wrist narrows to ${(100 * least).toFixed(0)} % of its section`);
  });
}

// A foot that lies on its side: the ball is about as low as the ankle.
function lyingFeet(human) {
  const height = name => human.bones[name].getWorldPosition(new Vector3()).y;
  for (const s of ['l', 'r']) {
    const drop = height('foot_' + s) - height('ball_' + s), slope = height('calf_' + s) - height('foot_' + s);
    assert.ok(Math.abs(drop) < .035, `the ${s} foot stands on its ${drop > 0 ? 'toes' : 'heel'} by ${(1000 * drop).toFixed(0)} mm`);
    assert.ok(slope < .12, `the ${s} knee is ${(1000 * slope).toFixed(0)} mm above the ankle`);
  }
}

function headOnArm({ clouds, palm }) {
  const gap = Math.min(...['upperarm_l', 'forearm_l'].map(part => gapBetween(clouds[part], null, clouds.head)));
  assert.ok(gap < .003 && gap > -.02, `the head is ${(1000 * gap).toFixed(1)} mm from the arm under it`);
  assert.ok(palm('l').normal.y > .25, 'the palm of the raised arm turns up');
}

function relaxedHands(pose) {
  for (const side of ['left', 'right']) {
    const shape = pose.fingers[side], digits = ['index', 'middle', 'ring', 'pinky'].map(digit => shape[digit]);
    for (const [joint, low, high] of [['mcp', 9, 31], ['pip', 20, 49], ['dip', 8, 24]]) {
      const bends = digits.map(digit => digit[joint]);
      assert.ok(bends.every(bend => bend >= low && bend <= high), `${side} ${joint} bends should stay loose: ${bends.join(', ')}`);
      assert.ok(bends.every((bend, i) => !i || bend > bends[i - 1]), `${side} ${joint} bends should increase towards the little finger`);
    }
    assert.ok(shape.thumb.abduct < 0, 'the thumb relaxes beside the index finger');
  }
}

function clearAirway(human) {
  const touch = createTouch(human), head = human.bones.head.matrixWorld;
  const width = human.bones.eye_l.getWorldPosition(new Vector3()).distanceTo(human.bones.eye_r.getWorldPosition(new Vector3()));
  const lips = touch.resolve(touch.anchor('lips', 'l'), 'l').point;
  const places = [-.27, 0, .27].map(share => lips.clone().add(new Vector3(share * width, 0, 0)).applyMatrix4(head));
  places.push(touch.resolve(touch.anchor('nose', 'l'), 'l').point.applyMatrix4(head));
  let gap = Infinity;
  const point = new Vector3();
  eachWornPoint(human, (part, x, y, z) => {
    if (/^(hand|fingers|forearm)_/.test(part)) for (const place of places) gap = Math.min(gap, point.set(x, y, z).distanceToSquared(place));
  });
  assert.ok(gap > .015 ** 2, `the nearest hand or sleeve is ${(1000 * Math.sqrt(gap)).toFixed(1)} mm from the mouth or nose`);
}

for (const [sex, recipe] of Object.entries(builds)) test(sex + ' lies on the bed and not in it', { skip: !bases && 'set HUMAN_BASES to a folder of generated bases' }, async t => {
  const human = assembleHuman(await loadHuman(join(bases, sex + '_base.glb')), recipe);
  t.after(() => human.dispose());
  const wrists = wristSlices(human);
  for (const way of LYING_WAYS) await t.test(way, () => {
    const options = { way, seed: 4, surface: .5, softness: .05, root: { x: .3, z: -.2, yaw: .6 }, ...['supine', 'reclined'].includes(way) && { arms: 'sides' } }, plan = planLying(human, options);
    human.setPose({ surfaceY: 0 });
    const body = lyingDouble(human);
    body.pose(plan.pose);
    human.setPose(plan.pose);
    human.root.updateMatrixWorld(true);
    // Compare the sampled surface to the posed figure's final height.
    const drop = human.bones.pelvis.getWorldPosition(new Vector3()).y - body.at('pelvis').y;
    const contacts = bedContacts(body, plan, drop, options.softness);
    assert.equal(contacts.length, 0, contacts.join('\n'));
    relaxedHands(plan.pose);
    wrists();
    if (onSide(way)) lyingFeet(human);
    if (way === 'supine') {
      const { yaw } = options.root, left = new Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
      const span = body.at('foot_l').sub(body.at('foot_r')).dot(left);
      assert.ok(span > .13 && span < .28, `the ankles lie ${(1000 * span).toFixed(1)} mm apart`);
      for (const [s, sign] of [['l', 1], ['r', -1]]) {
        const toe = body.at('ball_' + s).sub(body.at('foot_' + s));
        assert.ok(sign * toe.dot(left) > .01, `the ${s} foot falls outward`);
      }
    }
    // Trunk and legs may press the mattress in by its softness, a head its pillow by a good third.
    for (const part of carried[way]) {
      const pillow = part === 'head' && plan.pillow ? .5 * plan.pillow.height : 0;
      // A hand rests on its palm or on its fingers.
      const above = Math.min(plan.support[part], plan.support[part.replace('hand', 'fingers')]);
      assert.ok(above < (part === 'head' ? .003 : .006), `${part} floats ${(1000 * above).toFixed(1)} mm above the bed`);
      assert.ok(plan.support[part] > -.056 - pillow, `${part} sinks ${(-1000 * plan.support[part]).toFixed(1)} mm`);
    }
    for (const [a, b] of apart) {
      const gap = gapBetween(body.clouds[a], null, body.clouds[b]);
      assert.ok(gap > -.014, `${a} is ${(-1000 * gap).toFixed(1)} mm inside ${b}`);
    }
    if (way === 'recovery') {
      headOnArm(body);
      clearAirway(human);
    }
    // The bed as drawn follows the body: nothing of the trunk is left under or over its top.
    const { points } = body.clouds.pelvis;
    let least = Infinity;
    for (let i = 0; i < points.length; i += 3) least = Math.min(least, points[i + 1] + drop - plan.pressed(points[i], points[i + 2]));
    assert.ok(Math.abs(least) < .012, `the pelvis is ${(1000 * least).toFixed(1)} mm off the dent under it`);
    assert.ok(Math.abs(plan.mattress(.3 + 3, -.2) - .5) < 1e-9, 'the mattress is untouched far away');
    if (way === 'supine' || way === 'prone') smooth(way, posing(human)(s => human.setPose(plan.evaluate(s).pose)), { to: 1.5, step: 1 / 10, ...touching, fastest: .1 });
  });
  await t.test('a seeded hand rests on the belly and follows the breath', () => {
    const lie = seed => planLying(human, { seed, way: 'supine', arms: 'one_belly' });
    const first = lie(1);
    assert.deepEqual(first.pose, lie(1).pose);
    assert.notDeepEqual(first.pose, lie(2).pose);
    human.setPose({ surfaceY: 0 });
    const body = lyingDouble(human);
    body.pose(first.pose);
    const s = first.support.hand_l > first.support.hand_r ? 'l' : 'r';
    for (const part of ['hand', 'fingers']) {
      const gap = Math.min(...['chest', 'pelvis'].map(base => gapBetween(body.clouds[part + '_' + s], null, body.clouds[base])));
      assert.ok(gap > -.008 && gap < .012, `the ${part} rest ${(1000 * gap).toFixed(1)} mm from the belly`);
    }
    assert.ok(body.palm(s).normal.y < -.75, 'the palm faces the belly');
    smooth('hand on belly', posing(human)(t => human.setPose(first.evaluate(t).pose)), { to: 4, step: 1 / 10, ...touching });
  });
  await t.test('left and right lie on the other side', () => {
    const face = side => { const plan = planLying(human, { way: 'lateral', side }); human.setPose(plan.pose); human.root.updateMatrixWorld(true); return human.bones.eye_l.getWorldPosition(new Vector3()).y - human.bones.eye_r.getWorldPosition(new Vector3()).y; };
    assert.ok(face('left') < -.04 && face('right') > .04);
  });
});

test('a crowd figure uses the fine skin and clothes for bed contact', { skip: !bases && 'set HUMAN_BASES to a folder of generated bases' }, async t => {
  const human = assembleHuman(await loadHuman(join(bases, 'female_base.glb')), { level: 'crowd', wardrobe: ['basic_top'] });
  t.after(() => human.dispose());
  const plan = planLying(human, { way: 'lateral', pillow: { height: .14 } });
  assert.equal(plan.pillow.height, .14);
  assert.ok(Number.isFinite(plan.support.head) && Number.isFinite(plan.support.chest));
  assert.ok(plan.pressed(plan.pillow.x, plan.pillow.z) > plan.mattress(plan.pillow.x, plan.pillow.z));
  const fine = human.lod[0].find(mesh => mesh.material.name === 'Human_skin');
  assert.equal(fine.visible, false, 'planning must preserve the displayed LOD');
});

test('a short figure rests the belly hand, a broad figure the palms and a tall figure the head', { skip: !bases && 'set HUMAN_BASES to a folder of generated bases' }, async t => {
  for (const [sex, recipe, options] of [
    ['female', { age: 55, heightScale: .93 }, { way: 'supine', arms: 'one_belly', seed: 6 }],
    ['male', { age: 29, heightScale: 1.07, morphs: { weight: -.25 } }, { way: 'recovery', softness: 0, seed: 4 }],
    ['female', { age: 48, build: 'soft' }, { way: 'lateral', side: 'right', arms: 'front', seed: 5 }],
    ['male', { age: 29 }, { way: 'reclined', arms: 'one_lap', backrest: { angle: 40 }, seed: 3 }],
  ]) await t.test(options.way, async t => {
    const human = assembleHuman(await loadHuman(join(bases, sex + '_base.glb')), { ...recipe, wardrobe: night });
    t.after(() => human.dispose());
    const wrists = wristSlices(human), plan = planLying(human, options);
    human.setPose({ surfaceY: 0 });
    const body = lyingDouble(human);
    body.pose(plan.pose);
    human.setPose(plan.pose);
    human.root.updateMatrixWorld(true);
    wrists();
    if (options.way === 'supine' || options.way === 'reclined') {
      const s = plan.support.hand_l > plan.support.hand_r ? 'l' : 'r';
      const up = body.at('neck_01').sub(body.at('pelvis')).normalize();
      const left = body.at('upperarm_l').sub(body.at('upperarm_r')).normalize();
      const front = left.cross(up).normalize();
      assert.ok(body.palm(s).normal.dot(front) < -.72, 'the palm faces the belly');
      const { heel, palm, ulnarHeel, ulnarPalm } = body.armBands(s), cloud = body.clouds['hand_' + s];
      const gap = Math.min(...['chest', 'pelvis'].map(base => gapBetween(cloud, [...heel, ...palm, ...ulnarHeel, ...ulnarPalm], body.clouds[base])));
      assert.ok(gap > -.008 && gap < .012, `the palm or heel is ${(1000 * gap).toFixed(1)} mm from the cloth`);
      if (options.way === 'reclined') {
        const fingers = body.clouds['fingers_' + s];
        const closest = Math.min(...['chest', 'pelvis'].map(base => gapBetween(fingers, null, body.clouds[base])));
        assert.ok(closest > -.008, `the fingers dip ${(-1000 * closest).toFixed(1)} mm into the top or waistband`);
      }
      relaxedHands(plan.pose);
    } else if (options.way === 'recovery') {
      headOnArm(body);
      clearAirway(human);
    }
    if (options.way !== 'supine' && options.way !== 'reclined') {
      const drop = human.bones.pelvis.getWorldPosition(new Vector3()).y - body.at('pelvis').y;
      const contacts = bedContacts(body, plan, drop, options.softness ?? .05);
      assert.equal(contacts.length, 0, contacts.join('\n'));
    }
  });
});
