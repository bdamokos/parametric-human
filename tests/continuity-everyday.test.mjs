import assert from 'node:assert/strict';
import test from 'node:test';
import { join } from 'node:path';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createEveryday } from 'parametric-human/props/everyday';
import { planDining, planManipulation } from 'parametric-human/solvers';
import { createIdleLife } from 'parametric-human/solvers';
import { evaluateClosePose, planClosePose } from 'parametric-human/solvers/close-pose';
import { evaluateDoor, planDoor } from 'parametric-human/solvers/doors';
import { planFixture } from 'parametric-human/solvers/fixtures';
import { PHYSIO_GESTURES, planGesture } from 'parametric-human/solvers/gestures-physio';
import { LYING_WAYS, planLying } from 'parametric-human/solvers/lying';
import { daily, posing, smooth, touching } from './support/continuity.mjs';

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

const folder = process.env.HUMAN_BASES, options = { skip: !folder && 'set HUMAN_BASES to the folder with the GLB files' };
const wardrobe = ['oxford_shirt', 'chinos', 'court_sneaker'];
async function dressed(run, sex = 'female') {
  const human = assembleHuman(await loadHuman(join(folder, sex + '_base.glb')), { wardrobe });
  try { await run(human, posing(human)); } finally { human.dispose(); }
}

test('yawns, coughs, sneezes and stretches are continuous', options, () => dressed((human, posed) => {
  for (const kind of PHYSIO_GESTURES) {
    const plan = planGesture(human, { kind, pose: { surfaceY: 0 } });
    // The head and the arm of a sneeze are quicker than daily movements.
    // For `memory` see gestures-physio.test.mjs.
    smooth(kind, posed(t => human.setPose(plan.pose(t))), { to: plan.duration, step: 1 / 20, ...touching, fastest: 5, memory: 1e-5 });
  }
}));

test('idle life at a fixture is continuous', options, () => dressed((human, posed) => {
  const life = createIdleLife({ seed: 2 });
  for (const fixture of ['toilet', 'basin']) {
    const { pose } = planFixture(human, { fixture });
    smooth(fixture, posed(t => human.setPose(life.sample(t, { pose }).pose)), { to: 2, step: 1 / 10, ...daily });
  }
}));

test('a way through a door is continuous for the person and the leaf', options, () => dressed((human, posed) => {
  for (const [opens, type] of [['push', 'lever'], ['pull', 'pull_bar']]) {
    const plan = planDoor(human, { door: { opens, handle: { type } }, start: { distance: 1.5 } });
    let door;
    const read = posed(t => { door = evaluateDoor(human, plan, t); });
    smooth(opens, t => ({ ...read(t), leaf: door.angle, handle: door.handle }), { to: plan.duration, step: 1 / 20, ...touching, fastest: 200 });
  }
}));

test('the breath of somebody who lies down is continuous', options, () => dressed((human, posed) => {
  for (const way of LYING_WAYS) {
    const plan = planLying(human, { way, seed: 1 });
    smooth(way, posed(t => human.setPose(plan.evaluate(t).pose)), { to: 4, step: 1 / 10, ...touching });
  }
}));

test('two people in contact move without jumps', options, () => dressed(a => dressed((b, posedB) => {
  const posedA = posing(a);
  for (const kind of ['embrace', 'dance_hold', 'assisted_rise']) {
    const plan = planClosePose(a, b, { kind });
    for (const posed of [posedA, posedB]) smooth(kind, posed(t => evaluateClosePose(plan, t)), { ...touching, to: plan.duration, step: 1 / 8, jump: 1e-3, memory: 1e-5 });
  }
}, 'male')));
