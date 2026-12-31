import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createFloorMotion } from '../src/solvers/floor.mjs';
import { firstCrossing } from './support/clearance.mjs';
import { objectContact } from './support/object-contact.mjs';

const folder = process.env.HUMAN_BASES;
const point = b => b.getWorldPosition(new Vector3());
const props = [{ id: 'loop', type: 'cylinder', radius: .012, height: .16, horizontal: true, center: [0, .21, 0] }];

test('a misspelt or impossible stance is refused before moving any joints', () => {
  assert.throws(() => createFloorMotion({ meta: {} }), /adult/);
  assert.throws(() => createFloorMotion({ meta: { stage: 'adult' }, disposed: true }), /adult/);
  const adult = { meta: { stage: 'adult' } };
  assert.throws(() => createFloorMotion(adult, { stanse: 'kneel' }), /stanse/);
  assert.throws(() => createFloorMotion(adult, { stance: 'kneel', heels: 'raised' }), RangeError);
  assert.throws(() => createFloorMotion(adult, { duration: 0 }), RangeError);
  assert.throws(() => createFloorMotion(adult, { side: 'near' }), RangeError);
});

// Only vertices referenced by drawn triangles can touch the floor.
function bottom(meshes, near) {
  let y = Infinity;
  const p = new Vector3();
  for (const mesh of meshes) for (const i of new Set(mesh.geometry.index.array)) {
    mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
    if (p.distanceToSquared(near) < .24 ** 2) y = Math.min(y, p.y);
  }
  return y;
}

for (const [family, build, stature, stance, heels, side, bottomId, pickup, pregnancy = 0] of [
  ['female', 'soft', 'short', 'crouch', 'flat', 'right', 'jeans', true],
  ['male', 'athletic', 'tall', 'crouch', 'raised', 'left', 'chinos', true],
  ['male', 'broad', 'average', 'kneel', 'flat', 'right', 'trousers', true],
  ['female', 'lean', 'average', 'stoop', 'flat', 'left', 'a_line_skirt', true],
  ['female', 'athletic', 'average', 'crouch', 'flat', 'left', 'pleated_skirt', false],
  ['female', 'lean', 'short', 'crouch', 'flat', 'left', 'trousers', true, 36],
  ['female', 'soft', 'average', 'kneel', 'flat', 'right', 'jeans', true, 36],
]) test(stance + ' in ' + bottomId + (pregnancy ? ' in week ' + pregnancy : '') + ' on a translated and turned floor', { skip: !folder && 'set HUMAN_BASES' }, async t => {
  const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), {
    build, stature, pregnancy, wardrobe: ['basic_top', bottomId, 'court_sneaker'],
  });
  t.after(() => human.dispose());
  const position = { x: .6, y: .13, z: -.8 }, yaw = -.53;
  const motion = createFloorMotion(human, { stance, side, heels, pickup, position, yaw });
  const sample = t => motion.sample(t * motion.duration);
  const start = sample(0), middle = sample(.56);
  assert.ok(start.hips.y - middle.hips.y > (stance === 'stoop' ? .13 : .21));
  assert.equal(middle.held, pickup);
  const select = name => human.lod[0].filter(m => m.material.name === name);
  const skin = select('Human_skin'), cloth = select('Garment_bottom'), shoes = select('Garment_feet');
  assert.ok(skin.length && cloth.length && shoes.length);
  for (const [name, foot] of Object.entries(middle.feet)) {
    if (!pickup || name !== side) {
      const arm = middle.arms[name];
      const forearm = arm.position.clone().sub(arm.elbow);
      assert.ok(forearm.angleTo(arm.fingerDir) < .32, 'unsupported hand folds at the wrist');
    }
    const ankle = point(human.bones['foot_' + name[0]]);
    assert.ok(ankle.distanceTo(foot.ankle) < .0001, 'overextended leg ' + name);
    const gap = bottom(shoes, ankle) - position.y;
    assert.ok(gap > -.001 && gap < .002, 'sole gap ' + gap);
    if (foot.patch === 'flat') assert.ok(start.feet[name].ankle.distanceTo(ankle) < .0001);
    if (stance === 'crouch') assert.ok(foot.kneeFlex > 1.98 && foot.kneeFlex < 2.64);
  }
  if (stance === 'kneel') {
    const gap = bottom([...cloth, ...skin], point(human.bones['calf_' + side[0]])) - position.y;
    assert.ok(Math.abs(gap) < .001, 'clothed knee gap ' + gap);
  }
  // Folding from the hips should leave the knees either side of the trunk.
  // Estimate the load line from the posed joints, in the floor frame. A
  // crouch that sends the hips too far back tips behind the heels.
  if (stance === 'crouch') {
    const trunk = point(human.bones.neck_01).lerp(middle.hips, .52);
    const load = trunk.multiplyScalar(.5).addScaledVector(point(human.bones.head), .08);
    for (const [name, foot] of Object.entries(middle.feet)) {
      assert.ok(foot.knee.distanceTo(point(human.bones.spine_02)) > .155);
      load.addScaledVector(foot.hip.clone().lerp(foot.knee, .43), .10)
        .addScaledVector(foot.knee.clone().lerp(foot.ankle, .43), .06)
        .addScaledVector(middle.arms[name].elbow, .05);
    }
    const ahead = load.sub(new Vector3(position.x, position.y, position.z))
      .dot(new Vector3(-Math.sin(yaw), 0, Math.cos(yaw)));
    assert.ok(ahead > -.045 && ahead < .245, 'load line outside the shoes ' + ahead);
  }
  const hit = firstCrossing(skin, cloth);
  assert.ok(!hit, 'skin crosses fabric at ' + hit?.point.toArray());
  if (pickup) {
    // A hard switch from the floor constraint to the palm can make an
    // otherwise accurate grip jump in position or roll at the hand-off.
    const before = motion.sample(motion.contact - 1e-5), after = motion.sample(motion.contact + 1e-5);
    assert.ok(before.object.position.distanceTo(after.object.position) < .001);
    assert.ok(before.object.quaternion.angleTo(after.object.quaternion) < .005);
    assert.ok(before.arms[side].elbow.distanceTo(after.arms[side].elbow) < .001);
    const floor = start.object.position;
    for (const u of [.38, .44, .51, .55999, .56, .64, .79, 1]) {
      const { held, object } = sample(u);
      const moving = { position: object.position.toArray(), rotation: object.quaternion.toArray() };
      const { loop } = objectContact(human, side, props, { moving });
      assert.ok(Math.min(...Object.values(loop)) > -.0012, 'finger inside handle at ' + u + ' ' + JSON.stringify(loop));
      if (held) assert.ok(Math.max(loop.index, loop.middle, loop.thumb) < .0012, 'lost contact at ' + u);
      if (u <= .56) assert.ok(floor.distanceTo(object.position) < .001, 'jump at grasp ' + floor.distanceTo(object.position));
      if (u === 1) assert.ok(object.position.y > floor.y + .42);
    }
  }
  const again = sample(.56);
  for (const name of ['left', 'right']) assert.ok(again.arms[name].position.distanceTo(middle.arms[name].position) < 1e-6);
  motion.dispose();
  assert.throws(() => motion.sample(0), /disposed/);
});

// The front of the trunk, and how far it goes into thighs that are as thick as
// they are while the figure stands. Near the hip belly and thigh always meet.
function bellyInThighs(human) {
  const { bones } = human, skin = human.lod[0].filter(m => m.material.name === 'Human_skin'), p = new Vector3(), points = [];
  human.setPose({ surfaceY: 0 });
  const hip = point(bones.thigh_l).y, back = point(bones.spine_01).z;
  const along = side => {
    const from = point(bones['thigh_' + side]), axis = point(bones['calf_' + side]).sub(from), length = axis.length();
    axis.divideScalar(length);
    return q => { const t = q.sub(from).dot(axis); return [t / length, Math.sqrt(Math.max(0, q.lengthSq() - t * t))]; };
  };
  const thighs = ['l', 'r'].map(side => ({ side, at: along(side), radii: Array.from({ length: 14 }, () => []) }));
  for (const mesh of skin) {
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
    for (let i = 0; i < position.count; i++) {
      let most = 0;
      for (let k = 1; k < 4; k++) if (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, most)) most = k;
      const { name } = mesh.skeleton.bones[skinIndex.getComponent(i, most)], place = () => mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
      if (/^(pelvis|spine_0)/.test(name)) { if (place().z > back + .05 && p.y > hip + .02) points.push([mesh, i]); continue; }
      const thigh = /^thigh/.test(name) && thighs.find(({ side }) => name.endsWith('_' + side));
      if (!thigh) continue;
      const [t, r] = thigh.at(place());
      if (t >= 0 && t < 1) thigh.radii[Math.floor(14 * t)].push(r);
    }
  }
  for (const thigh of thighs) thigh.radii = thigh.radii.map(list => list.sort((a, b) => a - b)[list.length >> 1] ?? 0);
  return () => {
    let deepest = 0;
    for (const { side, radii } of thighs) {
      const at = along(side);
      for (const [mesh, i] of points) {
        const [t, r] = at(mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld));
        if (t >= .3 && t < 1) deepest = Math.max(deepest, radii[Math.floor(14 * t)] - r);
      }
    }
    return deepest;
  };
}

// The stances were made for a flat belly: at term both thighs went 7 to 9 cm into it.
for (const [family, weeks, limit] of [['female', 38, .045], ['female', 26, .062], ['male', 34, .06]]) test(`the thighs of a ${family} figure in week ${weeks} go beside the belly`, { skip: !folder && 'set HUMAN_BASES' }, async t => {
  const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { pregnancy: weeks });
  t.after(() => human.dispose());
  const depth = bellyInThighs(human);
  for (const stance of ['crouch', 'stoop', 'kneel']) for (const pickup of [true, false]) {
    const motion = createFloorMotion(human, { stance, pickup });
    for (const u of [.3, .4, .5, .7]) {
      motion.sample(u * motion.duration);
      const deep = depth();
      assert.ok(deep < limit, `${stance} at ${u}: ${Math.round(1000 * deep)} mm`);
    }
    motion.dispose();
  }
});

// The hem stayed up in the crease of the lap and came out through the front of
// the shirt, inside out. Look at the belly from the front, on a grid of 8 mm.
for (const [family, pregnancy, wardrobe] of [['female', 37, ['long_sleeve', 'jeans', 'derby']], ['male', 28, ['basic_top', 'trousers', 'shoes']]]) test(`a ${wardrobe[0]} keeps its hem beneath the belly in week ${pregnancy}, ${family}`, { skip: !folder && 'set HUMAN_BASES' }, async t => {
  const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { pregnancy, wardrobe }), motion = createFloorMotion(human, { pickup: true });
  t.after(() => human.dispose());
  motion.sample(motion.contact);
  const top = human.lod[0].filter(mesh => mesh.material.name.startsWith('Garment_top')), middle = point(human.bones.pelvis), grid = .008, front = new Map(), corners = [0, 1, 2].map(() => new Vector3()), normal = new Vector3();
  for (const mesh of top) for (let i = 0, { array } = mesh.geometry.index; i < array.length; i += 3) {
    corners.forEach((corner, j) => mesh.getVertexPosition(array[i + j], corner).applyMatrix4(mesh.matrixWorld).sub(middle));
    const [a, b, c] = corners, across = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
    if (!across) continue;
    normal.subVectors(b, a).cross(c.clone().sub(a));
    const range = axis => [Math.ceil(Math.max(-.1, Math.min(a[axis], b[axis], c[axis])) / grid), Math.floor(Math.min(.1, Math.max(a[axis], b[axis], c[axis])) / grid)], [x0, x1] = range('x'), [y0, y1] = range('y');
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
      const [u, v] = [x * grid, y * grid], q = ((u - a.x) * (c.y - a.y) - (c.x - a.x) * (v - a.y)) / across, r = ((b.x - a.x) * (v - a.y) - (u - a.x) * (b.y - a.y)) / across;
      if (q < 0 || r < 0 || q + r > 1) continue;
      const z = a.z + q * (b.z - a.z) + r * (c.z - a.z), key = x + ',' + y;
      if (!(front.get(key)?.z > z)) front.set(key, { z, inside: normal.z < 0 });
    }
  }
  const inside = [...front.values()].filter(cell => cell.inside).length;
  assert.ok(front.size > 200, `only ${front.size} places on the belly`);
  assert.ok(inside < 8, `the inside shows at ${inside} of ${front.size} places`);
});
