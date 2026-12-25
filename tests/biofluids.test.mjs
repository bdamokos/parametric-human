import assert from 'node:assert/strict';
import test from 'node:test';
import { describeImpact, describeJet, planFluid, playFluidEvents, readFluid, sampleFilm, sampleFluid, sampleStrand, viscosityAt } from '../src/solvers/biofluids.mjs';
import { meshSurface, planeSurface } from '../src/solvers/fluid-surface.mjs';
import { createFluidMesh } from '../src/physiology/fluid-mesh.mjs';

const wall = () => planeSurface({ at: [0, 0, 0], normal: [0, 0, 1], name: 'wall' });

test('a jet of water breaks up where measured ones do', () => {
  // Weber's law in air: intact length over width is about 12 times the root of the Weber number.
  const jet = describeJet('water', { diameter: .002, speed: 2 });
  assert.equal(jet.regime, 'jet');
  assert.ok(Math.abs(2 * jet.intact / .002 / (12 * Math.sqrt(jet.weber)) - 1) < .1);
  // Rayleigh: drops of 1.89 widths.
  assert.ok(Math.abs(jet.drop / .002 - 1.89) < .03);
  assert.equal(describeJet('water', { diameter: .002, speed: .1 }).regime, 'dripping');
  assert.equal(describeJet('water', { diameter: .004, speed: 40 }).regime, 'spray');
  // A thick liquid holds together longer.
  assert.ok(describeJet('stomach', { diameter: .002, speed: 2 }).intact > jet.intact);
});

test('liquids thin under shear and a yield stress holds slow flow back', () => {
  for (const name of ['saliva', 'mucus', 'blood', 'stomach', 'tears']) assert.ok(viscosityAt(readFluid(name), 1) > 1.3 * viscosityAt(readFluid(name), 200), name);
  assert.equal(viscosityAt(readFluid('water'), 1), viscosityAt(readFluid('water'), 1000));
  assert.throws(() => readFluid('mercury'), /not one of water/);
  assert.throws(() => readFluid({ base: 'water', density: 0 }), RangeError);
});

test('a slanting drop leaves a long stain and a fast one splashes', () => {
  const straight = describeImpact('blood', { diameter: .004, speed: 1 }), slant = describeImpact('blood', { diameter: .004, speed: 4, slant: 30 });
  assert.equal(straight.long, 1);
  assert.ok(Math.abs(slant.long - 2) < 1e-9);
  assert.ok(straight.splash < 1 && describeImpact('blood', { diameter: .004, speed: 5 }).splash > 1);
});

test('a plan is the same every time, reads in any order and keeps its volume', () => {
  const options = { fluid: 'water', at: [0, 1, 0], direction: [1, 0, 0], diameter: .002, speed: 2, duration: .2, surfaces: [planeSurface()], splash: false, seed: 3 };
  const a = planFluid(options), b = planFluid(options), late = sampleFluid(a, .3);
  sampleFluid(a, .05);
  assert.deepEqual(sampleFluid(a, .3), late);
  assert.deepEqual(sampleFluid(b, .3), late);
  assert.notDeepEqual(sampleFluid(planFluid({ ...options, seed: 4 }), .3), late);
  const out = Math.PI * .001 ** 2 * 2 * .2, down = a.pools.reduce((sum, pool) => sum + pool.volume, 0);
  assert.ok(Math.abs(down / out - 1) < .03, down + ' of ' + out);
  // It falls as far as a stone in that time and a little less far ahead.
  const [hit] = a.events.filter(e => e.kind === 'impact');
  assert.ok(Math.abs(hit.t - Math.sqrt(2 / 9.81)) < .03 && hit.point[0] > .75 && hit.point[0] < .92, hit.t + ' ' + hit.point);
});

test('a jet first hangs together, then flies as drops, and a stretchy liquid lasts longer', () => {
  const plan = fluid => planFluid({ fluid, at: [0, 1, 0], direction: [1, .5, 0], diameter: .002, speed: 2, duration: .5, settle: .2 }), long = p => Math.max(...sampleFluid(p, .4).threads.flat().map(({ age }) => age));
  const water = plan('water'), { drops, threads } = sampleFluid(water, .4);
  assert.ok(threads.length && drops.length);
  assert.ok(Math.min(...drops.map(d => d.point[0])) > .15);
  assert.ok(long(plan('mucus')) > 1.5 * long(water));
});

test('a small amount clings to a wall and a larger one runs down it', () => {
  const at = volume => planFluid({ fluid: 'water', at: [0, 1, .05], direction: [0, 0, -1], diameter: .003, speed: 1, flow: volume / .01, duration: .01, drops: { median: Math.cbrt(6 * volume / Math.PI), spread: 1.0001 }, most: 1, surfaces: [wall()], splash: false });
  assert.equal(at(2e-9).runs.length, 0);
  const { runs: [run] } = at(6e-8);
  assert.ok(run.points[0][1] - run.points.at(-1)[1] > .02);
  assert.ok(run.points.every(p => Math.abs(p[2]) < 1e-9));
  for (let i = 1; i < run.times.length; i++) assert.ok(run.times[i] >= run.times[i - 1]);
});

test('events come once each, in order, with what a listener needs', () => {
  const plan = planFluid({ fluid: 'water', at: [0, 1, 0], direction: [1, 0, 0], diameter: .003, speed: 3, duration: .1, surfaces: [planeSurface()], cues: [{ t: .01, kind: 'breath', way: 'out' }] }), told = [];
  const calls = { onFluidImpact: e => told.push(e), onSplash: e => told.push(e), onDrip: e => told.push(e), onExertionBreath: e => told.push(e) };
  for (let t = 0; t < 3; t += 1 / 60) playFluidEvents(plan, t, t + 1 / 60, calls);
  assert.equal(told.length, plan.events.length);
  assert.equal(told[0].kind, 'breath');
  assert.ok(told.some(e => e.kind === 'splash' && e.drops > 0));
  const hit = told.find(e => e.kind === 'impact');
  assert.ok(hit.surface === 'floor' && hit.speed > 3 && hit.volume > 0 && hit.normal[1] === 1);
});

test('ways to a bumpy mesh end on its nearest point, from outside only', () => {
  const positions = [], index = [], n = 13;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) positions.push(.01 * i, .006 * Math.sin(i) * Math.cos(j), .01 * j);
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < n - 1; j++) index.push(i * n + j, i * n + j + 1, i * n + n + j, i * n + j + 1, i * n + n + j + 1, i * n + n + j);
  const surface = meshSurface({ positions: Float32Array.from(positions), index });
  for (let k = 0; k < 200; k++) {
    const a = [.01 + .1 * (k * .618 % 1), .05, .01 + .1 * (k * .414 % 1)], b = [.01 + .1 * (k * .732 % 1), -.05, .01 + .1 * (k * .236 % 1)], hit = surface.cast(a, b), near = surface.closest(hit.point, .004);
    assert.ok(Math.hypot(...near.point.map((x, i) => x - hit.point[i])) < 1e-6);
    const corners = [0, 1, 2].map(c => index[hit.face + c]);
    for (let c = 0; c < 3; c++) assert.ok(Math.abs(corners.reduce((sum, v, q) => sum + hit.weights[q] * positions[3 * v + c], 0) - hit.point[c]) < 1e-6);
    assert.equal(surface.cast(b, a), null);
  }
});

test('drool sinks, thins and tears', () => {
  const at = t => sampleStrand('saliva', { at: [0, 1.5, 0], t });
  assert.equal(at(0).drop, null);
  let last = 0;
  for (let t = .5; !at(t).broken; t += .25) {
    assert.ok(at(t).length >= last && t < 60);
    last = at(t).length;
  }
  assert.ok(last > .02);
});

test('the meshes stay finite, move with the skin and let go of everything', () => {
  const plan = planFluid({ fluid: 'juice', at: [0, .3, .1], direction: [0, .2, -1], diameter: .002, speed: 1.5, duration: .2, surfaces: [wall(), planeSurface()] }), film = createFluidMesh(plan, { detail: .001 });
  for (const t of [0, .05, .15, 1, 4]) {
    film.update(t);
    for (const mesh of film.object.children) for (const attribute of Object.values(mesh.geometry.attributes)) assert.ok(attribute.array.every(Number.isFinite), mesh.name + ' ' + t);
  }
  assert.ok(sampleFilm(plan, 4).length && film.object.children.some(m => m.name === 'Fluid_film' && m.visible));
  let released = 0;
  for (const mesh of film.object.children) mesh.geometry.addEventListener('dispose', () => released++);
  const count = film.object.children.length;
  film.dispose();
  assert.equal(released, count);
});
