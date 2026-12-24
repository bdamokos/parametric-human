// Hair wrapping over what the figure wears: collars, hoods, scarves, straps and
// packs as one measured surface, headbands and implant coils as colliders.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createChainSolver, createHairPhysics, extractHairColliders, extractWornColliders } from 'parametric-human/solvers/hair-physics';
import { syntheticHuman } from './support/synthetic.mjs';
import { cover } from './support/cover.mjs';
import { head, outfits } from './support/worn.mjs';
import { slowness, spent } from './support/work.mjs';

// The colliders of each outfit, beyond the body. The surface holds the rest.
const expected = { jacket: [], blazer: [], hoodie: [], scarf: [], backpack: [], crossbody: [], headphones: ['band'], implant: ['coil', 'processor'] };
const styles = ['long', 'long_straight', 'lob', 'shoulder_layers', 'braid', 'ponytail'];

const point = (array, i) => [array[3 * i], array[3 * i + 1], array[3 * i + 2]];
function toSegment(p, a, b) {
  const x = p[0] - a[0], y = p[1] - a[1], z = p[2] - a[2];
  const u = b[0] - a[0], v = b[1] - a[1], w = b[2] - a[2];
  const t = Math.min(1, Math.max(0, (x * u + y * v + z * w) / (u * u + v * v + w * w) || 0));
  return Math.sqrt((x - u * t) ** 2 + (y - v * t) ** 2 + (z - w * t) ** 2);
}
// The gap between two segments, sampled finely enough for centimetre parts.
function segmentGap(p0, p1, q0, q1) {
  let best = Infinity;
  const p = [];
  for (let k = 0; k <= 24; k++) {
    const f = k / 24;
    for (let e = 0; e < 3; e++) p[e] = p0[e] + (p1[e] - p0[e]) * f;
    best = Math.min(best, toSegment(p, q0, q1));
  }
  return best;
}
// Turns, tilts, nods and a shrug, with uneven frame times.
function* motion(seconds = 2.5) {
  const steps = [1 / 60, 1 / 60, 1 / 144, 1 / 30, 1 / 60, 1 / 24, 1 / 90, 1 / 60];
  for (let t = 0, i = 0; t < seconds; t += steps[i++ % steps.length]) {
    const shrug = { raise: 18 + 18 * Math.sin(2.3 * t), abduct: 12 };
    yield [steps[i % steps.length], {
      joints: {
        head: { yaw: 60 * Math.sin(3.4 * t), pitch: 22 * Math.sin(2.1 * t), tilt: 12 * Math.sin(1.6 * t) },
        neck: { pitch: 5 * Math.sin(2.1 * t) },
        spine: { twist: 12 * Math.sin(2.7 * t) },
        shoulder_l: shrug, shoulder_r: shrug,
      },
    }];
  }
}

// Every free point and every segment against every worn collider, as far as
// the styled hair leaves room for it.
function rest(physics) {
  const { solver, colliders } = physics, links = solver.count / physics.chains;
  return {
    links,
    points: Array.from({ length: solver.count }, (_, i) => colliders.map((c, k) => !c.kind ? Infinity :
      toSegment(point(solver.positions, i), point(solver.capsules, 2 * k), point(solver.capsules, 2 * k + 1)) / solver.scale)),
    edges: Array.from({ length: solver.count }, (_, i) => colliders.map((c, k) => !c.thin || i % links === 0 ? Infinity :
      segmentGap(point(solver.positions, i - 1), point(solver.positions, i), point(solver.capsules, 2 * k), point(solver.capsules, 2 * k + 1)) / solver.scale)),
  };
}
// The free points, and the middle of each segment, against the surface. The
// chain may lie as close as it was styled, and closes to 8 mm over the clothes.
// A middle styled deeper than its ends eases out in the first quarter second.
const sample = [0, 0, 0, 0], at = [0, 0, 0];
function surfaceGap({ surface, solver }, x, y, z) {
  surface.toRest(x, y, z, at);
  return surface.sample(...at, sample)[3];
}
function surfaceClearance(physics, label) {
  const { surface, solver } = physics, links = solver.count / physics.chains, { bind } = physics;
  let worst = Infinity;
  for (let i = 0; i < solver.count; i++) {
    if (!solver.free[i]) continue;
    const p = point(solver.positions, i), above = point(solver.positions, i - 1);
    for (const [q, styled] of [[p, bind[i]], ...(i % links > 1 ? [[p.map((v, k) => (v + above[k]) / 2), Math.min(bind[i], bind[i - 1], physics.halfway?.[i] ?? 0)]] : [])]) {
      if (styled < -.03) continue;
      const gap = surfaceGap(physics, ...q) - Math.min(0, styled);
      worst = Math.min(worst, gap);
      if (gap < -.003) assert.fail(label + ': point ' + i + ' is ' + (-gap * 1000).toFixed(1) + ' mm inside the clothes');
    }
  }
  return worst;
}
function wornClearance(physics, before, slack, label) {
  const { solver, colliders } = physics;
  const axes = colliders.map((c, k) => [point(solver.capsules, 2 * k), point(solver.capsules, 2 * k + 1)]);
  let worst = Infinity;
  for (let i = 0; i < solver.count; i++) {
    if (!solver.free[i]) continue;
    const p = point(solver.positions, i), above = point(solver.positions, i - 1);
    colliders.forEach(({ kind, thin, radius, name }, k) => {
      if (!kind) return;
      const [a, b] = axes[k];
      const gap = toSegment(p, a, b) / solver.scale - Math.min(radius, before.points[i][k]);
      worst = Math.min(worst, gap);
      if (gap <= -slack) assert.fail(label + ': point ' + i + ' is ' + (-gap * 1000).toFixed(1) + ' mm inside ' + name);
      if (!thin || i % before.links === 0) return;
      // The nearer end cannot approach by more than the length of the link.
      if (gap > toSegment(p, above, above) / solver.scale + radius) return;
      const edge = segmentGap(above, p, a, b) / solver.scale - Math.min(radius, before.edges[i][k]);
      if (edge <= -slack) assert.fail(label + ': segment ' + i + ' passes ' + (-edge * 1000).toFixed(1) + ' mm into ' + name);
    });
  }
  return Math.min(worst, surfaceClearance(physics, label));
}
const lengthsOf = solver => Array.from({ length: solver.count }, (_, i) =>
  i ? Math.hypot(...point(solver.positions, i).map((v, k) => v - solver.positions[3 * i - 3 + k])) / solver.scale : 0);

// Run a styled, dressed figure through the motion, then let it rest.
function wrapRun(base, id, outfit, { slack = .013, quality } = {}) {
  const human = assembleHuman(base, { hair: id, ...outfits[outfit], ...(quality && { level: quality }) });
  const physics = createHairPhysics(human), { solver } = physics, label = id + ' in ' + outfit;
  assert.ok(physics.particles, label);
  for (const kind of expected[outfit]) assert.ok(physics.colliders.some(c => c.kind === kind), label + ' needs ' + kind);
  // How far each point was styled off the clothes.
  const bare = assembleHuman(base, { hair: id, ...outfits[outfit], ...(quality && { level: quality }) }), plain = createHairPhysics(bare);
  physics.bind = Array.from({ length: solver.count }, (_, i) => surfaceGap(plain, ...point(plain.solver.targets, i)));
  physics.halfway = physics.bind.map((_, i) => i &&
    surfaceGap(plain, ...point(plain.solver.targets, i).map((v, k) => (v + plain.solver.targets[3 * i - 3 + k]) / 2)));
  plain.dispose();
  bare.dispose();
  const before = rest(physics), lengths = lengthsOf(solver);
  let worst = Infinity, time = 0;
  for (const [dt, pose] of motion()) {
    human.setPose(pose);
    physics.step(dt);
    if ((time += dt) > .25) physics.halfway = null;
    assert.ok(solver.positions.every(Number.isFinite) && solver.rotations.every(Number.isFinite), label + ' is finite');
    const now = lengthsOf(solver);
    for (let i = 1; i < solver.count; i++) {
      if (solver.free[i]) assert.ok(now[i] / lengths[i] < 1.03, label + ' stretches ' + (now[i] / lengths[i]).toFixed(3) + ' at ' + i);
    }
    worst = Math.min(worst, wornClearance(physics, before, slack, label));
  }
  // Check every particle, including those held off the fabric by the
  // thickness of their lock. A frozen head must leave no visible buzz.
  let jump = 0;
  human.setPose({});
  for (let i = 0; i < 480; i++) {
    const last = [...solver.positions];
    physics.step(1 / 60);
    if (i <= 420) continue;
    for (let p = 0; p < solver.count; p++) {
      jump = Math.max(jump, Math.hypot(...[0, 1, 2].map(e => last[3 * p + e] - solver.positions[3 * p + e])));
    }
  }
  wornClearance(physics, before, slack, label + ' at rest');
  return { human, physics, solver, worst, jump };
}

test('the worn colliders follow what the figure wears, on the joints that carry it', () => {
  const base = syntheticHuman();
  for (const [outfit, kinds] of Object.entries(expected)) {
    const human = assembleHuman(base, { hair: 'long', ...outfits[outfit] });
    const worn = extractWornColliders(human), all = extractHairColliders(human);
    // A renamed material or a lost socket transform would drop or misplace these.
    for (const kind of kinds) assert.ok(worn.some(c => c.kind === kind), outfit + ' gives a ' + kind);
    assert.deepEqual(all.filter(c => c.kind).map(c => c.name), worn.map(c => c.name), 'extractHairColliders includes them');
    for (const c of worn) {
      assert.ok(human.bones[c.bone] && [...c.a, ...c.b].every(Number.isFinite) && c.radius > .004 && c.radius < .05, outfit + ' ' + c.name);
      assert.equal(c.bone, 'head', c.name + ' rides on the head');
    }
    // Each collider sits on its part: some vertex of the part lies within
    // its radius and a centimetre of every axis end.
    const parts = [...new Set(human.lod.flat())].filter(mesh => /^(Accessory_|Garment_)/.test(mesh.material.name));
    human.root.updateMatrixWorld(true);
    const surface = parts.flatMap(mesh => Array.from({ length: mesh.geometry.attributes.position.count }, (_, i) =>
      mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld).toArray()));
    for (const c of worn) {
      for (const end of [c.a, c.b]) {
        const near = surface.reduce((best, p) => Math.min(best, Math.hypot(...p.map((v, k) => v - end[k]))), Infinity);
        assert.ok(near < c.radius + .02, outfit + ' ' + c.name + ' floats ' + (near * 1000).toFixed(0) + ' mm off its part');
      }
    }
    human.dispose();
  }
});

test('the headband and coil colliders turn with the head', () => {
  const human = assembleHuman(syntheticHuman(), { hair: 'long', ...outfits.headphones });
  const physics = createHairPhysics(human), band = physics.colliders.findIndex(c => c.kind === 'band');
  const parts = [...new Set(human.lod.flat())].filter(mesh => /_band$/.test(mesh.material.name));
  for (const pose of [head(50, 15), head(-40, -20), { joints: { shoulder_l: { raise: 60 } } }]) {
    human.setPose(pose);
    physics.step(1 / 60);
    human.root.updateMatrixWorld(true);
    // Riding on the wrong joint or staying in bind space leaves it behind.
    const end = point(physics.solver.capsules, 2 * band);
    const near = parts.flatMap(mesh => Array.from({ length: mesh.geometry.attributes.position.count }, (_, i) =>
      mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld))).reduce((best, p) =>
      Math.min(best, Math.hypot(p.x - end[0], p.y - end[1], p.z - end[2])), Infinity);
    assert.ok(near < .03, 'the band collider is ' + (near * 1000).toFixed(0) + ' mm from the band in ' + JSON.stringify(pose));
  }
  physics.dispose();
  human.dispose();
});

test('a thin strap sweeping through hanging hair catches it instead of passing through', () => {
  // A 3 mm strap, front to back, sweeps under the root of a hanging chain at
  // 3 m/s, further in one substep than its own thickness, and stops.
  const points = Array.from({ length: 9 }, (_, j) => [0, 1.7 - .03 * j, 0]);
  for (const thin of [true, false]) {
    const solver = createChainSolver([{ points, radius: .002 }], { colliders: [{ a: [-.1, 1.65, -.5], b: [-.1, 1.65, .5], radius: .003, thin }] });
    for (let step = 0; step < 150; step++) {
      const x = -.1 + .05 * Math.min(step, 4);
      solver.capsules.set([x, 1.65, -.5, x, 1.65, .5]);
      solver.step(1 / 60);
    }
    // Caught, the hair drapes over the strap and hangs beyond it. Passed
    // through, it still hangs where it was.
    const lowest = Array.from({ length: solver.count }, (_, i) => point(solver.positions, i)).reduce((low, p) => p[1] < low[1] ? p : low);
    assert.equal(lowest[0] > .1, thin, (thin ? 'the strap let the hair through' : 'a point-only collider should be tunnelled here') +
      ', lowest point at x = ' + lowest[0].toFixed(3));
  }
});

function assertRest(run, id, outfit) {
  assert.ok(run.jump < 5e-5, id + ' in ' + outfit + ' still moves ' + (run.jump * 1000).toFixed(3) + ' mm a frame at rest');
}

test('hair over straps, headbands and coils, and over collars, hoods and scarves, stays clear, keeps its length and comes to rest', () => {
  const base = syntheticHuman();
  for (const outfit of Object.keys(outfits)) {
    for (const id of ['long', 'shoulder_layers', 'braid']) {
      const run = wrapRun(base, id, outfit);
      assertRest(run, id, outfit);
      run.physics.dispose();
      run.human.dispose();
    }
  }
});

test('the same steps give the same wrapped hair, and settling forgets the past', () => {
  const base = syntheticHuman(), recipe = { hair: 'long', wardrobe: ['jacket'], accessories: ['backpack', 'headphones_everyday'] };
  const run = () => {
    const human = assembleHuman(base, recipe), physics = createHairPhysics(human);
    for (const [dt, pose] of motion(1.2)) {
      human.setPose(pose);
      physics.step(dt);
    }
    return { human, physics, state: [...physics.solver.positions, ...physics.solver.rotations] };
  };
  const a = run(), b = run();
  assert.deepEqual(a.state, b.state);
  for (let i = 0; i < 30; i++) b.physics.step(1 / 50);
  for (const { human, physics } of [a, b]) {
    human.setPose(head(30, 15));
    physics.settle();
  }
  assert.deepEqual([...a.physics.solver.positions], [...b.physics.solver.positions]);
  // A cut carries the wrapped hair along as it hangs.
  const { human, physics } = a, { solver } = physics;
  const offsets = () => Array.from({ length: solver.count }, (_, i) =>
    Math.hypot(...point(solver.positions, i).map((v, k) => v - solver.targets[3 * i + k])));
  const hanging = offsets();
  human.setPose({ ...head(30, 15), root: { x: 3, yaw: 120 } });
  physics.step(0);
  assert.ok(offsets().every((d, i) => Math.abs(d - hanging[i]) < .002), 'the hair is left behind in a cut');
  for (const run of [a, b]) {
    run.physics.dispose();
    run.human.dispose();
  }
});

test('a step with every worn collider stays within the frame budget', () => {
  const human = assembleHuman(syntheticHuman(), {
    hair: 'long', wardrobe: ['hoodie'],
    accessories: ['backpack', 'knit_scarf', 'headphones_everyday', { id: 'cochlear_implant', socket: 'ear_r' }],
  });
  const physics = createHairPhysics(human), poses = [...motion(2)];
  assert.ok(physics.colliders.filter(c => c.kind).length > 6 && physics.surface.wraps);
  const time = () => {
    let elapsed = 0;
    for (const [dt, pose] of poses) {
      human.setPose(pose);
      const start = spent();
      physics.step(dt);
      elapsed += spent() - start;
    }
    return elapsed / poses.length;
  };
  time();
  // The quickest of a few runs, so that a busy machine does not fail the budget.
  let cost = Infinity;
  for (let run = 0; run < 8 && cost >= 1; run++) cost = Math.min(cost, time() / slowness());
  console.log('Dressed hair', cost.toFixed(3), 'ms/step');
  assert.ok(cost < 1, cost.toFixed(3) + ' ms a step');
  physics.dispose();
  human.dispose();
});

// The cards between two chains that part over a strap or collar would cut
// through it. Sample the hair vertices and compare their depth inside each
// worn collider with the styled hair at rest.
function vertexDepths(human, physics) {
  const { solver, colliders } = physics;
  const meshes = [...new Set(human.lod[0])].filter(mesh => mesh.userData.hair);
  human.root.updateMatrixWorld(true);
  const depth = [];
  for (const mesh of meshes) {
    const { count } = mesh.geometry.attributes.position;
    for (let i = 0; i < count; i += 7) {
      const p = mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld).toArray();
      depth.push(colliders.map(({ kind, radius }, k) => kind ? radius * solver.scale -
        toSegment(p, point(solver.capsules, 2 * k), point(solver.capsules, 2 * k + 1)) : -Infinity));
    }
  }
  return depth;
}

const folder = process.env.HUMAN_BASES;
const files = folder ? (await readdir(folder)).filter(name => name.endsWith('_base.glb')) : [];
// Every outfit and every style once, on a body each.
if (files.length) test('long and medium hair keeps its length over worn things in motion and comes to rest', async () => {
  const bases = {};
  for (const { id, outfit, file } of cover({ outfit: Object.keys(outfits), id: styles, file: files }).sort((a, b) => a.file < b.file ? -1 : 1)) {
    bases[file] ??= await loadHuman(join(folder, file));
    const run = wrapRun(bases[file], id, outfit, { level: 'live' }), { human, physics } = run;
    assertRest(run, id, outfit);
    // The cards stay out of a headband and a coil as far as the styled hair did.
    if (expected[outfit].length) {
      human.setPose({});
      physics.reset();
      const styled = vertexDepths(human, physics);
      human.setPose({ joints: { head: { yaw: -35, pitch: 20, tilt: 15 } } });
      physics.settle();
      vertexDepths(human, physics).forEach((row, v) => row.forEach((d, k) => {
        if (d >= Math.max(styled[v][k], 0) + .012) assert.fail(id + ' in ' + outfit + ': a hair vertex is ' + (d * 1000).toFixed(0) + ' mm inside ' + physics.colliders[k].name);
      }));
    }
    physics.dispose();
    human.dispose();
  }
});
