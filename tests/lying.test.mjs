// People who lie down: carried by the bed, no limb inside another part, and
// breathing without a jump.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { lyingDouble, gapBetween } from '../src/solvers/lying-body.mjs';
import { LYING_WAYS, planLying } from '../src/solvers/lying.mjs';
import { posing, smooth, touching } from './support/continuity.mjs';

test('nonsense is refused before anything moves', () => {
  const refused = (options, pattern) => assert.throws(() => planLying(null, options), pattern);
  refused({ way: 'upside' }, /Expected supine/);
  refused({ side: 'up' }, /left or right/);
  refused({ way: 'supine', side: 'left' }, /Leave out side/);
  refused({ softness: 5 }, /softness/);
  refused({ arms: 'juggling' }, /Expected sides/);
  refused({ pillow: { height: 2 } }, /pillow height/);
  refused({ pillow: { depth: 1 } }, /Unknown option depth/);
  refused({ backrest: { angle: 40 } }, /Only reclined/);
  refused({ way: 'reclined', backrest: { angle: 90 } }, /backrest angle/);
  refused({ way: 'prone', knees: true }, /knees/);
  refused({ root: { yaw: '1' } }, /finite root/);
  refused({ matress: 1 }, /Unknown option matress/);
});

const bases = process.env.HUMAN_BASES, night = ['long_sleeve', 'joggers'];
const builds = { female: { hair: 'pixie', build: 'soft', wardrobe: night }, male: { hair: 'textured_crop', heightScale: 1.05, wardrobe: night } };
// What must be carried by the bed in each way. What lies on the body is not listed.
const carried = {
  supine: ['pelvis', 'chest', 'head', 'calf_l', 'calf_r', 'foot_l', 'foot_r', 'hand_l', 'hand_r'],
  prone: ['pelvis', 'chest', 'head', 'calf_l', 'calf_r', 'foot_l', 'foot_r', 'hand_l', 'hand_r'],
  lateral: ['pelvis', 'shoulder_l', 'head', 'forearm_l', 'hand_l', 'thigh_l', 'calf_l', 'foot_l'],
  curled: ['pelvis', 'shoulder_l', 'head', 'forearm_l', 'hand_l', 'thigh_l', 'calf_l', 'foot_l'],
  recovery: ['pelvis', 'shoulder_l', 'forearm_l', 'hand_l', 'calf_l', 'foot_l', 'calf_r'],
  reclined: ['pelvis', 'chest', 'head', 'calf_l', 'calf_r', 'foot_l', 'foot_r'],
};
const apart = [...['l', 'r'].flatMap(s => ['forearm_', 'hand_', 'fingers_'].flatMap(p => ['chest', 'pelvis', 'head'].map(q => [p + s, q]))), ['calf_l', 'calf_r'], ['foot_l', 'foot_r'], ['calf_r', 'thigh_l'], ['calf_l', 'thigh_r'], ['hand_l', 'hand_r'], ['forearm_l', 'forearm_r']];

for (const [sex, recipe] of Object.entries(builds)) test(sex + ' lies on the bed and not in it', { skip: !bases && 'set HUMAN_BASES to a folder of generated bases' }, async t => {
  const human = assembleHuman(await loadHuman(join(bases, sex + '_base.glb')), recipe);
  t.after(() => human.dispose());
  for (const way of LYING_WAYS) await t.test(way, () => {
    const options = { way, seed: 4, surface: .5, softness: .05, root: { x: .3, z: -.2, yaw: .6 }, ...way === 'supine' && { arms: 'sides' } }, plan = planLying(human, options);
    human.setPose({ surfaceY: 0 });
    const body = lyingDouble(human);
    body.pose(plan.pose);
    human.setPose(plan.pose);
    human.root.updateMatrixWorld(true);
    // The double leaves out the longer legs of a figure, so take its height from the figure.
    const drop = human.bones.pelvis.getWorldPosition(new Vector3()).y - body.at('pelvis').y;
    // Trunk and legs may press the mattress in by its softness, a head its pillow by a good third.
    for (const part of carried[way]) {
      const pillow = part === 'head' && plan.pillow ? .5 * plan.pillow.height : 0;
      // A hand rests on its palm or on its fingers.
      const above = Math.min(plan.support[part], plan.support[part.replace('hand', 'fingers')]);
      assert.ok(above < .006, `${part} floats ${(1000 * above).toFixed(1)} mm above the bed`);
      assert.ok(plan.support[part] > -.056 - pillow, `${part} sinks ${(-1000 * plan.support[part]).toFixed(1)} mm`);
    }
    for (const [a, b] of apart) {
      const gap = gapBetween(body.clouds[a], null, body.clouds[b]);
      assert.ok(gap > -.014, `${a} is ${(-1000 * gap).toFixed(1)} mm inside ${b}`);
    }
    // Without a pillow the head lies on the lower arm or on the floor.
    if (way === 'recovery') {
      const least = Math.min(plan.support.head, ...['upperarm_l', 'forearm_l', 'hand_l'].map(part => gapBetween(body.clouds[part], null, body.clouds.head)));
      assert.ok(least < .006, `nothing carries the head, by ${(1000 * least).toFixed(1)} mm`);
    }
    // The bed as drawn follows the body: nothing of the trunk is left under or over its top.
    const { points } = body.clouds.pelvis;
    let least = Infinity;
    for (let i = 0; i < points.length; i += 3) least = Math.min(least, points[i + 1] + drop - plan.pressed(points[i], points[i + 2]));
    assert.ok(Math.abs(least) < .012, `the pelvis is ${(1000 * least).toFixed(1)} mm off the dent under it`);
    assert.ok(Math.abs(plan.mattress(.3 + 3, -.2) - .5) < 1e-9, 'the mattress is untouched far away');
    if (way === 'supine' || way === 'prone') smooth(way, posing(human)(s => human.setPose(plan.evaluate(s).pose)), { to: 1.5, step: 1 / 10, ...touching, fastest: .1 });
  });
  await t.test('the same seed lies the same way and another one does not', () => {
    const lie = seed => JSON.stringify(planLying(human, { seed, way: 'supine', arms: 'sides' }).pose);
    assert.equal(lie(1), lie(1));
    assert.notEqual(lie(1), lie(2));
  });
  await t.test('left and right lie on the other side', () => {
    const face = side => { const plan = planLying(human, { way: 'lateral', side }); human.setPose(plan.pose); human.root.updateMatrixWorld(true); return human.bones.eye_l.getWorldPosition(new Vector3()).y - human.bones.eye_r.getWorldPosition(new Vector3()).y; };
    assert.ok(face('left') < -.04 && face('right') > .04);
  });
});
