import assert from 'node:assert/strict';
import test from 'node:test';
import { join } from 'node:path';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createEveryday } from 'parametric-human/props/everyday';
import { planDining, planManipulation } from 'parametric-human/solvers';
import { daily, smooth } from './support/continuity.mjs';

const items = ['flask', 'coffee', 'notebook', 'laptop'];

for (const [family, hand] of [['male', 'left'], ['female', 'right']]) {
  test('an adult can hold each prop in the ' + hand + ' hand', { skip: !process.env.HUMAN_BASES }, async t => {
    const base = await loadHuman(join(process.env.HUMAN_BASES, family + '_base.glb'));
    const human = assembleHuman(base, { level: { name: 'crowd', body: 'full' } });
    t.after(() => human.dispose());
    for (const name of items) {
      const prop = createEveryday(name, { level: 'live', hand });
      t.after(() => prop.dispose());
      const sign = hand === 'right' ? -1 : 1;
      const position = [name === 'notebook' ? .16 * sign : 0, 1.14, .565];
      const plan = name === 'coffee' ? planDining(human, prop.object, { hand, mode: 'seated' })
        : planManipulation(human, prop.object, { hand, ...(name === 'flask' ? {} : { position }) });
      smooth(name, seconds => {
        prop.apply(plan.sample(seconds));
        return { centre: prop.root.position.clone(), axis: new Vector3(0, .1, 0).applyQuaternion(prop.root.quaternion) };
      }, { to: plan.duration, step: 1 / 20, ...daily });
      prop.apply(plan.sample(0));
      const first = prop.root.position.clone();
      prop.apply(plan.sample(plan.duration / 2));
      assert.ok(first.distanceTo(prop.root.position) > .02, name);
      if (prop.object.handles[0].part === 'board') {
        for (const fraction of [.25, .5, .75, 1]) {
          prop.apply(plan.sample(plan.duration * fraction));
          assert.ok(Math.abs(prop.root.position.y - position[1]) < .0001, name + ' stays on the counter');
        }
      }
      prop.apply(plan.sample(0));
      assert.ok(first.distanceTo(prop.root.position) < 1e-5, name);
    }
  });
}
