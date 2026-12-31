// A rider who shows where the bicycle will turn.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createBicycle } from 'parametric-human/props/activities';
import { evaluateBikeRide, planBikeRide } from 'parametric-human/solvers/bike-ride';
import { brakeLever } from '../src/shared/bicycle.mjs';
import { posing, smooth } from './support/continuity.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const folder = process.env.HUMAN_BASES, needs = { skip: !folder && 'set HUMAN_BASES' }, v = (x, y, z) => new Vector3(x, y, z), stand = assembleHuman(syntheticHuman());
const bend = (radius, time = 5) => ({ duration: 11, turns: [{ time, seconds: 2, radius, signal: true }] });

// Fails when the hand jumps off the bar or back on, or the look back snaps round.
test('a signal moves without a jump, and one second gives one pose', () => {
  const plan = planBikeRide({ skeleton: stand.skeleton, yaw: .6, ...bend(8) }), pose = posing(stand)(t => evaluateBikeRide(stand.skeleton, plan, t));
  smooth('signal', t => { const places = pose(t), hub = evaluateBikeRide(stand.skeleton, plan, t).origin; return Object.fromEntries(Object.entries(places).map(([name, p]) => [name, name.endsWith('turn') ? p : p.clone().sub(hub)])); }, { to: 6, step: 1 / 25, fastest: 7 });
});

test('a signal without time for it, out of the saddle or in another bend is refused', () => {
  const no = (options, say) => assert.throws(() => planBikeRide({ skeleton: stand.skeleton, duration: 20, ...options }), say);
  no(bend(8, 2), /A signal needs/);
  no({ ...bend(8, 9), standing: [{ time: 4, seconds: 3 }] }, /in the saddle/);
  no({ turns: [{ time: 2, seconds: 2, radius: 8 }, { time: 7, seconds: 2, radius: -8, signal: true }] }, /upright/);
  no({ ...bend(8, 9), stops: [{ time: 5, seconds: 2 }] }, /stop/);
});

for (const [family, radius] of [['female', -8], ['male', 8]]) {
  // Fails when the wrong arm goes out, when it hangs or points ahead, when the hand is
  // late or lands beside its place, and when it goes through the bar or the lever.
  test(`${family}: the arm on the side of the bend goes out level and is back before the lean`, needs, async t => {
    const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { wardrobe: ['hoodie', 'chinos', 'runner'] }); t.after(() => human.dispose());
    const { skeleton, bones } = human, plan = planBikeRide({ skeleton, ...bend(radius) }), bicycle = createBicycle(plan), side = radius > 0 ? 'right' : 'left', s = side[0], k = radius > 0 ? -1 : 1, p = v(), grip = plan.bike.grips[side];
    const look = time => { bicycle.update(evaluateBikeRide(skeleton, plan, time)); human.root.updateMatrixWorld(true); bicycle.group.updateMatrixWorld(true); return bicycle.group.getObjectByName('bicycle-steering'); };
    const own = (time, name) => look(time).worldToLocal(bones[name].getWorldPosition(v()));
    const before = own(1, 'hand_' + s), fingers = own(1, 'ring_03_' + s), other = own(1, 'hand_' + (s === 'l' ? 'r' : 'l'));
    for (const time of [5, 6.5]) { assert.ok(own(time, 'hand_' + s).distanceTo(before) < .003, 'the hand is not back at ' + time); assert.ok(own(time, 'ring_03_' + s).distanceTo(fingers) < .003); }
    look(3.45);
    const at = name => bones[name].getWorldPosition(v()), arm = at('hand_' + s).sub(at('upperarm_' + s)), point = at('middle_03_' + s).sub(at('hand_' + s)).normalize();
    assert.ok(k * arm.x > .85 * arm.length() && Math.abs(arm.y) < .15 * arm.length(), 'the arm points to ' + arm.toArray().map(x => x.toFixed(2)));
    assert.ok(k * point.x > .9, 'the hand is bent away from the arm');
    assert.ok(own(3.45, 'hand_' + (s === 'l' ? 'r' : 'l')).distanceTo(other) < .003, 'the other hand let go');
    const skin = human.lod[0].filter(m => /Human_skin/.test(m.material.name)).map(mesh => { const { skinIndex, position } = mesh.geometry.attributes, ids = []; for (let i = 0; i < position.count; i++) if (new RegExp(`^(index|middle|ring|pinky)_0[23].*_${s}$`).test(skeleton.bones[skinIndex.getX(i)].name)) ids.push(i); return { mesh, ids }; });
    const { a, b, radius: thick } = brakeLever(side), way = b.clone().sub(a);
    for (const from of [2.05, 4.3]) for (let time = from; time < from + .6; time += .05) {
      const steering = look(time); let lever = 1, bar = 1;
      for (const { mesh, ids } of skin) for (const i of ids) {
        steering.worldToLocal(mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld)).sub(grip);
        if (Math.abs(p.x) < .05) bar = Math.min(bar, Math.hypot(p.y, p.z) - plan.bike.gripRadius);
        p.sub(a); lever = Math.min(lever, p.distanceTo(way.clone().multiplyScalar(Math.min(1, Math.max(0, p.dot(way) / way.lengthSq())))) - thick);
      }
      assert.ok(lever > -.007 && bar > -.006, `fingers ${(1000 * lever).toFixed(1)} mm from the lever, ${(1000 * bar).toFixed(1)} mm from the bar at ${time.toFixed(2)} s`);
    }
    bicycle.dispose();
  });
}
