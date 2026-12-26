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

for (const [family, build, stature, stance, heels, side, bottomId, pickup] of [
  ['female', 'soft', 'short', 'crouch', 'flat', 'right', 'jeans', true],
  ['male', 'athletic', 'tall', 'crouch', 'raised', 'left', 'chinos', true],
  ['male', 'broad', 'average', 'kneel', 'flat', 'right', 'trousers', true],
  ['female', 'lean', 'average', 'stoop', 'flat', 'left', 'a_line_skirt', true],
  ['female', 'athletic', 'average', 'crouch', 'flat', 'left', 'pleated_skirt', false],
]) test(stance + ' in ' + bottomId + ' on a translated and turned floor', { skip: !folder && 'set HUMAN_BASES' }, async t => {
  const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), {
    build, stature, wardrobe: ['basic_top', bottomId, 'court_sneaker'],
  });
  t.after(() => human.dispose());
  const position = { x: .6, y: .13, z: -.8 }, yaw = -.53;
  const motion = createFloorMotion(human, { stance, side, heels, pickup, position, yaw });
  const sample = t => motion.sample(t * motion.duration);
  const start = sample(0), middle = sample(.56);
  assert.ok(start.hips.y - middle.hips.y > (stance === 'stoop' ? .13 : .21));
  const select = name => human.lod[0].filter(m => m.material.name === name);
  const skin = select('Human_skin'), cloth = select('Garment_bottom'), shoes = select('Garment_feet');
  assert.ok(skin.length && cloth.length && shoes.length);
  for (const [name, foot] of Object.entries(middle.feet)) {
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
  const hit = firstCrossing(skin, cloth);
  assert.ok(!hit, 'skin crosses fabric at ' + hit?.point.toArray());
  if (pickup) {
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
