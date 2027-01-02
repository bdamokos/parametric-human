// Skirts on a bicycle: over the frame, not through it, and what the cloth lies on is the
// bicycle that is drawn.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createBicycle } from 'parametric-human/props/activities';
import { bikeMotion } from 'parametric-human/solvers/bike-cloth';
import { planBikeMount } from 'parametric-human/solvers/bike-mount';
import { planBikeRide, riddenAt } from 'parametric-human/solvers/bike-ride';
import { planBikeWalk } from 'parametric-human/solvers/bike-walk';
import { createClothOver } from 'parametric-human/solvers/cloth-over';
import { solidsOf } from '../src/shared/cloth-net.mjs';
import { solidsIn } from '../src/shared/solids.mjs';
import { placed } from './support/showing.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const bases = process.env.HUMAN_BASES, skip = !bases && 'set HUMAN_BASES to a folder of generated bases';
const planned = ({ skeleton }, more = {}) => { const ride = planBikeRide({ skeleton, duration: 4, stops: [{ time: 0, seconds: 1.8 }], ...more }); return [planBikeMount({ ride }), ride]; };

test('the solids of a bicycle are where it is drawn, with either frame', () => {
  const human = assembleHuman(syntheticHuman(), { wardrobe: ['basic_top', 'trousers', 'shoes'] }), p = new Vector3();
  for (const stepThrough of [false, true]) {
    const plans = planned(human, { stepThrough }), { solids } = bikeMotion(human, plans), all = solidsOf({ list: solidsIn(solids.map(({ part, ...solid }) => solid)).list }), prop = createBicycle(plans[1]);
    let seen = 0, off = 0;
    prop.group.updateMatrixWorld(true);
    const into = prop.group.matrixWorld.clone().invert();
    prop.group.getObjectByName('bicycle-frame').traverse(mesh => {
      if (!mesh.isMesh || !/_(saddle|fender)$/.test(mesh.material.name)) return;
      const { position } = mesh.geometry.attributes;
      for (let i = 0; i < position.count; i++) { p.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld).applyMatrix4(into); seen++; if (!all.against(p.x, p.y, p.z, .004, true)) off++; }
    });
    assert.ok(seen > 200 && off < .02 * seen, `${off} of ${seen} points of saddle and mudguard are beside the solids`);
    prop.dispose();
  }
  human.dispose();
});

// Fails when the cloth lies on a bicycle beside the drawn one in any part of the way, or
// when the ride begins anew after a rolling start instead of carrying on.
test('the bicycle under the cloth is the drawn one while somebody pushes it, gets on, rides and gets off', () => {
  const human = assembleHuman(syntheticHuman(), { wardrobe: ['pleated_skirt'] }), ride = planBikeRide({ skeleton: human.skeleton, duration: 12, stops: [{ time: 0, seconds: 1.8 }, { time: 10 }] }), end = riddenAt(ride, ride.duration).at(new Vector3());
  for (const start of ['standing', 'rolling']) {
    const mount = planBikeMount({ ride, start }), { x, z } = mount.start.position;
    const plans = [planBikeWalk({ mount, route: [[x + 2, z - 5], [x, z - 2.5]] }), mount, ride, planBikeMount({ ride, off: true }), planBikeWalk({ ride, after: true, route: [[end.x, end.z + 2.5]] })];
    const { motion, where } = bikeMotion(human, plans), step = .17; let last;
    for (let t = 0; t <= motion.duration; t += step) {
      const { origin, orientation, speed } = motion.sample(t), { position, quaternion } = where(t).bicycle;
      assert.ok(origin.distanceTo(new Vector3(...position)) < 1e-6 && Math.abs(orientation.toArray().reduce((sum, q, i) => sum + q * quaternion[i], 0)) > 1 - 1e-9, `the bicycle under the cloth is elsewhere at ${t.toFixed(2)} s, ${start}`);
      const way = last ? origin.distanceTo(last.origin) : 0;
      assert.ok(way < .05 + 1.3 * step * Math.max(speed, last?.speed ?? 0), `the bicycle jumps ${way.toFixed(2)} m at ${t.toFixed(2)} s, ${start}`);
      last = { origin: origin.clone(), speed };
    }
  }
  // After a rolling way off the walk sets off from where that ends.
  for (const start of ['standing', 'rolling']) {
    const mount = planBikeMount({ ride, start }), off = planBikeMount({ ride, off: true, end: 'rolling' }), { x, z } = off.start.position, { motion, where } = bikeMotion(human, [mount, ride, off, planBikeWalk({ mount: off, after: true, route: [[x, z + 2.5]] })]), step = .05; let last;
    for (let t = 0; t <= motion.duration; t += step) {
      const { origin, speed } = motion.sample(t), { position } = where(t).bicycle, way = last ? origin.distanceTo(last.origin) : 0;
      assert.ok(origin.distanceTo(new Vector3(...position)) < 1e-6 && way < .02 + 1.3 * step * Math.max(speed, last?.speed ?? 0), `the bicycle jumps ${way.toFixed(2)} m at ${t.toFixed(2)} s, ${start} and rolling off`);
      assert.ok(!last || origin.z > last.origin.z - .005, `the bicycle goes back at ${t.toFixed(2)} s, ${start} and rolling off`);
      last = { origin: origin.clone(), speed };
    }
  }
  human.dispose();
});

test('getting on or pushing comes first: cloth starts on somebody who stands', () => {
  const human = assembleHuman(syntheticHuman(), { wardrobe: ['pleated_skirt'] }), [mount, ride] = planned(human);
  for (const plans of [[ride], [], [planBikeMount({ ride: planBikeRide({ skeleton: human.skeleton, duration: 12, stops: [{ time: 11 }] }), off: true })]]) assert.throws(() => bikeMotion(human, plans), TypeError);
  assert.equal(bikeMotion(human, [mount, ride]).motion.duration, mount.duration + ride.duration);
  const long = planBikeRide({ skeleton: human.skeleton, duration: 9, stops: [{ time: 0, seconds: 2 }] }), rolling = planBikeMount({ ride: long, start: 'rolling' });
  assert.equal(bikeMotion(human, [rolling, long]).motion.duration, rolling.duration + long.duration - rolling.joins);
  human.dispose();
});

// Without the bicycle as something to lie on, the top tube comes out through the front of a
// skirt. And a hem that slips over the saddle was thrown from one side of its edge to the
// other: 14 cm in a sixtieth of a second.
test('a skirt goes over the top tube with the leg, and comes along on the ride', { skip }, async () => {
  const human = assembleHuman(await loadHuman(join(bases, 'female_base.glb')), { wardrobe: ['basic_top', 'pleated_skirt', 'court_sneaker'] });
  const [mount, ride] = planned(human), way = bikeMotion(human, [mount, ride]), cloth = createClothOver(human, way), tube = way.solids.find(({ rod }) => rod?.radius === .018).rod;
  for (const t of [mount.duration + .6, cloth.duration]) {
    const { frame: { origin, orientation } } = cloth.sample(t), into = orientation.clone().invert(), a = new Vector3(...tube.a), way = new Vector3(...tube.b).sub(a), u = new Vector3(), v = new Vector3(), w = new Vector3();
    human.root.updateMatrixWorld(true);
    let through = 0, far = 0;
    for (const mesh of human.lod[0].filter(mesh => mesh.isMesh && mesh.material.name === 'Garment_bottom')) {
      const at = placed(mesh), { array } = mesh.geometry.index, local = (to, i) => to.fromArray(at, 3 * i).sub(origin).applyQuaternion(into);
      for (let k = 0; k < array.length; k += 3) {
        local(u, array[k]); local(v, array[k + 1]).sub(u); local(w, array[k + 2]).sub(u);
        far = Math.max(far, Math.abs(u.z));
        const p = way.clone().cross(w), det = v.dot(p), s = a.clone().sub(u), x = s.dot(p) / det, q = s.cross(v), y = way.dot(q) / det, along = w.dot(q) / det;
        if (Math.abs(det) > 1e-12 && x >= 0 && y >= 0 && x + y <= 1 && along >= 0 && along <= 1) through++;
      }
    }
    assert.ok(!through && far < .7, `the top tube goes ${through} times through the skirt, which reaches ${far.toFixed(2)} m along the bicycle, at ${t.toFixed(1)} s`);
  }
  const skirt = human.lod[0].find(mesh => mesh.isMesh && mesh.material.name === 'Garment_bottom'), last = [];
  for (let t = 1.7; t < 2.4; t += 1 / 60) {
    cloth.sample(t); human.root.updateMatrixWorld(true);
    const now = placed(skirt).slice(), [one, two] = last;
    let most = 0;
    if (two) for (let k = 0; k < now.length; k += 3) most = Math.max(most, Math.hypot(...[0, 1, 2].map(e => now[k + e] - 2 * one[k + e] + two[k + e])));
    assert.ok(most < .08, `the skirt jumps by ${(1000 * most).toFixed(0)} mm at ${t.toFixed(2)} s`);
    last.unshift(now); last.length = Math.min(2, last.length);
  }
  cloth.dispose();
  human.dispose();
});
