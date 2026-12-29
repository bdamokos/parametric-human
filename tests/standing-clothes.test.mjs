import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createIdleLife, planStanding } from 'parametric-human/solvers';
import { sampleStance } from '../src/solvers/motor-variability.mjs';
import { settled } from '../src/solvers/standing.mjs';
import { planHandUse } from '../src/solvers/standing-hands.mjs';
import { release } from './support/release.mjs';
import { sinking } from './support/sinking.mjs';

const bases = process.env.HUMAN_BASES, loaded = {};
const at = (human, name) => human.bones[name].getWorldPosition(new Vector3());
const mm = distance => (1000 * distance).toFixed(1);
async function dress(family, wardrobe, recipe = {}) {
  const base = await (loaded[family] ??= loadHuman(join(bases, family + '_base.glb')));
  const human = assembleHuman(base, { level: 'live', wardrobe, ...recipe });
  release(human);
  return human;
}

for (const [wardrobe, seed] of [
  [['shirt_dress', 'chelsea_boot'], 101],
  [['shift_dress', 'penny_loafer'], -5],
  [['basic_top', 'pleated_skirt', 'court_sneaker'], 12],
  [['basic_top', 'jeans', 'court_sneaker'], -5],
]) test(`clasped hands and forearms clear the drawn ${wardrobe.at(-2)}`, { skip: !bases }, async t => {
  const human = await dress('female', wardrobe);
  const standing = planStanding(human, { seed, uses: ['clasp'] });
  const usual = settled(sampleStance(0, { seed, habit: standing.habit, restlessness: 0 }).load);
  let deepest = 0, sleeveDepth = 0;
  for (const load of [-.65, 0, .65]) {
    const life = createIdleLife({ seed, standing, way: 1, restlessness: 0, lean: () => ({ load: load - usual }) });
    human.setPose(life.sample(8, { pose: { surfaceY: 0 } }).pose);
    const { hands, sleeves } = sinking(human);
    deepest = Math.max(deepest, hands);
    sleeveDepth = Math.max(sleeveDepth, sleeves);
    assert.ok(hands < .003 && sleeves < .003, `load ${load}: hands ${mm(hands)} mm and sleeves ${mm(sleeves)} mm into cloth`);
    const gap = at(human, 'middle_01_l').distanceTo(at(human, 'middle_01_r'));
    assert.ok(gap < .085, `the hands separate by ${mm(gap)} mm`);
  }
  t.diagnostic(`Skin ${mm(deepest)} mm and sleeves ${mm(sleeveDepth)} mm into cloth across the three loads`);
});

test('both tucked hands find the upper arm above the crook of a thick coat', { skip: !bases }, async t => {
  const human = await dress('male', ['peacoat', 'jeans'], { build: 'soft' });
  const pose = (_, joints) => human.setPose({ surfaceY: 0, joints });
  const way = planHandUse(human, 'crossed', { side: 'right', manner: 'both', pose });
  const { joints, fingers } = way.keys.at(-1);
  human.setPose({ surfaceY: 0, joints: { ...way.body, ...joints }, fingers });
  const rises = [['l', 'r'], ['r', 'l']].map(([side, other]) => {
    const elbow = at(human, 'lowerarm_' + other), upper = at(human, 'upperarm_' + other).sub(elbow);
    const rise = at(human, 'middle_01_' + side).sub(elbow).dot(upper.normalize());
    assert.ok(rise > .1, `${side} knuckles are only ${mm(rise)} mm above the opposite elbow`);
    return mm(rise);
  });
  assert.ok(way.strain < .045, `the coat pushes the fold out of a usable stance by ${mm(way.strain)} mm`);
  t.diagnostic(`Knuckles ${rises.join(' and ')} mm above the opposite elbows, strain ${mm(way.strain)} mm`);
});

test('the sleeves of a heavy figure in a jumper give against the ribs', { skip: !bases }, async () => {
  const bare = await dress('male', [], { build: 'soft' });
  const clothed = await dress('male', ['cable_sweater', 'jeans'], { build: 'soft' });
  for (const human of [bare, clothed]) human.setPose({});
  for (const side of ['l', 'r']) {
    const spread = Math.abs(at(clothed, 'hand_' + side).x) - Math.abs(at(bare, 'hand_' + side).x);
    assert.ok(spread < .031, `${side} hand hangs ${mm(spread)} mm further out in the jumper`);
    const upper = at(clothed, 'lowerarm_' + side).sub(at(clothed, 'upperarm_' + side));
    const hang = upper.angleTo(new Vector3(0, -1, 0));
    assert.ok(hang < .25, `${side} arm stands ${(hang * 180 / Math.PI).toFixed(1)} degrees off the torso`);
  }
  const { hands, sleeves } = sinking(clothed);
  assert.ok(hands < .005 && sleeves < .005, `hands ${mm(hands)} mm and sleeves ${mm(sleeves)} mm into the trunk`);
});
