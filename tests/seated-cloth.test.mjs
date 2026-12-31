// Skirts and the tails of coats as nets on a chair: they lie on the seat and on the legs,
// the same wherever they are worked out, and leave nothing behind.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { planSitting, prepareClothes } from 'parametric-human/solvers';
import { createSeatedCloth, prepareSeatedCloth } from 'parametric-human/solvers/seated-cloth';
import { bodyOf, fall, netCrew, netOf, seatBox } from '../src/shared/cloth-net.mjs';
import { crewOf } from '../src/shared/crew.mjs';
import { placed } from './support/showing.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const bases = process.env.HUMAN_BASES, skip = !bases && 'set HUMAN_BASES to a folder of generated bases';
const SEAT = { height: .45, wide: .46, deep: .44 };
const clothesOf = human => human.lod[0].filter(mesh => mesh.isMesh && /^Garment_(bottom|outerwear)$/.test(mesh.material.name));
const shape = human => clothesOf(human).map(mesh => mesh.geometry.attributes.position.array.slice());

test('a box says how to get out of it, round at its edges, and holds up what lies on it', () => {
  const box = seatBox({ x: 1, z: 2, wide: .4, deep: .6, top: .5, yaw: Math.PI / 2 }), out = (...at) => { const { x, y, z, depth } = box.against(...at, .01) ?? { depth: 0 }; return depth ? [x, y, z, depth].map(v => Math.round(v * 1e6) / 1e6 + 0) : null; };
  assert.deepEqual(out(1, .49, 2), [0, 1, 0, .02], 'up from the middle');
  // Turned to its left, it is as wide along z.
  assert.deepEqual(out(1, .2, 2.19), [0, 0, 1, .02], 'out of its side');
  assert.equal(out(1, .2, 2.22), null, 'beside it');
  assert.equal(out(1, .52, 2), null, 'above it');
  const [x, y, z] = out(1, .497, 2.197);
  assert.ok(!x && y > .6 && z > .6, 'aslant at an edge');
  assert.ok(box.ground(1, 2, 0) === .5 && box.ground(1, 3, 0) === 0);
  assert.ok(box.under(1, .5, 2) === 1 && box.under(1, .7, 2) === 0 && box.under(1, .5, 2.3) === 0);
  // Feet and cloth go in under a chair.
  const chair = seatBox({ x: 1, z: 2, wide: .4, deep: .6, top: .5, thick: .06 });
  assert.equal(chair.against(1, .4, 2, .01), null, 'below it');
  assert.ok(chair.against(1, .445, 2, .01).y === -1 && chair.against(1, .49, 2, .01).y === 1);
  assert.ok(chair.ground(1, 2, 0, .3) === 0 && box.ground(1, 2, 0, .3) === .5);
});

// The source of the solver, because the test runner puts marks into functions that a worker
// does not know. A name from outside the function, or another order of sums, shows here.
test('a worker lets a skirt fall to the last digit as the page does', async t => {
  const human = assembleHuman(syntheticHuman(), { wardrobe: ['pleated_skirt'] }), { ask } = netCrew;
  let sent;
  t.after(() => { netCrew.ask = ask; human.dispose(); });
  netCrew.ask = function* (data) { sent = structuredClone(data); return null; };
  createSeatedCloth(human, { seat: SEAT }).dispose();
  const text = await readFile(new URL('../src/shared/cloth-net.mjs', import.meta.url), 'utf8'), from = text.indexOf('function netWork('), job = crewOf(text.slice(from, text.indexOf('\n}\n', from) + 2)).send(sent);
  await job.settled;
  const { body: { rods, skins, seat }, nets: list, track } = sent, body = bodyOf(rods, seatBox(seat)), nets = [];
  for (const { rod, count } of skins) body.skins.push({ rod: body.rods[rod], count, spots: new Float32Array(2 * count) });
  for (const { data, below } of list) nets.push(netOf(data, body, below.map(k => nets[k])));
  const run = fall(body, nets, track);
  let step;
  do step = run.next(); while (!step.done);
  assert.equal(job.result?.length, step.value.length);
  assert.ok(step.value.every((shot, i) => shot.every((net, k) => net.every((v, n) => v === job.result[i][k][n]))));
});

test('a seat, a pose or a movement that makes no sense is refused', () => {
  const human = assembleHuman(syntheticHuman(), { wardrobe: ['pleated_skirt'] });
  assert.throws(() => createSeatedCloth(human, { chair: {} }), /chair/);
  assert.throws(() => createSeatedCloth(human, { seat: { wide: 0 } }), /seat\.wide/);
  assert.throws(() => createSeatedCloth(human, { seat: SEAT, motion: { duration: 1 } }), /motion\.sample/);
  assert.throws(() => createSeatedCloth(human, { pose: {}, motion: { duration: 1, sample() {} } }), /not both/);
  human.dispose();
});

test('a skirt under a coat lies on the seat, is the same in any order and hangs as before afterwards', { skip }, async () => {
  const human = assembleHuman(await loadHuman(join(bases, 'female_base.glb')), { wardrobe: ['basic_top', 'pleated_skirt', 'peacoat', 'chelsea_boot'] });
  human.setPose({ surfaceY: 0 });
  human.root.updateMatrixWorld(true);
  const stood = shape(human), { pose } = planSitting(human, { seat: SEAT.height, legs: 'knee_over_knee' });
  const cloth = createSeatedCloth(human, { seat: SEAT, pose });
  cloth.pose();
  human.root.updateMatrixWorld(true);
  const sat = shape(human), { x, z, wide, deep } = cloth.seat, p = new Vector3();
  let sunk = 0, on = 0;
  for (const mesh of clothesOf(human)) { const at = placed(mesh); for (const i of new Set(mesh.geometry.index.array)) {
    p.fromArray(at, 3 * i);
    if (Math.abs(p.x - x) > wide / 2 - .02 || Math.abs(p.z - z) > deep / 2 - .02) continue;
    if (p.y < SEAT.height - .004) sunk++;
    if (Math.abs(p.y - SEAT.height) < .01) on++;
  } }
  assert.ok(!sunk && on > 100, `${sunk} stitches are in the seat and ${on} on it`);
  cloth.sample(.4 * cloth.duration);
  cloth.pose();
  assert.ok(shape(human).every((own, k) => own.every((v, i) => v === sat[k][i])), 'another way to the same moment');
  await prepareClothes(human, { poses: [() => cloth.sample(.3 * cloth.duration)], wait: async () => {} });
  cloth.pose();
  // The skin of a hand rounds out along with what it goes through, by less than anybody can see.
  const off = shape(human).reduce((most, own, k) => own.reduce((far, v, i) => Math.max(far, Math.abs(v - sat[k][i])), most), 0);
  assert.ok(off < 1e-5, `${off} m off once the folds of the way are ready`);
  human.setPose({ surfaceY: 0 });
  human.root.updateMatrixWorld(true);
  assert.ok(shape(human).every((own, k) => own.every((v, i) => Math.abs(v - stood[k][i]) < 1e-6)), 'the cut comes back');
  cloth.dispose();
  // Worked out by a worker, between frames.
  const other = await prepareSeatedCloth(human, { seat: SEAT, pose, wait: async () => {} });
  other.pose();
  assert.ok(shape(human).every((own, k) => own.every((v, i) => v === sat[k][i])), 'the same with a worker');
  other.dispose();
  human.dispose();
});

// With the layers switched off for nets that are not there, trousers would come through the jacket.
test('without a skirt or long tails the clothes are those of the pose', { skip }, async () => {
  const human = assembleHuman(await loadHuman(join(bases, 'female_base.glb')), { wardrobe: ['basic_top', 'trousers', 'blazer', 'chelsea_boot'] }), { pose } = planSitting(human, { seat: SEAT.height });
  const drawn = () => { human.root.updateMatrixWorld(true); return clothesOf(human).map(placed); };
  human.setPose({ surfaceY: 0 });
  human.setPose(pose);
  const own = drawn(), cloth = createSeatedCloth(human, { seat: SEAT, pose });
  cloth.pose();
  const most = drawn().reduce((most, at, k) => at.reduce((far, v, i) => Math.max(far, Math.abs(v - own[k][i])), most), 0);
  assert.ok(own.length > 1 && most < 1e-3, `${(1000 * most).toFixed(1)} mm`);
  cloth.dispose();
  human.dispose();
});
