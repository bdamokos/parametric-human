import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { Quaternion, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { planDining } from 'parametric-human/solvers';
import { diningObject } from 'parametric-human/props/dining';
import { createObjectProp } from 'parametric-human/props/objects';
import { handSkin } from '../src/shared/hand-contact.mjs';
import { lipReader } from '../src/solvers/rim.mjs';
import { partDistance } from '../src/solvers/part-distance.mjs';
import { objectContact } from './support/object-contact.mjs';
import { cover } from './support/cover.mjs';

const folder = process.env.HUMAN_BASES;
const cases = cover({ name: ['spoon', 'fork', 'cut', 'snack', 'glass', 'mug', 'bottle', 'takeaway'],
  family: ['male', 'female'], hand: ['left', 'right'], mode: ['standing', 'seated'] }, {
  fixed: [
    { name: 'cut', mode: 'seated', family: 'female', hand: 'left' },
    { name: 'mug', mode: 'seated', family: 'male', hand: 'right' },
    { name: 'spoon', mode: 'seated', family: 'male', hand: 'right' },
    { name: 'takeaway', mode: 'walking' }, { name: 'bottle', mode: 'walking' },
  ],
});

if (folder) for (const { name, family, hand, mode } of cases) {
  test(mode + ' with ' + name + ' keeps the working end and its holder together', async t => {
    const figure = name === 'spoon' ? { level: 'live', build: 'broad', proportions: { hand: 1.08 } }
      : { level: { name: 'crowd', body: 'full' } };
    const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), {
      ...figure, wardrobe: ['long_sleeve', 'trousers'],
    });
    t.after(() => human.dispose());
    const object = diningObject(name, hand);
    const plan = planDining(human, object, { hand, mode });
    const prop = createObjectProp(object);
    t.after(() => prop.dispose());
    const sample = time => {
      const frame = plan.sample(time);
      prop.apply(frame);
      for (const [side, { part, open }] of Object.entries(frame.hands)) {
        const gaps = objectContact(human, side, object.parts, frame);
        for (const [id, digits] of Object.entries(gaps)) {
          for (const [d, gap] of Object.entries(digits))
            assert.ok(gap > -.001, `${side} ${d} in ${id} by ${-gap} at ${time}`);
        }
        if (!open) for (const d of ['thumb', 'index'])
          assert.ok(Math.abs(gaps[part][d]) < .001, `${side} ${d} off ${part}`);
      }
      return frame;
    };
    const middle = (plan.contact + plan.release) / 2;
    const frame = sample(middle);
    if (object.motion.type === 'cut') {
      const front = sample(.6).moving.position, back = sample(1).moving.position;
      assert.ok(Math.abs(front[2] - back[2]) > .035);
      assert.ok(frame.fixed.position[1] > plan.tableY && frame.fixed.position[1] < plan.tableY + .02);
      assert.ok(frame.fixed.position[0] !== frame.moving.position[0]);
    } else if (object.motion.type === 'bite') {
      const piece = prop.root.getObjectByName('bite');
      assert.equal(piece.visible, false);
      sample(1.2);
      assert.ok(piece.visible && human.mouth.opening > 8);
      // The centre of a roll is well outside the mouth. The bite itself
      // should be between the lips before it disappears.
      const { upper, lower } = lipReader(human)();
      const bite = piece.getWorldPosition(new Vector3());
      assert.ok(upper.lerp(lower, .5).distanceTo(bite) < .015, 'food misses the mouth');
      if (name === 'spoon') {
        // The large thumb can lose its one point of support when the
        // mesh switches. Measure the drawn shaft and the second skin.
        const mesh = human.lod[1].find(m => m.material.name === 'Human_skin');
        const { skinIndex, skinWeight } = mesh.geometry.attributes;
        const inverse = prop.moving.matrixWorld.clone().invert().multiply(mesh.matrixWorld);
        const shaft = partDistance([object.parts.find(p => p.id === 'shaft')]), p = new Vector3();
        let nearest = Infinity;
        for (let i = 0; i < skinIndex.count; i++) {
          let thumb = 0;
          for (let j = 0; j < 4; j++) {
            const bone = human.skeleton.bones[skinIndex.getComponent(i, j)];
            if (bone.name.startsWith('thumb_') && bone.name.endsWith('_' + hand[0])) thumb += skinWeight.getComponent(i, j);
          }
          if (thumb > .5) nearest = Math.min(nearest, shaft(mesh.getVertexPosition(i, p).applyMatrix4(inverse).toArray()).gap);
        }
        assert.ok(Math.abs(nearest) < .001, 'coarse thumb to spoon gap ' + nearest);
      }
      const chewing = sample(2.16);
      assert.ok(chewing.eaten === 1 && human.mouth.jaw !== 0);
    } else {
      assert.equal(frame.approach, 1);
      const part = object.parts.find(p => p.id === object.motion.rim);
      const inverse = new Quaternion().fromArray(frame.moving.rotation).invert();
      const centre = new Vector3().fromArray(frame.moving.position);
      const offset = new Vector3().fromArray(part.center);
      const face = human.lod[0].find(m => m.material.name === 'Human_skin');
      const chart = face.geometry.attributes.uv1, p = new Vector3();
      let lip = Infinity, clearance = Infinity;
      for (let i = 0; i < chart.count; i++) {
        const x = 4 * (chart.getX(i) - .5), y = 4 * (chart.getY(i) - .5), r = Math.hypot(x, y);
        if (r < .95 || r > 2.3) continue;
        face.getVertexPosition(i, p).applyMatrix4(face.matrixWorld).sub(centre).applyQuaternion(inverse).sub(offset);
        const radial = Math.hypot(p.x, p.z) - part.radius;
        if (r < 1.15 && y > 0) lip = Math.min(lip, Math.hypot(radial, p.y - part.height / 2));
        if (r > 1.2) clearance = Math.min(clearance, Math.max(radial, Math.abs(p.y) - part.height / 2));
      }
      assert.ok(lip < .001, 'rim misses lower lip');
      assert.ok(clearance > 0, 'vessel meets face beyond the lips');
      const start = sample(plan.contact), finish = sample(plan.release);
      assert.ok(finish.fill < start.fill);
      if (mode === 'walking') {
        assert.ok(finish.walking.pelvis.z - start.walking.pelvis.z > 1);
        assert.ok(finish.moving.position[2] - start.moving.position[2] > 1);
      } else {
        assert.deepEqual(finish.moving.position, start.moving.position);
        assert.equal(finish.moving.position[1], plan.tableY);
        const { mesh, sources } = handSkin(human.skeleton, hand), p = new Vector3();
        for (const i of sources) {
          mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
          assert.ok(p.y >= plan.tableY - .001, 'hand through the tabletop');
        }
      }
    }
    assert.deepEqual(sample(middle).moving, frame.moving);
  });
}
