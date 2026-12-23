import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { OBJECTS } from '../src/props/objects.mjs';
import { planManipulation } from '../src/solvers/manipulation.mjs';
import { readObject } from '../src/solvers/object-motion.mjs';
import { objectContact } from './support/object-contact.mjs';

test('a return stroke frees the hand without winding the cap backwards', () => {
  const path = readObject(OBJECTS.jar);
  let prev = path.at(0), resets = 0;
  for (let i = 1; i <= 240; i++) {
    const next = path.at(path.duration * i / 240);
    assert.ok(next.angle >= prev.angle);
    if (prev.open < .45 && next.open >= .45) resets++;
    if (next.open > 0 && prev.open > 0) assert.equal(next.angle, prev.angle);
    prev = next;
  }
  assert.equal(resets, 2);
  assert.ok(Math.abs(prev.angle - Math.PI * .75) < 1e-8);
});

test('rejects a missing handle and a return stroke about the wrong axis', () => {
  assert.throws(() => readObject({ ...OBJECTS.jar, handles: [{ part: 'rim' }] }), /Unknown handle/);
  assert.throws(() => readObject({ ...OBJECTS.jar, motion: { ...OBJECTS.jar.motion, axis: [1, 0, 0] } }), /coaxial/);
});

const folder = process.env.HUMAN_BASES;
if (folder) for (const [family, hand] of [['male', 'left'], ['female', 'right']]) {
  test(family + ' keeps the lower hand on the jar as the upper hand twists and lifts', async t => {
    const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), {
      wardrobe: ['long_sleeve', 'trousers'],
    });
    t.after(() => human.dispose());
    const plan = planManipulation(human, OBJECTS.jar, { hand });
    const check = time => {
      const frame = plan.sample(time);
      for (const [side, { part, open }] of Object.entries(frame.hands)) {
        const gaps = objectContact(human, side, OBJECTS.jar.parts, frame);
        for (const [id, digits] of Object.entries(gaps)) {
          for (const [digit, gap] of Object.entries(digits))
            assert.ok(gap > -.001, `${side} ${digit} in ${id} by ${-gap} at ${time}`);
        }
        if (open === 0) {
          assert.ok(Math.abs(gaps[part].thumb) < .001, `${side} thumb off ${part}`);
          assert.ok(Math.min(gaps[part].index, gaps[part].middle) < .001, `${side} fingers off ${part}`);
        }
      }
      return human.bones['hand_' + hand[0]].matrixWorld.clone();
    };
    const contact = check(plan.contact);
    check(plan.release);
    check((plan.contact + plan.release) / 2);
    check(plan.contact - .22);
    assert.ok(check(plan.contact).equals(contact));
  });
}
