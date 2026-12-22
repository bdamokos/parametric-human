// The figures of a plan against the outlines it was made with.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { closestPair, createMeetingActor, describeWalker, measureOutline, planPassing, trackAt } from 'parametric-human/solvers';
import { placeOutline } from '../src/solvers/outline.mjs';
import { crossingTest } from './support/clearance.mjs';

const bases = process.env.HUMAN_BASES, wear = { female: { hair: 'bob', wardrobe: ['pintuck_blouse', 'jeans', 'court_sneaker'] }, male: { hair: 'short', wardrobe: ['oxford_shirt', 'pleated_trousers', 'derby'] } };

test('people who turn past each other stay inside their outlines and clear of each other', { skip: !bases && 'HUMAN_BASES is not set' }, async t => {
  const humans = [], point = new Vector3();
  for (const sex of ['female', 'male']) {
    const human = assembleHuman(await loadHuman(join(bases, `${sex}_base.glb`)), { ...wear[sex], level: 'live' });
    t.after(() => human.dispose());
    human.setPose({ surfaceY: 0 });
    humans.push(human);
  }
  const people = humans.map((human, i) => describeWalker(human, measureOutline(human), { seed: 9 + i, from: i ? 'end' : 'start', enter: .3 * i }));
  const plan = planPassing({ people, path: [{ x: 0, z: 0 }, { x: 0, z: 8 }], width: 1, duration: 14 }), actors = humans.map((human, i) => createMeetingActor(human, plan.people[i], { people: plan.people }));
  const { gap, time } = closestPair(plan);
  assert.ok(gap > 0, 'the plan itself has a gap');
  for (const seconds of [time - 1.1, time - .5, time - .2, time, time + .3]) {
    actors.forEach(act => act(seconds));
    humans.forEach((human, i) => {
      human.root.updateMatrixWorld(true);
      const parts = placeOutline(people[i].outline, trackAt(plan.people[i], seconds));
      let most = 0, where = '';
      for (const mesh of human.lod[0]) for (let k = 0; k < mesh.geometry.attributes.position.count; k += 5) {
        mesh.localToWorld(mesh.getVertexPosition(k, point));
        let out = Infinity;
        for (const [x, z, u, w, r, low, high] of parts) if (point.y > low - .03 && point.y < high + .03) {
          const a = u - x, b = w - z, along = a * a + b * b, s = along ? Math.min(1, Math.max(0, ((point.x - x) * a + (point.z - z) * b) / along)) : 0;
          out = Math.min(out, Math.hypot(point.x - x - s * a, point.z - z - s * b) - r);
        }
        if (out > most) [most, where] = [out, `${mesh.material.name} at ${point.toArray().map(v => v.toFixed(2))}`];
      }
      assert.ok(most < .045, `${where} is ${(100 * most).toFixed(1)} cm outside the outline at ${seconds.toFixed(1)} s`);
    });
    const hit = crossingTest(humans[0].lod[0])(humans[1].lod[0]);
    assert.ok(!hit, `they cross at ${seconds.toFixed(1)} s`);
  }
});
