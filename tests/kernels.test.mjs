// The cloth solvers with compiled loops give the shapes of those in JavaScript, and a page
// that can't have them goes on in JavaScript.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { assembleHuman } from '../src/index.mjs';
import { loadHuman } from '../src/node/index.mjs';
import { faster } from '../src/shared/crew.mjs';
import { bikeMotion } from '../src/solvers/bike-cloth.mjs';
import { planBikeMount } from '../src/solvers/bike-mount.mjs';
import { planBikeRide } from '../src/solvers/bike-ride.mjs';
import { createClothOver, prepareClothOver } from '../src/solvers/cloth-over.mjs';
import { planSitting } from '../src/solvers/index.mjs';
import { clothDigest, digest } from './support/cloth-digest.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const folder = process.env.HUMAN_BASES, arms = { shoulder_l: { raise: 110, abduct: 20 }, shoulder_r: { abduct: 80 }, elbow_l: { flex: 40 }, spine: { lean: 15 } };
const cases = [
  ['a skirt, a shirt and a coat', 'female', ['pleated_skirt', 'oxford_shirt', 'peacoat'], (human, keep) => {
    human.setPose({ joints: arms });
    keep('with raised arms');
    const { pose } = planSitting(human, { seat: .45 });
    human.setPose(pose);
    keep('on a lap');
    createClothOver(human, { pose, seat: { height: .45, thick: .05, back: true } }).pose();
    keep('on a chair');
  }],
  ['a shirt and a blazer', 'male', ['oxford_shirt', 'blazer', 'chinos'], (human, keep) => {
    human.setPose({ joints: arms });
    keep('with raised arms');
  }],
  ['a skirt on a bicycle', null, ['pleated_skirt'], (human, keep) => {
    const ride = planBikeRide({ skeleton: human.skeleton, duration: 3, stops: [{ time: 0, seconds: 1.8 }] }), cloth = createClothOver(human, bikeMotion(human, [planBikeMount({ ride }), ride]));
    for (const share of [.3, .6, 1]) { cloth.sample(share * cloth.duration); keep(`${100 * share} % of the way`); }
    cloth.dispose();
  }],
].filter(([, base]) => !base || folder);
const models = await Promise.all(cases.map(([, base]) => base ? loadHuman(`${folder}/${base}_base.glb`) : syntheticHuman()));
const shapesOf = ([, , wardrobe, act], model) => {
  const human = assembleHuman(model, { wardrobe, hair: null }), kept = [];
  act(human, step => kept.push([step, [...new Set(human.lod.flat())].flatMap(({ name, geometry: { attributes: { position, normal } } }) => [position, normal].filter(Boolean).map(({ array }) => [name, array.slice()]))]));
  human.dispose();
  return kept;
};
// Nothing that is loaded comes in before the first pause, so these are all in JavaScript.
const plain = cases.map((one, n) => shapesOf(one, models[n])), strict = clothDigest(), early = faster();
// The loops arrive while these are under way: one in steps on the page, one with its cloth in workers.
const rider = () => {
  const human = assembleHuman(syntheticHuman(), { wardrobe: ['pleated_skirt', 'oxford_shirt'], hair: null }), ride = planBikeRide({ skeleton: human.skeleton, duration: 3, stops: [{ time: 0, seconds: 1.8 }] });
  return { human, motion: bikeMotion(human, [planBikeMount({ ride }), ride]) };
};
const seen = ({ human }, cloth) => [.3, .6, 1].map(share => { cloth.sample(share * cloth.duration); return digest(human); });
const own = rider(), whole = seen(own, createClothOver(own.human, own.motion));
const halfway = rider(), cloth = createClothOver(halfway.human, halfway.motion);
cloth.sample(.3 * cloth.duration);
const first = digest(halfway.human), away = rider(), coming = prepareClothOver(away.human, away.motion), before = faster();

test('a plan that is under way when the compiled loops arrive comes out the same', async () => {
  assert.equal(before, undefined);
  const laid = await coming;
  for (let n = 0; !faster() && n < 500; n++) await wait(20);
  assert.ok(faster(), 'the compiled loops did not load');
  assert.deepEqual(seen(away, laid), whole, 'with workers');
  assert.equal(first, whole[0]);
  assert.deepEqual([.6, 1].map(share => { cloth.sample(share * cloth.duration); return digest(halfway.human); }), whole.slice(1), 'on the page');
});

test('compiled loops give every garment the same shape as JavaScript, to the last bit', async t => {
  assert.equal(early, undefined);
  for (let n = 0; !faster() && n < 500; n++) await wait(20);
  assert.ok(faster(), 'the compiled loops did not load');
  for (const [n, one] of cases.entries()) await t.test(one[0], () => shapesOf(one, models[n]).forEach(([step, meshes], i) => meshes.forEach(([name, array], k) => {
    const other = plain[n][i][1][k][1], at = array.findIndex((v, j) => !Object.is(v, other[j]));
    assert.equal(at, -1, `${one[0]} ${step}: ${name} differs at ${at}`);
  })));
});

test('the compiled loops belong to their sources', () => {
  execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/kernels.mjs', import.meta.url))], { stdio: 'pipe' });
});

// Each in its own process, as a page asks only once.
for (const [what, spoil] of [
  ['a page whose policy refuses it', "WebAssembly.compile = async () => { throw new WebAssembly.CompileError('refused by policy'); };"],
  ['a browser without WebAssembly', 'delete globalThis.WebAssembly;'],
  ['a module that does not arrive', "process.getBuiltinModule('node:fs/promises').readFile = async () => { throw new Error('404'); };"],
  ['a file of solvers that does not arrive', "process.getBuiltinModule('node:module').registerHooks({ resolve(id, from, next) { if (id === './kernels.mjs') throw new Error('404'); return next(id, from); } });"],
  ['a memory that is full', "WebAssembly.Instance = class { constructor() { throw new RangeError('out of memory'); } };"],
]) test(`${what} goes on in JavaScript, without a word and with the same shapes`, () => {
  const { stdout, stderr, status } = spawnSync(process.execPath, ['--input-type=module', '-e', `${spoil}
    const at = path => import(new URL(path, ${JSON.stringify(import.meta.url)})), { faster } = await at('../src/shared/crew.mjs'), { clothDigest } = await at('./support/cloth-digest.mjs');
    faster();
    await new Promise(done => setTimeout(done, 300));
    console.log(clothDigest(), !!faster());`], { encoding: 'utf8' });
  assert.equal(stderr, '');
  assert.equal(stdout.trim(), `${strict} ${what.includes('memory')}`);
  assert.equal(status, 0);
});
