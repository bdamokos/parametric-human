import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { Box3, Vector3 } from 'three';
import { assembleHuman, library } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createStreet, streetWear } from 'parametric-human/props/street';
import { planManipulation } from 'parametric-human/solvers';
import { firstCrossing } from './support/clearance.mjs';
import { daily, smooth } from './support/continuity.mjs';

for (const [id, piece] of Object.entries(streetWear)) library.accessories.register(id, piece);
for (const level of ['crowd', 'live', 'preview']) {
  test('basket meets the floor and its grip at ' + level, t => {
    const p = createStreet('basket', { level });
    t.after(() => p.dispose());
    const box = new Box3().setFromObject(p.root, true), rail = p.object.parts[0];
    assert.ok(Math.abs(box.min.y) < .002, 'basket floor ' + box.min.y);
    assert.ok(Math.abs(box.max.y - rail.center[1] - rail.radius) < .001);
  });
}

for (const [family, hand, cut] of [['male', 'left', 'straight'], ['female', 'right', 'fitted']]) {
  test('street props on the ' + cut + ' outfit', { skip: !process.env.HUMAN_BASES }, async t => {
    const base = await loadHuman(join(process.env.HUMAN_BASES, family + '_base.glb'));
    for (const level of ['crowd', 'live', 'preview']) {
      const h = assembleHuman(base, { level, wardrobe: [{ id: 'oxford_shirt', cut }, 'pleated_trousers', 'derby'],
        accessories: Object.keys(streetWear) });
      try {
        h.setPose({ surfaceY: 0 });
        h.root.updateMatrixWorld(true);
        const meshes = h.lod[0], body = meshes.filter(m => /^(Human_skin|Garment_top|Garment_bottom)$/.test(m.material.name));
        for (const id of Object.keys(streetWear)) {
          const item = meshes.filter(m => m.name.startsWith('Accessory_' + id));
          assert.ok(item.length && body.length);
          if (id === 'mirrorless') {
            const camera = item.find(m => m.name.startsWith('Accessory_mirrorless_body_'));
            const neck = h.bones.neck_01.getWorldPosition(new Vector3());
            const centre = new Box3().setFromObject(camera, true).getCenter(new Vector3());
            assert.ok(neck.y - centre.y > .20, 'strap rests at the nape with the camera below the collar');
          }
          for (const mesh of item) {
            const hit = firstCrossing(body, [mesh]);
            if (hit) assert.fail([family, level, hit.meshA.name, mesh.name, hit.point.toArray()].join(' '));
          }
        }
        if (level !== 'live') continue;
        h.setPose({ surfaceY: 0 });
        const basket = createStreet('basket');
        t.after(() => basket.dispose());
        const plan = planManipulation(h, basket.object, { hand, position: [hand === 'right' ? -.245 : .245, .767, .411] });
        const centre = t => new Vector3().fromArray(plan.sample(t).moving.position);
        assert.ok(centre(0).distanceTo(centre(plan.duration / 2)) > .04, 'basket lifts with the hand');
        smooth('basket', seconds => {
          const { moving } = plan.sample(seconds);
          return { centre: new Vector3().fromArray(moving.position) };
        }, { to: plan.duration, step: 1 / 20, ...daily });
      } finally {
        h.dispose();
      }
    }
  });
}
