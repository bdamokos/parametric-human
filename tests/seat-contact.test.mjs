import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { evaluateSitToStandPose, planSitToStand } from 'parametric-human/solvers';
import { clothedBody, patchGap } from '../src/shared/seat-contact.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const seated = t => {
  const figure = assembleHuman(syntheticHuman(), { wardrobe: ['a_line_skirt'] });
  t.after(() => figure.dispose());
  const plan = planSitToStand({ skeleton: figure.skeleton, direction: 'sit', assistance: 'thigh_push' });
  evaluateSitToStandPose(figure.skeleton, plan, plan.duration);
  return { figure, at: name => new Vector3().setFromMatrixPosition(figure.bones[name].matrixWorld) };
};

// Most of the skin of a hand is passed over, by how near a group of points can
// come at the very least. A bound that is too high would let a finger into the lap.
test('a hand finds the cloth nearest to it as if every point had been looked at', t => {
  const { figure: { skeleton, bones }, at } = seated(t), hip = at('thigh_l'), knee = at('calf_l'), along = knee.clone().sub(hip);
  const surface = clothedBody(skeleton, 0).thigh(hip.clone().lerp(knee, .6), new Vector3(0, 1, 0).projectOnPlane(along).normalize(), along.length());
  const plain = Object.assign(p => surface(p), { level: surface.level }), { hand_l: hand } = bones;
  let found = 0;
  for (let k = 0; k < 60; k++) {
    // The hand over the thigh, above the cloth and in it, and turned about.
    const goal = hip.clone().lerp(knee, .45 + .02 * (k % 9)).add(new Vector3(.03 * Math.sin(k), .12 - .0022 * k, .03 * Math.cos(k)));
    hand.position.copy(hand.parent.worldToLocal(goal));
    hand.rotateY(.3 * k);
    skeleton.bones[0].updateMatrixWorld(true);
    const gap = patchGap(skeleton, 'l', surface);
    assert.equal(gap, patchGap(skeleton, 'l', plain), 'place ' + k);
    if (Number.isFinite(gap)) found++;
  }
  assert.ok(found > 25, found + ' looks came near the cloth');
});

// A relief of the clothes holds only the cloth above the points asked for so
// far, and all figures draw theirs on the same sheets.
test('how deep an elbow lies in the cloth does not depend on what was asked before', t => {
  const { figure: { skeleton }, at } = seated(t), hip = at('thigh_l'), knee = at('calf_l'), side = new Vector3(1, 0, 0), front = new Vector3(0, 0, 1);
  const points = Array.from({ length: 400 }, (_, i) => hip.clone().lerp(knee, (i % 25) / 24).add(new Vector3(.07 * Math.sin(i), .12 - .24 * i / 400, .05 * Math.cos(1.7 * i))));
  const ask = list => { const { depth } = clothedBody(skeleton, 0).depth(side, front); return new Map(list.map(p => [p, depth(p, 1)])); };
  const down = ask(points), up = ask([...points].reverse());
  for (const p of points) assert.equal(down.get(p), up.get(p));
  const turned = [side, front].map(v => v.clone().applyAxisAngle(new Vector3(0, 1, 0), .4));
  const mine = clothedBody(skeleton, 0).depth(side, front).depth, theirs = clothedBody(seated(t).figure.skeleton, 0).depth(...turned).depth;
  for (const p of points) {
    assert.equal(mine(p, 1), down.get(p), 'with another figure in turns');
    theirs(p, 1);
  }
  assert.ok([...down.values()].filter(d => d > 0 && d < .06).length > 40, 'too few points lie in the cloth');
});
