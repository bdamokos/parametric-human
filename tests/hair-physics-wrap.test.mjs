// Hair wrapping over what the figure wears: collars, hoods, scarves, straps,
// headbands and implant coils.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { MathUtils, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createChainSolver, createHairPhysics, extractHairColliders, extractWornColliders } from 'parametric-human/solvers/hair-physics';
import { firstCrossing } from './support/clearance.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const outfits = {
  jacket: { wardrobe: ['jacket'] },
  blazer: { wardrobe: ['oxford_shirt', 'blazer'] },
  hoodie: { wardrobe: ['hoodie'] },
  scarf: { wardrobe: ['basic_top'], accessories: ['knit_scarf'] },
  backpack: { wardrobe: ['basic_top'], accessories: ['backpack'] },
  crossbody: { wardrobe: ['basic_top'], accessories: [{ id: 'crossbody_bag', side: 'r' }] },
  headphones: { wardrobe: ['basic_top'], accessories: ['headphones_everyday'] },
  implant: { wardrobe: ['basic_top'], accessories: [{ id: 'cochlear_implant', socket: 'ear_r' }] },
};
// What each outfit must yield, beyond the body.
const expected = {
  jacket: ['neckline'], blazer: ['neckline'], hoodie: ['neckline', 'hood'], scarf: ['neckline'], backpack: ['strap', 'pack'],
  crossbody: ['strap'], headphones: ['band'], implant: ['coil', 'processor'],
};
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
const head = (yaw, pitch = 0, more) => ({ joints: { head: { yaw, pitch }, ...more } });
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
    edges: Array.from({ length: solver.count }, (_, i) => colliders.map((c, k) => !(c.thin || c.wrap) || i % links === 0 ? Infinity :
      segmentGap(point(solver.positions, i - 1), point(solver.positions, i), point(solver.capsules, 2 * k), point(solver.capsules, 2 * k + 1)) / solver.scale)),
  };
}
function wornClearance(physics, before, slack, label) {
  const { solver, colliders } = physics;
  const axes = colliders.map((c, k) => [point(solver.capsules, 2 * k), point(solver.capsules, 2 * k + 1)]);
  let worst = Infinity;
  for (let i = 0; i < solver.count; i++) {
    if (!solver.free[i]) continue;
    const p = point(solver.positions, i), above = point(solver.positions, i - 1);
    colliders.forEach(({ kind, thin, wrap, radius, name }, k) => {
      if (!kind) return;
      const [a, b] = axes[k];
      const gap = toSegment(p, a, b) / solver.scale - (wrap ? radius : Math.min(radius, before.points[i][k]));
      worst = Math.min(worst, gap);
      const give = wrap ? .002 : slack;
      if (gap <= -give) assert.fail(label + ': point ' + i + ' is ' + (-gap * 1000).toFixed(1) + ' mm inside ' + name);
      if (!(thin || wrap) || i % before.links === 0) return;
      // The nearer end cannot approach by more than the length of the link.
      if (gap > toSegment(p, above, above) / solver.scale + radius) return;
      const edge = segmentGap(above, p, a, b) / solver.scale - (wrap ? radius : Math.min(radius, before.edges[i][k]));
      if (edge <= -give) assert.fail(label + ': segment ' + i + ' passes ' + (-edge * 1000).toFixed(1) + ' mm into ' + name);
    });
  }
  return worst;
}
const lengthsOf = solver => Array.from({ length: solver.count }, (_, i) =>
  i ? Math.hypot(...point(solver.positions, i).map((v, k) => v - solver.positions[3 * i - 3 + k])) / solver.scale : 0);

// Run a styled, dressed figure through the motion, then let it rest.
function wrapRun(base, id, outfit, { slack = .013, quality } = {}) {
  const human = assembleHuman(base, { hair: id, ...outfits[outfit], ...(quality && { quality }) });
  const physics = createHairPhysics(human), { solver } = physics, label = id + ' in ' + outfit;
  assert.ok(physics.particles, label);
  for (const kind of expected[outfit]) assert.ok(physics.colliders.some(c => c.kind === kind), label + ' needs ' + kind);
  const before = rest(physics), lengths = lengthsOf(solver);
  let worst = Infinity;
  for (const [dt, pose] of motion()) {
    human.setPose(pose);
    physics.step(dt);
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
      if (c.kind === 'band' || c.kind === 'coil' || c.kind === 'processor') assert.equal(c.bone, 'head', c.name + ' rides on the head');
      else assert.match(c.bone, /^(spine_0[123]|neck_01|clavicle_[lr])$/, c.name + ' rides on the torso');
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

test('the headband and coil colliders turn with the head and the straps stay on the shoulders', () => {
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

async function rests(t, run, id, outfit) {
  await t.test(id + ' in ' + outfit + ' comes to rest', () => {
    assert.ok(run.jump < 5e-5, id + ' in ' + outfit + ' still moves ' + (run.jump * 1000).toFixed(3) + ' mm a frame at rest');
  });
}

test('hair over straps, headbands and coils, and over collars, hoods and scarves, stays clear, keeps its length and comes to rest', async t => {
  const base = syntheticHuman();
  for (const outfit of Object.keys(outfits)) {
    for (const id of ['long', 'shoulder_layers', 'braid']) {
      const run = wrapRun(base, id, outfit);
      await rests(t, run, id, outfit);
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
  assert.ok(physics.colliders.filter(c => c.kind).length > 20);
  const time = () => {
    let elapsed = 0;
    for (const [dt, pose] of poses) {
      human.setPose(pose);
      const start = performance.now();
      physics.step(dt);
      elapsed += performance.now() - start;
    }
    return elapsed / poses.length;
  };
  time();
  // The quickest of a few runs, so that a busy machine does not fail the budget.
  let cost = Infinity;
  for (let run = 0; run < 8 && cost >= 1; run++) cost = Math.min(cost, time());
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
for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  test(file + ' long and medium hair wraps over worn things in motion', async t => {
    const base = await loadHuman(join(folder, file));
    for (const outfit of Object.keys(outfits)) {
      for (const id of styles) {
        await t.test(id + ' in ' + outfit, async t => {
          const run = wrapRun(base, id, outfit, { quality: 'standard' });
          const { human, physics } = run;
          await rests(t, run, id, outfit);
          // The sampled cards stay out of each worn thing, as far as the styled
          // hair did, in a turn and a tilt.
          await t.test(id + ' in ' + outfit + ' keeps its cards out', () => {
            try {
              human.setPose({});
              physics.reset();
              const styled = vertexDepths(human, physics);
              for (const pose of [head(50, 10), { joints: { head: { yaw: -35, pitch: 20, tilt: 15 } } }]) {
                human.setPose(pose);
                physics.settle();
                vertexDepths(human, physics).forEach((row, v) => row.forEach((d, k) => {
                  const limit = physics.colliders[k].wrap ? .002 : Math.max(styled[v][k], 0) + .012;
                  assert.ok(d < limit, id + ' in ' + outfit + ': a hair vertex is ' +
                    (d * 1000).toFixed(0) + ' mm inside ' + physics.colliders[k].name + ' in ' + JSON.stringify(pose));
                }));
              }
            } finally {
              physics.dispose();
              human.dispose();
            }
          });
        });
      }
    }
  });
}

// Check actual skinned vertices. A guide may slide smoothly while a
// corner of the card it carries switches sides of the backpack seam.
function turnOverStrap(human, physics, lengths) {
  function pose(i) {
    const turn = MathUtils.smootherstep(i, 66, 96), arm = { abduct: 12 }, elbow = { flex: 7 };
    return { surfaceY: 0, joints: { shoulder_l: arm, shoulder_r: arm, elbow_l: elbow, elbow_r: elbow,
      head: { yaw: 50 * MathUtils.smootherstep(i, 12, 42) - 95 * turn, pitch: 4 * (1 - turn) } } };
  }
  human.setPose(pose(0));
  physics.settle();
  const p = new Vector3(), sample = lengths.filter(m => m.geometry.userData.guide).map(mesh => {
    const size = mesh.geometry.attributes.position.count * 3;
    return { mesh, last: new Float32Array(size), prior: new Float32Array(size) };
  });
  assert.ok(sample.length);
  let peak = 0;
  for (let i = 1; i <= 126; i++) {
    human.setPose(pose(i));
    physics.step(1 / 60);
    if (i < 65) continue;
    for (const { mesh, last, prior } of sample) {
      for (let j = 0; j < last.length; j += 3) {
        mesh.getVertexPosition(j / 3, p);
        if (i > 66) {
          const x = p.x - 2 * last[j] + prior[j];
          const y = p.y - 2 * last[j + 1] + prior[j + 1];
          const z = p.z - 2 * last[j + 2] + prior[j + 2];
          peak = Math.max(peak, x * x + y * y + z * z);
        }
        prior[j] = last[j]; prior[j + 1] = last[j + 1]; prior[j + 2] = last[j + 2];
        p.toArray(last, j);
      }
    }
  }
  // A contact may redirect a lock, but should never kick it halfway
  // across a skin cell in a single 60 Hz frame.
  assert.ok(Math.sqrt(peak) < .018, 'seam kick of ' + (Math.sqrt(peak) * 1000).toFixed(1) + ' mm/frame²');
}

// A capsule can miss a folded seam or the card between neighbouring
// guides. Compare triangles of the moving mesh with the worn surface.
const surfaces = [
  ['ponytail', 'blazer', /^Garment_/],
  ['long', 'blazer', /^Garment_/],
  ['lob', 'field_jacket', /^Garment_/],
  ['ponytail', 'field_jacket', /^Garment_/],
  ['long', 'hoodie', /^Garment_/],
  ['lob', 'hoodie', /^Garment_/],
  ['shoulder_layers', 'hoodie', /^Garment_/],
  ['shoulder_layers', 'scarf', /knit_scarf/],
  ['shoulder_layers', 'crossbody', /strap/],
  ['long', 'backpack', /strap|canvas/],
  ['long_straight', 'backpack', /strap|canvas/],
];
for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  test(file + ' hair cards and backing clear the outer cloth', async t => {
    const base = await loadHuman(join(folder, file));
    for (const [hair, look, pattern] of surfaces) {
      await t.test(hair + ' over ' + look, () => {
        const outfit = outfits[look] ?? { wardrobe: ['field_jacket', 'cargo_pants', 'hiking_boot'] };
        const human = assembleHuman(base, { hair, ...outfit, quality: 'standard' });
        human.setPose({});
        const meshes = [...new Set(human.lod[0])];
        const worn = meshes.filter(m => pattern.test(m.material.name));
        const lengths = meshes.filter(m => m.userData.hair);
        assert.ok(worn.length && lengths.some(m => m.material.name.endsWith('_cards')));
        function clear(label) {
          human.root.updateMatrixWorld(true);
          const hit = firstCrossing(worn, lengths);
          if (hit) assert.fail(label + ': ' + hit.meshB.name + ' crosses ' + hit.meshA.material.name +
            ' at ' + hit.point.toArray().map(v => v.toFixed(3)));
        }
        // The tied tail should already hang behind the jacket before motion.
        if (hair === 'ponytail') {
          clear('styled');
          // A reversed collar normal can spin a lock through its own
          // centre. No ribbon edge in the middle of the tail should
          // traverse even the radius of the bundle in one span.
          const { index, attributes, userData } = lengths.find(m => m.geometry.userData.guide &&
            m.material.name.endsWith('_cards')).geometry;
          const { along } = userData.guide;
          for (let i = 0; i < index.count; i++) {
            const a = index.getX(i), b = index.getX(i % 3 === 2 ? i - 2 : i + 1);
            if (along[a] < .25 || along[a] > .8 || Math.abs(along[a] - along[b]) < .001) continue;
            const span = Math.abs(attributes.position.getX(a) - attributes.position.getX(b));
            assert.ok(span < .015, 'tail twisted across ' + span * 1000 + ' mm at ' + along[a]);
          }
        }
        const physics = createHairPhysics(human);
        try {
          // A still renderer can draw the attached mesh before the first tick.
          clear('attached');
          for (const [yaw, pitch, tilt] of [[0, 0, 0], [50, 4, 0], [-45, 0, 0], [0, 0, 16], [-35, 20, 15], [0, 20, 0]]) {
            human.setPose({ joints: { head: { yaw, pitch, tilt } } });
            physics.settle();
            clear('settled at ' + [yaw, pitch, tilt]);
          }
          // An idle frame immediately after settling must not introduce a
          // second skin correction. Check the actual card tips as well as guides.
          const cards = lengths.find(m => m.material.name.endsWith('_cards'));
          const read = () => Array.from({ length: 32 }, (_, i) =>
            cards.getVertexPosition(Math.floor(i * cards.geometry.attributes.position.count / 32), new Vector3()));
          const settled = read();
          physics.step(1 / 60);
          assert.ok(read().every((p, i) => p.distanceTo(settled[i]) < .00015), 'hair moved after settling');
          // Catch a lock passing through the garment between two clear poses.
          for (let i = 1; i <= 30; i++) {
            human.setPose(head(50 * i / 30, 20 * (1 - i / 30)));
            physics.step(1 / 60);
            if (i % 10 === 0) clear('turn frame ' + i);
          }
          assert.ok(read().some((p, i) => p.distanceTo(settled[i]) > .01), 'hair failed to wake on a turn');
          if (look === 'backpack') turnOverStrap(human, physics, lengths);
        } finally {
          physics.dispose();
          human.dispose();
        }
      });
    }
  });
}

function assertWornSurfaceClear(human, label) {
  const meshes = [...new Set(human.lod[0])];
  const worn = meshes.filter(mesh => [mesh.material].flat().some(({ name }) => /^(Garment_|Accessory_)/.test(name)));
  const hair = meshes.filter(mesh => mesh.userData.hair);
  assert.ok(worn.length && hair.some(mesh => mesh.material.name.endsWith('_cards')));
  human.root.updateMatrixWorld(true);
  const hit = firstCrossing(worn, hair);
  if (hit) {
    const surface = hit.meshA.name || [hit.meshA.material].flat().map(({ name }) => name).join(', ');
    assert.fail(label + ': ' + hit.meshB.name + ' crosses ' + surface +
      ' at ' + hit.point.toArray().map(v => v.toFixed(3)));
  }
}

function backpackPose(seat, twist, lean) {
  const hip = { raise: 90 }, knee = { flex: 90 };
  const legs = seat ? { hip_l: hip, hip_r: hip, knee_l: knee, knee_r: knee } : {};
  return { seat, surfaceY: seat ? .45 : 0, joints: { ...legs, spine: { twist, lean } } };
}

for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  test(file + ' long hair settles outside clothing at extreme head turns', async t => {
    const base = await loadHuman(join(folder, file));
    for (const look of ['blazer', 'hoodie', 'implant']) {
      await t.test(look, () => {
        const human = assembleHuman(base, { hair: 'long', ...outfits[look], quality: 'standard' });
        const physics = createHairPhysics(human);
        try {
          for (const angle of [60, 65, 70, 75]) for (const yaw of [angle, -angle]) {
            human.setPose(head(yaw));
            physics.settle();
            assertWornSurfaceClear(human, 'settled at ' + yaw + '° yaw');
          }
        } finally {
          physics.dispose();
          human.dispose();
        }
      });
    }
  });

  test(file + ' long hair clears the refitted backpack while the spine moves', async t => {
    const base = await loadHuman(join(folder, file));
    for (const hair of ['long', 'long_straight']) {
      const recipe = { hair, ...outfits.backpack, quality: 'standard' };
      await t.test(hair + ' attaches clear of a backpack in a twisted seated pose', () => {
        const human = assembleHuman(base, { ...recipe, pose: backpackPose(true, 20, -10) });
        const physics = createHairPhysics(human);
        try {
          assertWornSurfaceClear(human, 'attached when seated with 20° twist and −10° lean');
          physics.step(1 / 60);
          assertWornSurfaceClear(human, 'first step when seated with 20° twist and −10° lean');
        } finally {
          physics.dispose();
          human.dispose();
        }
      });

      await t.test(hair, () => {
        const human = assembleHuman(base, recipe);
        const physics = createHairPhysics(human);
        try {
          for (const seat of [false, true]) {
            const path = seat ? [[20, 10], [-20, 10], [-20, -10], [20, -10], [0, 0]] : [[20, 0], [-20, 0], [0, 0]];
            const label = seat ? 'seated' : 'standing';
            human.setPose(backpackPose(seat, 0, 0));
            physics.settle();
            assertWornSurfaceClear(human, label + ' at rest');
            let twist = 0, lean = 0;
            for (const [nextTwist, nextLean] of path) {
              for (let frame = 1; frame <= 18; frame++) {
                const blend = MathUtils.smootherstep(frame, 0, 18);
                human.setPose(backpackPose(seat, MathUtils.lerp(twist, nextTwist, blend), MathUtils.lerp(lean, nextLean, blend)));
                physics.step(1 / 60);
                assertWornSurfaceClear(human, label + ' moving from ' + [twist, lean] + ' to ' + [nextTwist, nextLean] + ' frame ' + frame);
              }
              twist = nextTwist;
              lean = nextLean;
            }
          }
        } finally {
          physics.dispose();
          human.dispose();
        }
      });
    }
  });
}

// A clear garment can still tear a ribbon where the head hands motion to
// the lengths. Inspect every edge, including those across the grain and
// those shared by two triangles on opposite sides of the binding boundary.
function checkStretch(mesh, label) {
  const { index, attributes: { position } } = mesh.geometry;
  const posed = Array.from({ length: position.count }, (_, i) => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld));
  const a = new Vector3(), b = new Vector3();
  let largest = 0;
  for (let k = 0; k < index.count; k++) {
    const i = index.getX(k), j = index.getX(k % 3 === 2 ? k - 2 : k + 1);
    const rest = a.fromBufferAttribute(position, i).applyMatrix4(mesh.bindMatrix)
      .distanceTo(b.fromBufferAttribute(position, j).applyMatrix4(mesh.bindMatrix));
    if (rest > 1e-6) largest = Math.max(largest, posed[i].distanceTo(posed[j]) / rest);
  }
  assert.ok(largest > 0 && largest < 2.5, label + ' stretched an edge by ' + largest.toFixed(2) + ' times');
}

for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  test(file + ' the crown and hanging cards stay joined through a reversal over cloth', async () => {
    const base = await loadHuman(join(folder, file));
    for (const [hair, outfit] of [['long', 'hoodie'], ['long_straight', 'backpack']]) {
      const arm = { abduct: 12 }, elbow = { flex: 7 };
      const pose = yaw => head(yaw, 0, { shoulder_l: arm, shoulder_r: arm, elbow_l: elbow, elbow_r: elbow });
      const human = assembleHuman(base, { hair, ...outfits[outfit], pose: pose(0) });
      const physics = createHairPhysics(human);
      const cards = human.lod[0].find(m => m.geometry.userData.guide && m.material.name.endsWith('_cards'));
      physics.settle();
      let previous = 0;
      for (const yaw of [50, -45, 0]) {
        for (let i = 1; i <= 42; i++) {
          human.setPose(pose(MathUtils.lerp(previous, yaw, MathUtils.smootherstep(i, 0, 30))));
          physics.step(1 / 60);
          if (i === 18 || i === 42) checkStretch(cards, outfit + ' turning to ' + yaw);
        }
        previous = yaw;
      }
      physics.dispose();
      human.dispose();
    }
  });
}
