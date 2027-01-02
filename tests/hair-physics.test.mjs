import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Box3, Matrix4, ShaderLib, Vector3 } from 'three';
import { assembleHuman, contract } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { HAIR_STRUCTURES, createChainSolver, createHairPhysics, evaluateLocomotionPose, extractHairColliders, planFootsteps } from 'parametric-human/solvers';
import { planLying } from 'parametric-human/solvers/lying';
import { createHairSurface } from 'parametric-human/solvers/hair-physics';
import { hairCatalog } from '../src/hair.mjs';
import { hairMotion } from '../src/shared/hair-motion.mjs';
import { firstCrossing } from './support/clearance.mjs';
import { turning as motion } from './support/hair-moves.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const free = ['bob', 'ponytail', 'braid', 'long'];
// A few more shapes for the real bases: sleek, curled, layered and plaited.
const fitted = [...free, 'long_straight', 'long_curls', 'shag', 'french_bob', 'twin_braids'];
const lengths = human => [...new Set(human.lod.flat())].filter(mesh => mesh.userData.hair);
const world = mesh => Array.from({ length: mesh.geometry.attributes.position.count }, (_, i) =>
  mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld));
const furthest = (a, b) => a.reduce((most, p, i) => Math.max(most, p.distanceTo(b[i])), 0);
const head = (yaw, pitch = 0, more) => ({ joints: { head: { yaw, pitch }, ...more } });
function toSegment(p, a, b) {
  const ab = b.map((v, k) => v - a[k]), len = ab.reduce((sum, v) => sum + v * v, 0);
  const t = len ? Math.min(1, Math.max(0, p.reduce((sum, v, k) => sum + (v - a[k]) * ab[k], 0) / len)) : 0;
  return Math.hypot(...p.map((v, k) => v - a[k] - ab[k] * t));
}
const point = (array, i) => [array[3 * i], array[3 * i + 1], array[3 * i + 2]];

test('a chain rests on its targets, swings behind a sudden move and settles again', () => {
  const points = Array.from({ length: 9 }, (_, j) => [.01 * j, 1.7 - .03 * j, 0]);
  const tip = solver => Math.hypot(...point(solver.positions, 8).map((v, k) => v - solver.targets[24 + k]));
  for (const structure of Object.values(HAIR_STRUCTURES)) {
    const solver = createChainSolver([{ points, ...structure }]);
    assert.deepEqual([...solver.free], [0, 1, 1, 1, 1, 1, 1, 1, 1]);
    for (let i = 0; i < 120; i++) solver.step(1 / 60);
    assert.ok(tip(solver) < 1e-9, 'the rest shape is the equilibrium');
    for (let i = 0; i < solver.count; i++) solver.targets[3 * i] += .06;
    solver.step(1 / 60);
    const lag = tip(solver);
    let crossed = false, last = solver.positions[24] - solver.targets[24];
    for (let i = 0; i < 240; i++) {
      solver.step(1 / 60);
      const offset = solver.positions[24] - solver.targets[24];
      crossed ||= offset > 0 && last <= 0;
      last = offset;
      for (let j = 1; j < 9; j++) {
        const length = Math.hypot(...point(solver.positions, j).map((v, k) => v - solver.positions[3 * j - 3 + k]));
        assert.ok(Math.abs(length / Math.hypot(.01, .03) - 1) < .03, 'hair does not stretch');
      }
    }
    assert.ok(lag > .03 && crossed, 'the tip lags, then swings past its rest');
    assert.ok(tip(solver) < 5e-4, 'and comes to rest within four seconds');
  }
  assert.throws(() => createChainSolver([{ points: [[0, 0, 0]] }]), RangeError);
  assert.throws(() => createChainSolver([{ points }]).step(-1), RangeError);
  assert.throws(() => createChainSolver([{ points }]).step(NaN), TypeError);
});

// Fails when a ground that throws once while hair settles on it changes every later step.
test('a folded lock that lies steps as before after its ground has thrown', () => {
  const points = Array.from({ length: 9 }, (_, j) => [.03 * Math.min(j, 8 - j), .005, j < 5 ? 0 : .01]); let broken = true;
  const [one, other] = [() => { if (broken) throw new Error('no ground'); return 0; }, () => 0].map(ground => createChainSolver([{ points }], { ground }));
  assert.throws(() => one.settle(), /no ground/); broken = false;
  for (const solver of [one, other]) { solver.reset(); for (let i = 0; i < 10; i++) solver.step(1 / 60); }
  assert.deepEqual([...one.positions], [...other.positions]);
});

test('a collider never pushes the styled shape and always stops a moving chain', () => {
  const points = Array.from({ length: 9 }, (_, j) => [0, 1.7 - .03 * j, 0]);
  // The first ball overlaps the rest shape. The second waits beside it.
  const colliders = [{ a: [.02, 1.6, 0], b: [.02, 1.6, 0], radius: .05 }, { a: [.1, 1.52, 0], b: [.1, 1.5, 0], radius: .04 }];
  const solver = createChainSolver([{ points, radius: .01 }], { colliders });
  for (let i = 0; i < 60; i++) solver.step(1 / 60);
  assert.ok(solver.positions.every((v, i) => Math.abs(v - solver.targets[i]) < 1e-9));
  for (let step = 0; step < 240; step++) {
    for (let i = 0; i < solver.count; i++) solver.targets[3 * i] = .1 * Math.min(1, step / 20);
    solver.step(1 / 60);
    for (let i = 1; i < solver.count; i++) {
      const p = point(solver.positions, i), [first, second] = colliders;
      assert.ok(toSegment(p, first.a, first.b) > Math.min(.06, toSegment(points[i], first.a, first.b)) - 2e-3);
      assert.ok(toSegment(p, second.a, second.b) > .05 - 2e-3, 'the chain keeps its own thickness clear');
    }
  }
  assert.ok(solver.positions[24] < .07, 'the chain rests against the ball under its root');
});

test('hair physics takes over the free lengths and hands them back', () => {
  const base = syntheticHuman();
  for (const id of free) {
    const human = assembleHuman(base, { hair: id });
    human.setPose({});
    const meshes = lengths(human), still = meshes.map(world);
    assert.ok(meshes.length === 4 && meshes.every(mesh => mesh.skeleton === human.skeleton), id);
    const sources = meshes.map(mesh => mesh.geometry);
    const physics = createHairPhysics(human);
    assert.ok(physics.particles >= 9 && physics.particles <= 144 && physics.chains <= 16, id);
    assert.ok(meshes.every((mesh, i) => mesh.skeleton !== human.skeleton && mesh.geometry !== sources[i]));
    assert.equal(new Set(meshes.map(mesh => mesh.skeleton)).size, 1, 'backing and cards share the chain bones');
    // Hair takes its place where it was styled. The collarbones, which move by a
    // hundredth of a millimetre from the bind pose to this one, take what lies on them along.
    const placed = meshes.map(world);
    placed.forEach((points, i) => assert.ok(furthest(points, still[i]) < 2e-5, id));
    // Nothing moves until the figure does.
    for (let i = 0; i < 90; i++) physics.step(1 / 60);
    meshes.forEach((mesh, i) => assert.ok(furthest(world(mesh), placed[i]) < 1e-6, id));

    // A twin without physics shows where the static skin puts the hair.
    const twin = assembleHuman(base, { hair: id, pose: head(50, 10) }), posed = lengths(twin).map(world);
    human.setPose(head(50, 10));
    for (let i = 0; i < 30; i++) physics.step(1 / 60);
    const moved = meshes.map(world);
    assert.ok(moved.every(points => points.every(p => Number.isFinite(p.x + p.y + p.z))));
    // The backing and its cards ride on the same chains.
    for (const level of [0, 1]) {
      const [solid, cards] = meshes.filter(mesh => human.lod[level].includes(mesh));
      // The ends of the backing stay under their cards.
      const cover = moved[meshes.indexOf(cards)], { along } = solid.geometry.userData.guide, end = .9 * along.reduce((a, b) => Math.max(a, b));
      const bare = moved[meshes.indexOf(solid)].filter((_, i) => along[i] >= end)
        .map(p => cover.reduce((near, q) => Math.min(near, q.distanceTo(p)), Infinity)).sort((x, y) => x - y);
      assert.ok(bare[Math.floor(.9 * bare.length)] < .03, id + ' ' + bare[Math.floor(.9 * bare.length)]);
    }

    let released = 0, done = false;
    const owned = meshes.map(mesh => mesh.geometry);
    for (const geometry of owned) geometry.addEventListener('dispose', () => released++);
    for (const geometry of sources) geometry.addEventListener('dispose', () => assert.ok(done, 'the style owns this geometry'));
    physics.dispose();
    physics.dispose();
    physics.step(1 / 60);
    assert.equal(released, owned.length);
    assert.ok(meshes.every((mesh, i) => mesh.skeleton === human.skeleton && mesh.geometry === sources[i]));
    meshes.forEach((mesh, i) => assert.ok(furthest(world(mesh), posed[i]) < 1e-9, id + ' returns to the static skin'));
    done = true;
    human.dispose();
    twin.dispose();
  }
});

test('styles without free lengths and low detail cost nothing or still move', () => {
  const base = syntheticHuman();
  for (const id of ['short', 'bun']) {
    const human = assembleHuman(base, { hair: id });
    const physics = createHairPhysics(human);
    assert.equal(physics.particles, 0);
    physics.step(1 / 60);
    physics.settle();
    physics.dispose();
    human.dispose();
  }
  const human = assembleHuman(base, { hair: 'long', level: 'crowd' });
  const physics = createHairPhysics(human, { particles: 48 });
  assert.ok(physics.chains <= 8 && physics.particles <= 48);
  const before = lengths(human).map(world);
  human.setPose(head(-40));
  physics.settle();
  assert.ok(lengths(human).every((mesh, i) => furthest(world(mesh), before[i]) > .01));
  physics.dispose();
  human.dispose();
  assert.throws(() => createHairPhysics(assembleHuman(base, { hair: 'long' }), { structure: 'wire' }), RangeError);
  for (const hair of ['long', 'short']) {
    const twice = assembleHuman(base, { hair }), first = createHairPhysics(twice);
    assert.throws(() => createHairPhysics(twice), /already has hair physics/);
    first.dispose();
    createHairPhysics(twice).dispose();
  }
});

test('the hair of somebody who lies down comes to rest on the pillow, not in the bed below it', () => {
  const pillow = (x, z) => -.16 + .04 * Math.cos(2 * x), human = assembleHuman(syntheticHuman(), { hair: 'long' });
  human.root.rotation.x = -Math.PI / 2;
  human.root.updateMatrixWorld(true);
  const sunk = options => {
    const physics = createHairPhysics(human, options), { solver } = physics, depth = () => Math.max(...[...solver.free].map((moves, i) => {
      const [x, y, z] = point(solver.positions, i);
      return moves ? pillow(x, z) - y : -1;
    }));
    physics.settle();
    const settled = depth(), { positions } = solver, before = positions.slice();
    for (let i = 0; i < 60; i++) physics.step(1 / 60);
    const moved = Math.max(...before.map((v, i) => Math.abs(v - positions[i])));
    physics.dispose();
    return [settled, depth(), moved];
  };
  assert.ok(sunk({})[0] > .1, 'without it the hair hangs through the bed');
  const [settled, later, moved] = sunk({ ground: pillow });
  assert.ok(settled < .002 && later < .002, `it lies on top, not ${Math.round(1000 * Math.max(settled, later))} mm deep`);
  assert.ok(moved < .001, 'and lies still');
  assert.throws(() => createHairPhysics(human, { ground: 1 }), TypeError);
  human.dispose();
});

// Three.js compiles a program once and keeps its uniforms. Hair physics made anew,
// say for a bed, then drew the hair off the body in the pose it had for the last one.
test('a program compiled for the first hair physics of a figure draws the hair of the next', () => {
  const human = assembleHuman(syntheticHuman(), { hair: 'long' });
  human.setPose({});
  const { material } = lengths(human)[0], first = createHairPhysics(human), { uniforms, vertexShader, fragmentShader } = ShaderLib.physical;
  const shader = { uniforms: { ...uniforms }, vertexShader, fragmentShader };
  material.onBeforeCompile(shader);
  const names = Object.keys(material.userData.hair.motion), held = () => names.map(name => shader.uniforms[name].value), before = held();
  first.dispose();
  human.setPose({ joints: { head: { yaw: 50 } } });
  const next = createHairPhysics(human), now = names.map(name => material.userData.hair.motion[name].value);
  assert.notEqual(now[names.indexOf('hairField')], before[names.indexOf('hairField')]);
  held().forEach((value, i) => assert.equal(value, now[i], names[i]));
  next.dispose();
  human.dispose();
});

// Vertices that touch at rest but belong to different locks stay together in
// a turn, on both levels of detail.
test('neighbouring locks part in a shake, stay together and close again', () => {
  const human = assembleHuman(syntheticHuman(), { hair: 'long' });
  human.setPose({});
  const sheets = lengths(human).filter(mesh => mesh.material.name.endsWith('_cards')).map(mesh => {
    const rest = world(mesh), { index } = mesh.geometry.userData.guide, cells = new Map(), pairs = [];
    rest.forEach((p, i) => {
      const key = p.toArray().map(v => Math.round(v / .004)).join();
      for (const j of cells.get(key) ?? []) if (index[j] !== index[i] && rest[j].distanceTo(p) < .003) pairs.push([i, j, 0]);
      cells.set(key, [...cells.get(key) ?? [], i]);
    });
    return { mesh, pairs };
  });
  assert.ok(sheets.length === 2 && sheets.every(({ pairs }) => pairs.length > 8), sheets.map(({ pairs }) => pairs.length) + ' pairs');
  const physics = createHairPhysics(human);
  for (let i = 0; i < 90; i++) {
    human.setPose(head(55 * Math.sin(i / 9), 15 * Math.sin(i / 14)));
    physics.step(1 / 60);
    for (const { mesh, pairs } of sheets) {
      const now = world(mesh);
      for (const pair of pairs) pair[2] = Math.max(pair[2], now[pair[0]].distanceTo(now[pair[1]]));
    }
  }
  const wide = list => list.sort((a, b) => a - b)[Math.floor(.9 * list.length)];
  const opened = sheets.map(({ pairs }) => wide(pairs.map(pair => pair[2])));
  assert.ok(Math.max(...opened) > .004, 'the hair moves as a solid cap');
  assert.ok(Math.max(...opened) < .035, 'the locks open by ' + opened.map(v => v.toFixed(3)) + ' m');
  human.setPose({});
  physics.settle(4);
  for (const { mesh, pairs } of sheets) {
    const now = world(mesh);
    assert.ok(wide(pairs.map(([i, j]) => now[i].distanceTo(now[j]))) < .004, mesh.name + ' stays open');
  }
  physics.dispose();
  human.dispose();
});

test('anchor sets how much of the hold of the back on the hair remains', () => {
  const base = syntheticHuman();
  // How far a turn of the head carries the tips of the styled shape.
  const carried = anchor => {
    const human = assembleHuman(base, { hair: 'long' }), physics = createHairPhysics(human, { anchor }), { solver } = physics;
    const links = solver.count / physics.chains, tips = Array.from({ length: physics.chains }, (_, c) => (c + 1) * links - 1);
    const rest = tips.map(i => point(solver.targets, i));
    human.setPose(head(50));
    physics.reset();
    const most = Math.max(...tips.map((i, c) => Math.hypot(...point(solver.targets, i).map((v, k) => v - rest[c][k]))));
    physics.dispose();
    human.dispose();
    return most;
  };
  const [loose, preset, held] = [0, undefined, 1].map(carried);
  assert.ok(held < preset && preset < loose && held < .7 * loose, [loose, preset, held].join(' '));
});

test('the same steps give the same hair, and settling forgets the past', () => {
  const base = syntheticHuman();
  const run = () => {
    const human = assembleHuman(base, { hair: 'long' }), physics = createHairPhysics(human);
    for (const [dt, pose] of motion(1.5)) {
      human.setPose(pose);
      physics.step(dt);
    }
    return { human, physics, state: [...physics.solver.positions, ...physics.solver.rotations] };
  };
  const a = run(), b = run();
  assert.deepEqual(a.state, b.state);
  for (let i = 0; i < 40; i++) b.physics.step(1 / 50);
  for (const { human, physics } of [a, b]) {
    human.setPose(head(35, -10));
    physics.settle();
  }
  assert.deepEqual([...a.physics.solver.positions], [...b.physics.solver.positions]);
  for (const { human, physics } of [a, b]) {
    physics.dispose();
    human.dispose();
  }
});

// Each free point must stay as clear of the head, neck, shoulders and arms as
// their capsules ask, or as it was styled when that is closer. The body lets
// a lock pass that was styled more than 15 mm inside it.
function clearance(human, physics, slack) {
  const { solver, colliders } = physics, bind = clearance.rest.get(physics), links = solver.count / physics.chains;
  const sunk = i => solver.free[i] && colliders.some(({ radius, bone }, k) => bone !== 'head' && bind[i][k] < radius - .012);
  const through = Array.from({ length: physics.chains }, (_, c) => Array.from({ length: links }, (_, j) => c * links + j).some(sunk));
  let worst = Infinity;
  for (let i = 0; i < solver.count; i++) {
    if (!solver.free[i]) continue;
    colliders.forEach(({ radius, name, bone }, k) => {
      if (bone !== 'head' && through[Math.floor(i / links)]) return;
      const gap = toSegment(point(solver.positions, i), point(solver.capsules, 2 * k), point(solver.capsules, 2 * k + 1));
      const margin = gap - Math.min(radius, bind[i][k]) * solver.scale;
      worst = Math.min(worst, margin);
      assert.ok(margin > -slack, name + ' is ' + (-margin * 1000).toFixed(1) + ' mm inside point ' + i);
    });
  }
  return worst;
}
clearance.rest = new WeakMap();
function withPhysics(base, recipe) {
  const human = assembleHuman(base, recipe), physics = createHairPhysics(human), { solver } = physics;
  clearance.rest.set(physics, Array.from({ length: solver.count }, (_, i) => physics.colliders.map((_, k) =>
    toSegment(point(solver.positions, i), point(solver.capsules, 2 * k), point(solver.capsules, 2 * k + 1)) / solver.scale)));
  return { human, physics, solver };
}
function stretch(solver, rest) {
  let most = 0;
  for (let i = 1; i < solver.count; i++) {
    if (!solver.free[i]) continue;
    most = Math.max(most, Math.hypot(...point(solver.positions, i).map((v, k) => v - solver.positions[3 * i - 3 + k])) / rest[i]);
  }
  return most;
}
const segments = solver => Array.from({ length: solver.count }, (_, i) =>
  i ? Math.hypot(...point(solver.positions, i).map((v, k) => v - solver.positions[3 * i - 3 + k])) / solver.scale : 0);

test('every catalog style with free lengths stays stable and clear of the body through turns, jumps and uneven frames', () => {
  const base = syntheticHuman();
  for (const { id } of hairCatalog) {
    // A style either has no free lengths or records guides for them.
    const plain = assembleHuman(base, { hair: id }), still = !lengths(plain).length;
    assert.equal(createHairPhysics(plain).particles > 0, !still, id + ' records no guides');
    plain.dispose();
    if (still) continue;
    const { human, physics, solver } = withPhysics(base, { hair: id, morphs: { height_delta: 1 } });
    const names = physics.colliders.map(collider => collider.name);
    for (const name of ['skull', 'jaw', 'upperarm_l', 'upperarm_r']) assert.ok(names.includes(name), name);
    const rest = segments(solver);
    let last;
    for (const [dt, pose] of motion()) {
      human.setPose(last = pose);
      physics.step(dt);
      assert.ok(solver.positions.every(Number.isFinite) && solver.rotations.every(Number.isFinite), id);
      assert.ok(stretch(solver, rest.map(length => length * solver.scale)) < 1.03, id + ' stretches');
      clearance(human, physics, .004);
    }
    // A cut to another place carries the hair along as it hangs.
    const offsets = () => Array.from({ length: solver.count }, (_, i) =>
      Math.hypot(...point(solver.positions, i).map((v, k) => v - solver.targets[3 * i + k])));
    const hanging = offsets();
    human.setPose({ ...last, root: { x: 4, yaw: 170 } });
    physics.step(0);
    assert.ok(offsets().every((d, i) => Math.abs(d - hanging[i]) < .002), id + ' is left behind');
    // A long hitch does no harm. Left alone, the hair comes to rest.
    physics.step(2.5);
    for (let i = 0; i < 540; i++) physics.step(1 / 60);
    clearance(human, physics, .004);
    const before = [...solver.positions];
    physics.step(1 / 60);
    assert.ok(before.every((v, i) => Math.abs(v - solver.positions[i]) < 2e-5), id + ' keeps moving');
    physics.dispose();
    human.dispose();
  }
});

test('the side of a lock that sinks into the body lies down little by little', () => {
  const human = assembleHuman(syntheticHuman()), surface = createHairSurface(human);
  human.root.updateMatrixWorld(true);
  surface.update();
  const { displace } = hairMotion(surface), [neck, shoulder] = ['neck_01', 'upperarm_l'].map(name => human.bones[name].getWorldPosition(new Vector3()));
  for (const along of [.64, .65, .66]) {
    // The middle of a lock comes down on the shoulder in quarters of a
    // millimetre, with one side of it ahead.
    const middle = neck.clone().lerp(shoulder, along).setY(Math.max(neck.y, shoulder.y) + .1);
    let last, jump = 0, moved = 0;
    for (let i = 0; i < 600; i++, middle.y -= .00025) {
      const side = middle.clone().add(new Vector3(.02, -.008, 0)), at = displace(side.clone(), [.004, 0, .004], middle.clone());
      moved = Math.max(moved, at.distanceTo(side));
      if (last) jump = Math.max(jump, at.distanceTo(last));
      last = at;
    }
    assert.ok(moved > .012, 'the lock never reaches the shoulder');
    assert.ok(jump < .002, 'the side of the lock jumps by ' + (1000 * jump).toFixed(1) + ' mm at ' + along);
  }
  surface.dispose();
  human.dispose();
});

test('colliders are measured on the body and follow its joints', () => {
  const human = assembleHuman(syntheticHuman(), { hair: 'long' });
  const colliders = extractHairColliders(human), named = Object.fromEntries(colliders.map(c => [c.name, c]));
  // The synthetic head is a capsule of 85 mm and the upper arms are 45 mm.
  assert.ok(Math.abs(named.skull.radius - .085) < .004 && Math.abs(named.upperarm_l.radius - .045) < .004);
  assert.ok(colliders.every(c => human.bones[c.bone] && c.radius > .02 && c.radius < .2 && [...c.a, ...c.b].every(Number.isFinite)));
  const physics = createHairPhysics(human, { colliders: [...colliders, { name: 'hand', bone: 'hand_l', a: [0, 0, 0], b: [0, 0, 0], radius: .05 }] });
  const k = physics.colliders.findIndex(c => c.name === 'upperarm_l'), before = point(physics.solver.capsules, 2 * k + 1);
  human.setPose({ joints: { shoulder_l: { raise: 80 } } });
  physics.step(1 / 60);
  assert.ok(Math.hypot(...point(physics.solver.capsules, 2 * k + 1).map((v, i) => v - before[i])) > .1);
  physics.dispose();
  assert.throws(() => createHairPhysics(human, { colliders: [{ bone: 'tail', a: [0, 0, 0], radius: .1 }] }), RangeError);
  human.dispose();
});

// Every vertex of the free lengths has a guide, so nothing is left behind on
// the head when a tail swings, and the classics keep to a few chains.
test('the classic styles record guides for all their free hair', () => {
  const base = syntheticHuman();
  for (const [id, structure, most] of [['bob', 'straight', 16], ['ponytail', 'tail', 1], ['braid', 'braid', 1], ['long', 'straight', 16]]) {
    const human = assembleHuman(base, { hair: id });
    const head = human.skeleton.bones.indexOf(human.bones.head);
    for (const mesh of lengths(human)) {
      const { guides } = mesh.userData.hair, { index, along } = mesh.geometry.userData.guide;
      assert.equal(mesh.userData.hair.structure, structure);
      assert.ok(guides.length <= most && guides.every(chain => chain.length === 9 && chain.flat().every(Number.isFinite)), id);
      assert.ok(index.every(g => g >= 0 && g < guides.length) && along.every(t => t >= 0 && t <= 1), id);
      // A bob stays rigid on the head until physics takes it over.
      const { skinIndex, skinWeight } = mesh.geometry.attributes;
      if (id === 'bob') for (let i = 0; i < skinWeight.count; i++) assert.ok(skinIndex.getX(i) === head && skinWeight.getX(i) === 1);
    }
    human.dispose();
  }
});

const folder = process.env.HUMAN_BASES;
const files = folder ? (await readdir(folder)).filter(name => name.endsWith('_base.glb')) : [];
// Hair crept up to sixteen centimetres over the pillow within a second and a half of
// breathing, one lock slid off the shoulder each time somebody lay down, and the
// locks ran from where they landed to all sides like a comb.
for (const [file, hair, side] of [['female_base.glb', 'curly_bob'], ['female_base.glb', 'long_layers'], ['male_base.glb', 'long', true]]) {
  test(`${hair} on a pillow stays where it lies while somebody breathes${side ? ', and its locks run on together' : ''}`, { skip: !files.includes(file) }, async () => {
    const human = assembleHuman(await loadHuman(join(folder, file)), { hair, level: 'live', wardrobe: ['basic_top', 'jeans'] });
    const night = planLying(human, { way: 'supine', seed: 3, surface: .5 }), breathe = t => { human.setPose(night.evaluate(1 + t).pose); human.root.updateMatrixWorld(true); };
    breathe(0);
    const physics = createHairPhysics(human, { ground: night.pressed }), { solver } = physics, links = solver.count / physics.chains;
    physics.settle();
    const before = solver.positions.slice(), at = i => point(before, i), moves = [...solver.free.keys()].filter(i => solver.free[i]);
    for (let i = 1; i <= 60; i++) { breathe(i / 60); physics.step(1 / 60); }
    const crept = Math.max(...moves.map(i => new Vector3(...at(i)).distanceTo(new Vector3(...point(solver.positions, i)))));
    assert.ok(crept < .02, `it crept ${Math.round(1000 * crept)} mm`);
    // Locks used to fold up against the shoulder into a ball. How straight the part
    // of each one runs that lies on the bed, 1 for a line.
    if (hair !== 'curly_bob') for (let end = links - 1; end < solver.count; end += links) {
      let from = end, length = 0;
      while (from > end - links + 1 && at(from - 1)[1] < night.pressed(at(from - 1)[0], at(from - 1)[2]) + .01) from--;
      if (end - from < 3) continue;
      for (let i = from; i < end; i++) length += new Vector3(...at(i)).distanceTo(new Vector3(...at(i + 1)));
      const straight = new Vector3(...at(from)).distanceTo(new Vector3(...at(end))) / length;
      assert.ok(straight > .4, `lock ${(end + 1) / links} lies in a bundle, ${straight.toFixed(2)}`);
    }
    // And none bends back on itself: the widest turn from one segment to the next.
    if (side) for (const i of moves) {
      if (i % links === links - 1 || [i - 1, i, i + 1].some(k => at(k)[1] > night.pressed(at(k)[0], at(k)[2]) + .012)) continue;
      const [p, q, r] = [i - 1, i, i + 1].map(k => new Vector3(at(k)[0], 0, at(k)[2])), turn = q.clone().sub(p).angleTo(r.sub(q)) * 180 / Math.PI;
      assert.ok(turn < 90, `lock ${Math.floor(i / links) + 1} folds by ${Math.round(turn)} degrees`);
    }
    if (side) {
      // Which way the ends point that lie on the bed: 1 when all go one way, 0 for a fan.
      const lies = i => solver.free[i] && at(i)[1] < night.pressed(at(i)[0], at(i)[2]) + .01;
      const ends = moves.filter(i => i % links === links - 1 && lies(i) && lies(i - 2)).map(i => Math.atan2(at(i)[2] - at(i - 2)[2], at(i)[0] - at(i - 2)[0]));
      const together = Math.hypot(...[Math.cos, Math.sin].map(part => ends.reduce((sum, a) => sum + part(a), 0))) / ends.length;
      assert.ok(ends.length > 5 && together > .5, `the locks spread, ${together.toFixed(2)}`);
    }
    physics.dispose();
    human.dispose();
  });
}

test('the body is solid for hair to the front of a belly at term', { skip: !files.includes('female_base.glb') }, async () => {
  const human = assembleHuman(await loadHuman(join(folder, 'female_base.glb')), { pregnancy: 40 }), surface = createHairSurface(human), found = [0, 0, 0, 0], p = new Vector3(), front = new Vector3(0, 0, -1);
  human.root.updateMatrixWorld(true);
  const skin = human.lod[0].find(mesh => mesh.material.name === contract.asset.materials.skin);
  for (let i = 0; i < skin.geometry.attributes.position.count; i++) if (skin.getVertexPosition(i, p).applyMatrix4(skin.matrixWorld).z > front.z && Math.abs(p.x) < .05) front.copy(p);
  surface.update();
  for (const inside of [.02, .06, .1]) {
    const at = surface.toRest(front.x, front.y, front.z - inside, [0, 0, 0]);
    assert.ok(surface.sample(...at, found)[3] < 0, inside + ' m behind the front of the belly counts as free air');
  }
  surface.dispose();
  human.dispose();
});
for (const [k, file] of files.entries()) {
  test(file + ' hair in motion clears the capsules and settles clear of the skin', async () => {
    const base = await loadHuman(join(folder, file));
    // Test both straight and curled lengths on each body. A wide curl can
    // clip the scalp on just one side as the head turns under it.
    for (const id of fitted.filter((id, i) => id === 'long' || id === 'long_curls' || i % files.length === k)) {
      const { human, physics, solver } = withPhysics(base, { hair: id, level: 'live', wardrobe: ['basic_top'] });
      const rest = segments(solver);
      for (const [dt, pose] of motion()) {
        human.setPose(pose);
        physics.step(dt);
        assert.ok(stretch(solver, rest.map(length => length * solver.scale)) < 1.03, id + ' stretches');
        clearance(human, physics, .004);
      }
      const poses = [{}, head(45), head(0, 25)];
      if (id === 'long_curls') poses.push(head(-45));
      for (const pose of poses) {
        human.setPose(pose);
        physics.settle();
        for (const meshes of human.lod) {
          const skin = meshes.find(mesh => mesh.material.name === contract.asset.materials.skin);
          const hit = firstCrossing([skin], meshes.filter(mesh => mesh.material.name.startsWith('Hair_')));
          if (hit) assert.fail(id + ': ' + hit.meshB.name + ' crosses skin at ' + hit.point.toArray() + ' for ' + JSON.stringify(pose));
        }
      }
      physics.dispose();
      human.dispose();
    }
  });
}

test('the hair over the forehead stays at its roots in a walk, and hair that stands off bounces', { skip: !files.includes('female_base.glb') }, async () => {
  const base = await loadHuman(join(folder, 'female_base.glb'));
  // How far, in metres, points of the hair wander over the head in two seconds of walking.
  const wander = (id, picked) => {
    const human = assembleHuman(base, { level: 'live', hair: { id } }), route = planFootsteps({ skeleton: human.skeleton, targetPos: { x: 0, z: 6 } }), physics = createHairPhysics(human);
    const { head } = human.bones, back = new Matrix4(), p = new Vector3(), points = [];
    const place = (mesh, i) => mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).applyMatrix4(back);
    const at = t => { evaluateLocomotionPose(human.skeleton, route, t); human.root.updateMatrixWorld(true); back.copy(head.matrixWorld).invert(); };
    at(0);
    physics.settle();
    for (const mesh of human.lod[0]) {
      const { strand, uv, position } = mesh.geometry.attributes;
      if (mesh.userData.groom && strand) for (let i = 0; i < position.count; i += 3) if (picked(place(mesh, i), uv?.getY(i))) points.push([mesh, i, new Box3()]);
    }
    assert.ok(points.length > 30, id);
    for (let k = 0; k < 210; k++) {
      at(k / 60);
      physics.step(1 / 60);
      if (k > 90 && k % 5 === 0) for (const [mesh, i, box] of points) box.expandByPoint(place(mesh, i));
    }
    const far = points.map(([, , box]) => box.getSize(p).length()).sort((a, b) => a - b);
    physics.dispose();
    human.dispose();
    return far;
  };
  for (const id of ['long_straight', 'bob', 'short']) {
    const far = wander(id, ({ y, z }, along) => z > .06 && y > .08 && (along < .001 || along > .999));
    assert.ok(far[Math.floor(.9 * far.length)] < .005, `${id}: ${far[Math.floor(.9 * far.length)]}`);
  }
  assert.ok(wander('afro', ({ y }) => y > .2).at(-1) > .004);
});
