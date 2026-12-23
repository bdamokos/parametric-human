// The figures of a plan against the outlines it was made with.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test, { after } from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { closestPair, createMeetingActor, describeWalker, measureOutline, outlineGap, planPassing, planQueue, trackAt } from 'parametric-human/solvers';
import { placeOutline } from '../src/solvers/outline.mjs';
import { outlineAt, TICK } from '../src/solvers/track.mjs';
import { crossingTest } from './support/clearance.mjs';

const bases = process.env.HUMAN_BASES, wear = { female: { hair: 'bob', wardrobe: ['pintuck_blouse', 'jeans', 'court_sneaker'] }, male: { hair: 'short', wardrobe: ['oxford_shirt', 'pleated_trousers', 'derby'] } };

// A woman, a man, a woman and a man, each assembled when first asked for.
const cast = [], figure = i => cast[i] ??= (async sex => {
  const human = assembleHuman(await loadHuman(join(bases, `${sex}_base.glb`)), { ...wear[sex], level: 'live' });
  human.setPose({ surfaceY: 0 });
  return human;
})(i % 2 ? 'male' : 'female');
const figures = count => Promise.all(Array.from({ length: count }, (_, i) => figure(i)));
after(async () => (await Promise.all(cast)).forEach(human => human.dispose()));
const options = { skip: !bases && 'HUMAN_BASES is not set' };

test('people who turn past each other stay inside their outlines', options, async () => {
  const humans = await figures(2), point = new Vector3();
  const people = humans.map((human, i) => describeWalker(human, measureOutline(human), { seed: 9 + i, from: i ? 'end' : 'start', enter: .3 * i }));
  const plan = planPassing({ people, path: [{ x: 0, z: 0 }, { x: 0, z: 8 }], width: 1, duration: 14 }), actors = humans.map((human, i) => createMeetingActor(human, plan.people[i], { people: plan.people }));
  const { gap, time } = closestPair(plan);
  assert.ok(gap > 0, 'the plan itself has a gap');
  for (const seconds of [time - 1.1, time - .4, time]) {
    actors.forEach(act => act(seconds));
    humans.forEach((human, i) => {
      human.root.updateMatrixWorld(true);
      const parts = placeOutline(people[i].outline, trackAt(plan.people[i], seconds));
      let most = 0, where = '';
      for (const mesh of human.lod[0]) for (let k = 0; k < mesh.geometry.attributes.position.count; k += 7) {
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
  }
});

test('sixty people in a queue and sixty in a corridor never touch', options, async () => {
  const humans = await figures(4);
  for (const human of humans) human.setPose({ surfaceY: 0, root: { x: 0, z: 0, yaw: 0 } });
  const looks = humans.slice(0, 2).map(human => describeWalker(human, measureOutline(human)));
  const crowd = more => Array.from({ length: 60 }, (_, i) => ({ ...looks[i % 2], seed: 10 + i, ...more(i) }));
  const plans = {
    corridor: planPassing({ people: crowd(i => ({ from: i * 7 % 3 ? 'start' : 'end', enter: 2 * i })), path: [{ x: 0, z: 0 }, { x: 0, z: 14 }], width: 1.5, duration: 120 }),
    queue: planQueue({ people: crowd(i => i > 39 && { arrive: 4 * (i - 39) }), path: [{ x: 0, z: 0 }, { x: 0, z: -9 }, { x: 1.6, z: -9 }, { x: 1.6, z: 0 }, { x: 3.2, z: 0 }, { x: 3.2, z: -20 }], exit: [{ x: -1.2, z: .2 }, { x: -6, z: -1 }], entrance: [{ x: 6, z: -22 }, { x: 3.2, z: -21 }], service: 5, duration: 120 }),
  };
  for (const [name, plan] of Object.entries(plans)) {
    // The moment at which each two come closest, and the closest of those on figures.
    const closest = new Map();
    for (let k = 0; k < plan.duration / TICK; k++) for (let i = 0; i < 60; i++) for (let j = 0; j < i; j++) {
      const a = outlineAt(plan.people[i], k), b = a && outlineAt(plan.people[j], k);
      if (!b || Math.hypot(a.x - b.x, a.z - b.z) > 1.2) continue;
      const gap = outlineGap(a, b, closest.get(60 * i + j)?.gap);
      if (gap < (closest.get(60 * i + j)?.gap ?? Infinity)) closest.set(60 * i + j, { gap, k, i, j });
    }
    const list = [...closest.values()].sort((a, b) => a.gap - b.gap);
    assert.ok(list.length > 50, `only ${list.length} pairs of the ${name} come close`);
    assert.ok(list[0].gap > 0, `${list[0].i} and ${list[0].j} of the ${name} touch at ${list[0].k * TICK} s`);
    for (const { k, i, j } of list.slice(0, 5)) {
      const pair = [humans[i % 2], humans[2 + j % 2]];
      [i, j].forEach((n, m) => {
        createMeetingActor(pair[m], plan.people[n], { people: plan.people })(k * TICK);
        pair[m].root.updateMatrixWorld(true);
      });
      assert.ok(!crossingTest(pair[0].lod[0])(pair[1].lod[0]), `${i} and ${j} of the ${name} cross at ${(k * TICK).toFixed(1)} s`);
    }
  }
});
