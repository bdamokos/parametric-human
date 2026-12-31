// Sleeves beside a bicycle: heavy adults in thick clothes, who have the least room for them.
// Apart from bike-mount.test.mjs because each of these figures takes much memory.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { assembleHuman, createHelperDriver, library } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { evaluateBikeMount, planBikeMount } from 'parametric-human/solvers/bike-mount';
import { planBikeRide } from 'parametric-human/solvers/bike-ride';
import { evaluateBikeWalk, planBikeWalk } from 'parametric-human/solvers/bike-walk';
import { enableWardrobeStyling } from 'parametric-human/wardrobe/styling';
import { registerWorkwear } from 'parametric-human/wardrobe/workwear';
import { sinking } from './support/sinking.mjs';

registerWorkwear(library);
enableWardrobeStyling();
const folder = process.env.HUMAN_BASES, needs = { skip: !folder && 'set HUMAN_BASES' };

// Fails when a sleeve goes through a belly or a coat: broad trunks leave the least room for it.
// Only in the last half second two thick layers may press on each other: there the pose is
// that of a ride at a stop, 28 mm deep on the man in a peacoat.
const bellies = [['male', 'a heavy man in a closed peacoat', ['basic_top', 'peacoat', 'jeans', 'derby']], ['male', 'a heavy man in an open field jacket', ['basic_top', { id: 'field_jacket', open: true }, 'chinos', 'runner']], ['female', 'a heavy woman in an open puffer jacket', ['breton', { id: 'puffer_jacket', open: true }, 'jeans', 'runner']]];
for (const [family, who, wardrobe] of bellies) test(who + ' keeps both sleeves out of the belly while getting on and pushing', needs, async t => {
  const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { build: 'soft', wardrobe }), drive = createHelperDriver(human); t.after(() => human.dispose());
  const [ride, low] = [false, true].map(stepThrough => planBikeRide({ skeleton: human.skeleton, stepThrough, duration: 13, stops: [{ time: 0, seconds: 2 }] }));
  for (const [name, evaluate, plan, step] of [['over', evaluateBikeMount, planBikeMount({ ride }), .25], ['through', evaluateBikeMount, planBikeMount({ ride: low }), .6], ['pushing', evaluateBikeWalk, planBikeWalk({ ride, route: [[3, -12], [3, -8], [0, -4]], turnRadius: 2 }), 1.5]]) for (let s = 0; s <= plan.duration; s += step) {
    evaluate(human.skeleton, plan, s); drive();
    const { sleeves, hands } = sinking(human), most = name !== 'pushing' && s > plan.duration - .5 ? .035 : .015;
    assert.ok(sleeves < most && hands < .01, `a sleeve is ${(1000 * sleeves).toFixed(0)} mm in the trunk and a hand ${(1000 * hands).toFixed(0)} mm, ${name} at ${s.toFixed(2)} s`);
  }
});
