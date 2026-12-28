import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { diningObject } from 'parametric-human/props/dining';
import { createKioskProps } from 'parametric-human/props/kiosk';
import { createObjectProp, OBJECTS } from 'parametric-human/props/objects';
import { createWhiteCane } from 'parametric-human/props/white-cane';
import { createCaneWalk, createFloorMotion, createKioskReach, createLean, planDining, planManipulation } from 'parametric-human/solvers';
import { eating } from '../src/solvers/meal-motion.mjs';
import { readObject } from '../src/solvers/object-motion.mjs';
import { daily, posing, smooth, touching, walking } from './support/continuity.mjs';

test('the wrist releases a lid and regrips without a jump', () => {
  const path = readObject(OBJECTS.jar);
  smooth('jar', t => {
    const { handRotation, open, offset } = path.at(t);
    return { turn: new Vector3(0, 0, 1).applyQuaternion(handRotation), open, offset };
  }, { to: path.duration, fastest: { turn: 8, open: 12, offset: 3 } });
});

// A continuous handle path can hide a change of elbow at the wrist limit.
for (const name of ['jar', 'glass']) {
  test('the posed arms stay continuous through the ' + name + ' grip', { skip: !process.env.HUMAN_BASES }, async t => {
    const base = await loadHuman(join(process.env.HUMAN_BASES, 'male_base.glb'));
    const figure = assembleHuman(base, { level: { name: 'crowd', body: 'full' } });
    t.after(() => figure.dispose());
    const hand = 'left', object = name === 'jar' ? OBJECTS.jar : diningObject('glass', hand);
    const plan = name === 'jar' ? planManipulation(figure, object, { hand })
      : planDining(figure, object, { hand, mode: 'seated' });
    const prop = createObjectProp(object);
    t.after(() => prop.dispose());
    const pose = posing(figure)(seconds => prop.apply(plan.sample(seconds)));
    smooth(name, seconds => ({ ...pose(seconds), object: prop.moving.position.clone(),
      rim: new Vector3(.03, 0, 0).applyQuaternion(prop.moving.quaternion),
    }), { to: plan.duration, step: 1 / 30, ...daily });
  });
}

test('the knife, fork and lips move continuously across bites', () => {
  const path = readObject(diningObject('cut'));
  smooth('meal', t => {
    const move = path.at(t), pose = { joints: { spine: {} }, gaze: { weight: 1, headWeight: 1 } };
    eating(pose, move);
    return { knife: move.offset, fork: move.support.offset, lips: pose.morphs.expr_lip_seal };
  }, { to: path.duration, fastest: { knife: 3, fork: 3, lips: 40 } });
});

// Each controller poses the figure by itself, with the skin of a real hand.
test('crouches, leans, taps at a reader and a walk with a white cane are continuous', { skip: !process.env.HUMAN_BASES }, async t => {
  const figure = assembleHuman(await loadHuman(join(process.env.HUMAN_BASES, 'female_base.glb')), { wardrobe: ['basic_top', 'trousers'] });
  t.after(() => figure.dispose());
  const moves = {
    'a bag from the floor': () => [createFloorMotion(figure, { stance: 'kneel', side: 'right', pickup: true }), daily],
    'a lean on a counter': () => [createLean(figure, { kind: 'counter', hands: 'forearms' }), { fastest: .5 }],
    'a card at a reader': () => [createKioskReach(figure, { props: createKioskProps({ mode: 'card', stance: 'wheelchair' }) }), touching],
    'a white cane': () => [createCaneWalk(figure, { createProp: createWhiteCane, targetPos: { x: 0, z: 2 } }), walking],
  };
  for (const [name, make] of Object.entries(moves)) {
    const [motion, limits] = make();
    smooth(name, posing(figure)(seconds => motion.sample(seconds)), { to: motion.duration, step: .2, ...limits });
    motion.dispose();
  }
});
