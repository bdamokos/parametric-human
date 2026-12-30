import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { BufferGeometry, Float32BufferAttribute, Mesh, Object3D, Quaternion, Ray, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createFootwear } from 'parametric-human/wardrobe/footwear';
import { EARTH_GRAVITY, GRAVITY_PRESETS, resolveGravity } from 'parametric-human/solvers/gravity';
import {
  assessLoad, assessPush, createChainSolver, createClothSim, createGarmentMotion, createHangingSolver,
  evaluateLocomotionPose, planFootsteps, solveChestMotion, solveSoftTissue, typicalWalker,
} from 'parametric-human/solvers';
import { motionPanels } from '../src/shared/cloth.mjs';
import { crossingTest } from './support/clearance.mjs';
import { createCatch, createJump, createThrow } from 'parametric-human/solvers/athletic';
import { createFloorPosture } from 'parametric-human/solvers/floor-postures';
import { fitScooterRider, planScooterRide } from 'parametric-human/solvers/scooter';
import { syntheticHuman } from './support/synthetic.mjs';
import { release } from './support/release.mjs';

const near = (a, b, by = 1e-8) => assert.ok(Math.abs(a - b) < by, a + ' differs from ' + b);

test('gravity presets resolve to accelerations and zero has no arbitrary direction', () => {
  const values = [undefined, 'earth', 9.81, [0, -9.81, 0], { x: 0, y: -9.81, z: 0 }];
  for (const gravity of values) assert.deepEqual(resolveGravity(gravity).vector.toArray(), [0, -9.81, 0]);
  for (const gravity of [0, 'zero', 'microgravity', { x: 0, y: -1e-9, z: 0 }]) {
    const field = resolveGravity(gravity);
    assert.ok(field.microgravity);
    assert.equal(field.vector.lengthSq(), 0);
  }
  for (const gravity of [-1, 'lunar', [0, NaN, 0], { x: 1, y: -8 }, null])
    assert.throws(() => resolveGravity(gravity), RangeError);
});

test('walking keeps Froude-scaled steps and a free-float plan has no contacts', () => {
  const human = assembleHuman(syntheticHuman(), { level: 'crowd', wardrobe: ['basic_top', 'trousers'] });
  release(human);
  const options = { skeleton: human.skeleton, targetPos: { x: 0, z: 4 }, variability: 0 };
  const earth = planFootsteps(options);
  const explicit = planFootsteps({ ...options, gravity: 'earth' });
  assert.equal(explicit.duration, earth.duration);
  for (const t of [0, earth.duration / 2, earth.duration]) {
    const expected = evaluateLocomotionPose(human.skeleton, earth, t);
    assert.deepEqual(evaluateLocomotionPose(human.skeleton, explicit, t), expected);
  }
  for (const ratio of [.15, .38, 2.5]) {
    const plan = planFootsteps({ ...options, gravity: ratio * EARTH_GRAVITY });
    near(plan.speed / earth.speed, Math.sqrt(ratio));
    near(plan.duration / earth.duration, 1 / Math.sqrt(ratio));
    assert.equal(plan.steps.length, earth.steps.length);
  }
  const plan = planFootsteps({ ...options, targetPos: { x: .3, y: .65, z: 1 }, gravity: 'zero' });
  assert.equal(plan.steps.length, 0);
  const at = t => evaluateLocomotionPose(human.skeleton, plan, t);
  const first = at(0), last = at(plan.duration);
  near(last.pelvis.y - first.pelvis.y, .65);
  assert.equal(last.doubleSupport, false);
  assert.ok(Object.values(last.feet).every(foot => !foot.planted && foot.kneeFlex > .5));
  assert.deepEqual(at(0).feet, first.feet);
});

test('the walking plan applies lunar gravity once to an age-derived pace', () => {
  const options = { legLength: .85, targetPos: { x: 0, z: 8 }, variability: 0, gravity: 'moon' };
  const expected = planFootsteps({ ...options, walker: { age: 75 } });
  const stated = planFootsteps({ ...options, walker: { age: 75, gravity: 'moon' } });
  assert.equal(stated.walker.speed, expected.walker.speed);
  assert.equal(stated.duration, expected.duration);
});

test('a lunar walker speed is used once and can be reused without changing the plan', () => {
  const options = { legLength: .85, targetPos: { x: 0, z: 8 }, variability: 0, gravity: 'moon' };
  const record = plan => [JSON.stringify(plan), plan.steps.map(({ arc }) => [0, .5, 1].map(arc))];
  for (const walker of [undefined, typicalWalker({ legLength: options.legLength, gravity: options.gravity })]) {
    const plan = planFootsteps({ ...options, walker });
    if (walker) near(plan.speed, walker.speed);
    const repeat = planFootsteps({ ...options, walker: plan.walker });
    assert.deepEqual(record(repeat), record(plan));
  }
});

// A corner past a right angle starts from the one before it, which has to face the same way.
test('a skirt under sideways gravity stays whole over a deep lap and one raised knee', () => {
  const human = assembleHuman(syntheticHuman(), { wardrobe: ['a_line_skirt'] }, { gravity: [-3, -9, 1] });
  release(human);
  const [skirt] = human.lod[0].filter(mesh => mesh.material.name === 'Garment_bottom');
  for (const [left, right] of [[110, 110], [75, 0]]) {
    human.setPose({ joints: { hip_l: { raise: left }, hip_r: { raise: right }, knee_l: { flex: 90 }, knee_r: { flex: 90 } } });
    assert.ok(skirt.geometry.attributes.position.array.every(Number.isFinite), left + '°, ' + right + '°');
  }
});

if (process.env.HUMAN_BASES) test('a sandal and a slipper stay finite on feet without grounded gait fields', async t => {
  const base = await loadHuman(join(process.env.HUMAN_BASES, 'female_base.glb'));
  const human = assembleHuman(base, { level: 'crowd', wardrobe: ['basic_top', 'trousers'] }, { gravity: 0 });
  const footwear = createFootwear(human);
  t.after(() => { footwear.dispose(); human.dispose(); });
  const shoes = [footwear.makeShoe('sandal', 'left'), footwear.makeShoe('slipper', 'right')];
  for (const shoe of shoes) footwear.wear(shoe);
  const plan = planFootsteps({ skeleton: human.skeleton, targetPos: { y: .5, z: 1 }, gravity: 0 });
  for (const time of [0, plan.duration / 2, plan.duration]) {
    const walk = evaluateLocomotionPose(human.skeleton, plan, time);
    assert.ok(Object.values(walk.feet).every(foot => foot.pitch === undefined && !foot.planted));
    const { feet } = footwear.update({ walk });
    for (const shoe of shoes) {
      assert.ok([...feet[shoe.side].ankle, feet[shoe.side].shoeFloor].every(Number.isFinite));
      shoe.root.traverse(object => {
        if (object.isMesh) assert.ok(object.geometry.attributes.position.array.every(Number.isFinite), object.name);
      });
    }
  }
});

if (process.env.HUMAN_BASES) test('an open shoe strap falls in the figure’s gravity and rests in zero gravity', async t => {
  const base = await loadHuman(join(process.env.HUMAN_BASES, 'female_base.glb'));
  function strap(gravity) {
    const human = assembleHuman(base, { level: 'crowd', wardrobe: ['basic_top', 'trousers'] }, { gravity });
    const footwear = createFootwear(human);
    t.after(() => { footwear.dispose(); human.dispose(); });
    const shoe = footwear.makeShoe('mary_jane', 'left');
    footwear.setDown(shoe, { position: [.2, 0, .3], rotation: new Quaternion(), fasten: 0 });
    const tongue = shoe.root.getObjectByName('Instep tongue');
    assert.ok(tongue?.isMesh);
    return tongue.geometry.attributes.position.array.slice();
  }
  const earth = strap(), left = strap([-9.81, 0, 0]), right = strap([9.81, 0, 0]), weightless = strap(0);
  assert.deepEqual(earth, strap('earth'));
  for (const shape of [left, right, weightless]) assert.ok(shape.every(Number.isFinite));
  assert.notDeepEqual(left, right);
  assert.notDeepEqual(left, weightless);
  assert.notDeepEqual(right, weightless);
});

test('static tissue load follows the world direction and spring history converges to zero', () => {
  const human = assembleHuman(syntheticHuman(), { level: 'crowd' });
  release(human);
  const { skeleton } = human, swing = { frequency: 2, damping: .5 };
  const earth = solveChestMotion(skeleton, { swing });
  const lunar = solveChestMotion(skeleton, { swing, gravity: 'moon' });
  near(lunar.load.length() / earth.load.length(), .165);
  const field = { x: -4, y: 0, z: 0 };
  const tilt = solveChestMotion(skeleton, { swing, gravity: field });
  near(tilt.load.x, -4 / 9.81);
  assert.equal(solveSoftTissue(skeleton, { gravity: 'zero' }).offset.lengthSq(), 0);
  const rest = solveChestMotion(skeleton, { swing, previous: earth, gravity: 0 }, 1.8);
  assert.ok(rest.load.length() < 1e-4);
});

test('hair releases its Earth-weighted style and a tilted pendulum follows the load', () => {
  const shape = [{ points: [[0, 0, 0], [.05, -.10, 0], [.11, -.20, 0], [.19, -.30, 0]], shape: 20 }];
  const a = createChainSolver(shape);
  const b = createChainSolver(shape, { gravity: 'zero' });
  const moon = createChainSolver(shape, { gravity: 'moon' });
  a.settle();
  b.settle();
  moon.settle();
  const lift = b.positions.at(-2) - a.positions.at(-2);
  assert.ok(lift > .015);
  assert.ok(Math.abs(moon.positions.at(-2) - a.positions.at(-2)) < .6 * lift);
  const anchor = new Object3D(), target = new Object3D();
  anchor.add(target);
  const tilted = { x: 3, y: -6, z: 2 };
  const solver = createHangingSolver({ gravity: tilted });
  const { body } = solver.add({ anchor, target, length: .05 });
  solver.settle();
  assert.ok(body.d.angleTo(resolveGravity(tilted).vector) < .001);
  solver.setGravity(0);
  solver.settle();
  assert.ok(Math.abs(body.d.y) < .6);
  for (let i = 0; i < 20; i++) {
    anchor.position.x = .001 * i ** 1.3;
    solver.update(1 / 60);
  }
  assert.ok([...body.d, ...body.speed, ...target.quaternion].every(Number.isFinite));
});

test('settled cloth and a skirt hem respond to weight, including a stationary zero-g scene', () => {
  function sheet(gravity) {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute([-.1, 0, 0, .1, 0, 0, -.1, 0, .2, .1, 0, .2], 3));
    geometry.setIndex([0, 2, 1, 1, 2, 3]);
    const mesh = new Mesh(geometry);
    createClothSim(mesh, { pins: [0, 1], gravity }).settle();
    return geometry.attributes.position.getY(3);
  }
  near(sheet(0), 0);
  assert.ok(sheet('high') < sheet('moon') - .01);
  const human = assembleHuman(syntheticHuman(), { level: 'live', wardrobe: ['basic_top', 'a_line_skirt'] });
  release(human);
  const motion = createGarmentMotion(human, { gravity: 0 });
  const skirt = human.lod[0].find(mesh => mesh.material.name === 'Garment_bottom');
  const skin = human.lod[0].find(mesh => mesh.material.name === 'Human_skin');
  const cover = skin.geometry.index;
  const attr = skirt.geometry.attributes.position, before = attr.array.slice();
  motion.settle();
  const lift = attr.array.reduce((max, value, i) => i % 3 === 1 ? Math.max(max, value - before[i]) : max, 0);
  assert.ok(lift > .025);
  assert.ok(skin.geometry.index.count > cover.count);
  motion.dispose();
  assert.equal(skin.geometry.index, cover);
  assert.ok(attr.array.every((value, i) => value === before[i]));
});

// A coat over a skirt, halfway along its route, in the frame of the pelvis.
function floatingCoat(coat, skirt, gravity) {
  const human = assembleHuman(syntheticHuman(), { level: 'live', wardrobe: ['oxford_shirt', coat, skirt] }, { gravity });
  release(human);
  human.setLOD(0);
  const plan = planFootsteps({ skeleton: human.skeleton, gravity, targetPos: { x: 0, z: 2 }, variability: 0 });
  evaluateLocomotionPose(human.skeleton, plan, .57 * plan.duration);
  human.root.updateMatrixWorld(true);
  createGarmentMotion(human).settle();
  const panel = kind => motionPanels(human).find(p => p.kind === kind && p.mesh.visible);
  const { mesh, data } = panel('tails'), index = mesh.geometry.index.array, { position } = mesh.geometry.attributes;
  const points = Array.from({ length: position.count }, (_, i) => new Vector3().fromBufferAttribute(position, i));
  // The shell is the largest piece of cloth. Trim is sewn on in pieces of its own.
  const piece = points.map((_, i) => i);
  const find = i => { while (piece[i] !== i) i = piece[i] = piece[piece[i]]; return i; };
  for (let i = 0; i < index.length; i++) piece[find(index[i])] = find(index[i % 3 === 2 ? i - 2 : i + 1]);
  const pieces = [...Map.groupBy(points.keys(), find).values()].sort((a, b) => b.length - a.length);
  return { mesh, data, index, points, pieces, skirt: panel('skirt') };
}

test('a weightless coat clears the skirt and keeps its pockets on top of the cloth', () => {
  const ray = new Ray(), hit = new Vector3();
  for (const skirtId of ['a_line_skirt', 'pleated_skirt']) {
    const { mesh, data, index, points, pieces: [shell, ...trims], skirt } = floatingCoat('peacoat', skirtId, 'zero');
    const cloth = new Set(shell), faces = [];
    for (let i = 0; i < index.length; i += 3) if (cloth.has(index[i])) faces.push([0, 1, 2].map(j => points[index[i + j]]));
    const buried = trims.flat().filter(i => {
      const p = points[i], depth = data.belt - p.y;
      if (Math.abs(p.x) < .07 || p.z < data.centre + .08 || depth < .02 || depth > .16) return false;
      ray.origin.copy(p);
      ray.direction.set(p.x, 0, p.z - data.centre).normalize();
      return faces.some(face => ray.intersectTriangle(...face, false, hit) && hit.distanceTo(p) > .0005 && hit.distanceTo(p) < .02);
    });
    assert.equal(buried.length, 0, buried.length + ' stitches of the pockets lie beneath the coat over ' + skirtId);
    const ids = new Set(skirt.data.cloth.map(v => v.id));
    assert.equal(crossingTest([mesh])([skirt.mesh], (_, face) => face.every(i => ids.has(i))), null, skirtId + ' comes through the coat');
  }
});

test('the hem of a coat drops its flare away from Earth gravity', () => {
  // How far the sides lean out over the last centimetres, on a figure that stands.
  const human = assembleHuman(syntheticHuman(), { level: 'live', wardrobe: ['oxford_shirt', 'peacoat', 'a_line_skirt'] });
  release(human);
  human.setLOD(0);
  const { mesh, data } = motionPanels(human).find(p => p.kind === 'tails' && p.mesh.visible);
  const { array } = mesh.geometry.attributes.position, rows = [[], []];
  for (let k = 0; k < array.length; k += 3) {
    if (Math.abs(array[k]) < .15) continue;
    const up = data.length - data.belt + array[k + 1];
    [.055, .008].forEach((at, i) => { if (Math.abs(up - at) < .009) rows[i].push(k); });
  }
  const lean = gravity => {
    const motion = createGarmentMotion(human, { gravity });
    motion.settle();
    const [above, hem] = rows.map(row => Math.max(...row.map(k => Math.abs(array[k]))));
    motion.dispose();
    return hem - above;
  };
  const earth = lean('earth');
  assert.ok(earth > .01);
  for (const gravity of ['zero', 'moon', 'high', { x: 4.905, y: -8.495709, z: 0 }])
    assert.ok(lean(gravity) < .6 * earth, 'the hem still kicks out under ' + JSON.stringify(gravity));
});

test('gravity does work along a load path and wheel resistance scales with weight', () => {
  const motion = { type: 'linear', start: [0, 0, 0], end: [0, 0, 1] };
  const report = gravity => assessLoad({ motion, load: { massKg: 2 }, gravity });
  near(report({ x: 0, y: -8, z: 4 }).at(.5).gravity, 8);
  near(report(0).at(.5).gravity, 0);
  const push = gravity => assessPush({ thing: 'wheelchair', slope: 3, gravity });
  near(push('moon').force / push('earth').force, GRAVITY_PRESETS.moon / EARTH_GRAVITY);
  assert.equal(push('zero').force, 0);
});

if (process.env.HUMAN_BASES) test('jumps, balls and scooters fall and lean in the figure’s gravity', async t => {
  const base = await loadHuman(join(process.env.HUMAN_BASES, 'female_base.glb')), own = gravity => {
    const human = assembleHuman(base, { level: 'crowd', wardrobe: ['basic_top', 'trousers', 'shoes'] }, { gravity });
    t.after(() => human.dispose());
    return human;
  };
  const falls = (at, from, to) => { const h = (to - from) / 8; return [2, 4, 6].map(i => (2 * at(from + i * h) - at(from + (i - 1) * h) - at(from + (i + 1) * h)) / h ** 2); };
  const moon = own('moon'), earth = own(), none = own(0), lunar = GRAVITY_PRESETS.moon;
  const jumps = [earth, moon].map(human => createJump(human, { height: .4 }));
  for (const [jump, g] of [[jumps[0], EARTH_GRAVITY], [jumps[1], lunar]]) for (const fall of falls(s => jump.sample(s).mass.y, jump.takeoff + 1e-3, jump.touchdown - 1e-3)) near(fall, g, .05);
  assert.ok(createJump(moon, { height: 2 }).touchdown > 2.5, 'the same legs jump higher on the Moon');
  assert.throws(() => createJump(earth, { height: 2 }), /from 0.03 to 0.7/);
  assert.throws(() => createJump(none), /gravity/);
  for (const [human, g] of [[moon, lunar], [own('high'), GRAVITY_PRESETS.high], [none, 0]]) {
    const thrown = createThrow(human), caught = createCatch(human);
    for (const fall of falls(s => thrown.sample(s).ball.position.y, thrown.release + 1e-3, thrown.arrival)) near(fall, g, 1e-3);
    near(thrown.sample(thrown.arrival).ball.position.distanceTo(thrown.target), 0, 1e-6);
    near(caught.sample(caught.arrival - 1e-9).ball.position.distanceTo(caught.at), 0, 1e-6);
  }
  const ride = { duration: 5, speed: 3, cruise: 3, turns: [{ time: 1, seconds: 2, radius: 14 }] }, lean = human => planScooterRide(fitScooterRider(human), ride).read.fall(2.5);
  near(Math.tan(lean(moon)) / Math.tan(lean(earth)), EARTH_GRAVITY / lunar, .02);
  assert.throws(() => planScooterRide(fitScooterRider(none), ride), /gravity/);
});

if (process.env.HUMAN_BASES) test('a skirt spreads over the floor with its own weight and floats without any', async t => {
  const base = await loadHuman(join(process.env.HUMAN_BASES, 'female_base.glb')), p = new Vector3();
  const heights = gravity => {
    const human = assembleHuman(base, { wardrobe: ['basic_top', 'a_line_skirt', 'court_sneaker'] }, { gravity });
    createFloorPosture(human, { posture: 'cross_legged' }).pose();
    const skirt = human.lod[0].find(mesh => mesh.userData.hangs), all = Array.from({ length: skirt.geometry.attributes.position.count }, (_, i) => skirt.getVertexPosition(i, p).applyMatrix4(skirt.matrixWorld).y);
    human.dispose();
    return { least: Math.min(...all), mean: all.reduce((a, b) => a + b) / all.length };
  };
  const [none, high] = [0, 'high'].map(heights);
  for (const { least } of [none, high]) assert.ok(least > -.001, 'the cloth is ' + -1000 * least + ' mm under the floor');
  assert.ok(none.mean > high.mean + .01, `the skirt is ${none.mean} m up without weight and ${high.mean} m at 2 g`);
});
