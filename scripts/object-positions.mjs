// Optional sweep. Run with HUMAN_BASES set and node --test scripts/object-positions.mjs.
// Use --test-name-pattern to select one object or stature while fitting a new grip.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { OBJECTS } from 'parametric-human/props/objects';
import { planManipulation } from 'parametric-human/solvers';
import { readObject } from '../src/solvers/object-motion.mjs';
import { checkGripTransitions } from '../tests/support/arm-speed.mjs';
import { smooth } from '../tests/support/continuity.mjs';

const figures = [
  ['female', 'short', {}],
  ['female', 'average', { build: 'lean' }],
  ['female', 'tall', { build: 'broad', proportions: { hand: 1.06 } }],
  ['male', 'short', { build: 'soft', proportions: { hand: .95 } }],
  ['male', 'average', { build: 'athletic' }],
  ['male', 'tall', {}],
];
const hip = { raise: 91, abduct: 6 }, knee = { flex: 95 };
const seated = { seat: true, surfaceY: .45, joints: { hip_l: hip, hip_r: hip, knee_l: knee, knee_r: knee } };
const arms = ['l', 'r'].flatMap(s => ['upperarm_', 'lowerarm_', 'hand_'].map(n => n + s));
const heights = { key: [.95, 1, 1.05], lever: [1, 1.05, 1.1], switch: [1, 1.05, 1.1] };
const quadrupod = structuredClone(OBJECTS.pen);
quadrupod.handles[0].style = 'quadrupod';
const examples = { ...OBJECTS, quadrupod };

for (const [family, stature, recipe] of figures) {
  const who = stature + ' ' + family;
  test(who, async t => {
    const base = await loadHuman(join(process.env.HUMAN_BASES, family + '_base.glb'));
    const human = assembleHuman(base, {
      ...recipe, ...(stature === 'average' ? {} : { stature }),
      level: { name: 'crowd', body: 'full' }, wardrobe: ['long_sleeve', 'trousers'],
    });
    t.after(() => human.dispose());
    for (const [name, object] of Object.entries(examples)) for (const hand of ['left', 'right']) {
      const wall = heights[name], bottom = wall ? 0 : readObject(object, hand).baseY;
      const label = [who, name, hand].join(' ');
      await t.test(label, async group => {
        const ordinary = planManipulation(human, object, { hand });
        const [x, y, z] = ordinary.sample(0).fixed.position;
        const expected = wall ? wall[1] : .90;
        assert.ok(Math.abs(y + bottom - expected) < 1e-6, 'default height for ' + label);
        for (const height of wall ?? [.72, .76, .85, .90, .95]) {
          const place = label + ' at ' + height + ' m';
          await group.test(place, () => {
            const position = [x, height - bottom, z];
            const plan = Math.abs(y - position[1]) < 1e-8 ? ordinary :
              planManipulation(human, object, { hand, position, pose: height <= .76 ? seated : {} });
            assert.ok(Math.abs(plan.sample(0).fixed.position[1] + bottom - height) < 1e-6);
            checkGripTransitions(human, plan);
            // Probe both arms. A different solver may place the unloaded
            // hand on the sheet or raise the opposite shoulder to help.
            smooth(place, time => {
              plan.sample(time);
              return Object.fromEntries(arms.map(n => [n, human.bones[n].getWorldPosition(new Vector3())]));
            }, { to: plan.duration, step: 1 / 30, fastest: 3 });
          });
        }
      });
    }
  });
}
