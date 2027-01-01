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
import { createClothOver, prepareClothOver } from 'parametric-human/solvers/cloth-over';
import { bodyOf, fall, netCrew, netOf, seatBox, solidsOf } from '../src/shared/cloth-net.mjs';
import { crewOf } from '../src/shared/crew.mjs';
import { chairSolids, solidsIn } from '../src/shared/solids.mjs';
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

// Wrong axes, a turn the other way or a part in another place than its object put cloth into
// a chair that is turned, or into one that moves.
test('a chair as solids, still or as a part that moves, holds cloth up like the seat box', () => {
  const spot = { height: .45, wide: .46, deep: .44, thick: .06 }, yaw = 35 * Math.PI / 180, box = seatBox({ x: .3, z: -.2, wide: .46, deep: .44, top: .45, thick: .06, yaw });
  const still = solidsOf(solidsIn(chairSolids({ ...spot, x: .3, z: -.2, yaw: 35 }))), part = solidsIn(chairSolids(spot).map(solid => ({ ...solid, part: 'chair' })), t => ({ chair: { position: [.3 * t, 0, -.2 * t], quaternion: [0, Math.sin(yaw * t / 2), 0, Math.cos(yaw * t / 2)] } })), moving = solidsOf(part);
  moving.write(part.at(0)); moving.write(part.at(1)); moving.move(.5); moving.move(1);
  let met = 0;
  for (let x = -.04; x < .64; x += .031) for (let z = -.54; z < .14; z += .029) for (let y = .37; y < .48; y += .0073) {
    const on = box.against(x, y, z, .004), way = on && [on.x, on.y, on.z].map(v => v * on.depth);
    if (on) met++;
    for (const chair of [still, moving]) {
      const own = chair.against(x, y, z, .004);
      assert.ok(way ? own && [own.x, own.y, own.z].every((v, e) => Math.abs(v * own.depth - way[e]) < 1e-9) : !own, `at ${x}, ${y}, ${z}`);
      assert.ok(Math.abs(chair.ground(x, z, 0, y) - box.ground(x, z, 0, y)) < 1e-9 && Math.abs(chair.under(x, y, z) - box.under(x, y, z)) < 1e-9);
    }
  }
  assert.ok(met > 1000);
  // A chair drawn with sharp edges showed through the coat along them.
  const square = { x: 0, z: 0, wide: .46, deep: .44, top: .45, thick: .05 };
  for (const chair of [seatBox(square), solidsOf(solidsIn(chairSolids()))]) for (let x = 0; x < .26; x += .0043) for (let z = 0; z < .25; z += .0047) for (let y = .39; y < .46; y += .0039) {
    const on = chair.against(x, y, z, .005, true), [a, b, c] = on ? [x + on.depth * on.x, y + on.depth * on.y, z + on.depth * on.z] : [x, y, z];
    assert.ok(a > .232 || b > .452 || b < .398 || c > .222, `still in it at ${a}, ${b}, ${c}`);
  }
  // What lies on it goes along.
  const { carry } = moving.against(.3, .449, -.2, .004), at = t => [.3 * t + .1 * Math.sin(yaw * t), .45, -.2 * t + .1 * Math.cos(yaw * t)], from = at(.5), to = at(1);
  for (let e = 0; e < 3; e++) assert.ok(Math.abs(carry[3 * e] * from[0] + carry[3 * e + 1] * from[1] + carry[3 * e + 2] * from[2] + carry[9 + e] - to[e]) < 1e-9);
});

test('solids that make no sense are refused', () => {
  for (const [solid, what] of [[{}, /a box, a rod or a disc/], [{ rod: { a: [0, 0, 0], b: [0, 0, 0], radius: .1 } }, /length/], [{ box: { at: [0, 0, 0], size: [1, 0, 1] } }, /size/], [{ box: { at: [0, 0, 0], size: [1, 1, 1] }, part: 'frame' }, /where/], [{ disc: { at: [0, 0, 0], radius: 1, thick: .1, wide: 2 } }, /wide/]]) assert.throws(() => solidsIn([solid]), what);
});

// The source of the solver, because the test runner puts marks into functions that a worker
// does not know. A name from outside the function, or another order of sums, shows here.
test('a worker lets a skirt fall to the last digit as the page does', async t => {
  const human = assembleHuman(syntheticHuman(), { wardrobe: ['pleated_skirt'] }), { ask } = netCrew;
  let sent;
  t.after(() => { netCrew.ask = ask; human.dispose(); });
  const pieces = [];
  netCrew.ask = function* (data, going, beside) {
    sent = structuredClone(data);
    yield* going(piece => pieces.push(structuredClone(piece)));
    yield* beside();
    return null;
  };
  createClothOver(human, { seat: { ...SEAT, back: true } }).dispose();
  const text = await readFile(new URL('../src/shared/cloth-net.mjs', import.meta.url), 'utf8'), from = text.indexOf('function netWork('), crew = crewOf(text.slice(from, text.indexOf('\n}\n', from) + 2)), job = crew.send(sent, true);
  for (const piece of pieces) job.post({ piece });
  job.post({ last: true });
  await job.settled;
  // In one go as well.
  for (const { poses, ways } of pieces) { sent.track.poses.push(...poses); sent.track.ways.push(...ways); }
  const once = crew.send(sent);
  await once.settled;
  assert.deepEqual(once.result, job.result, 'in pieces and in one go');
  const { body: { rods, skins, seat }, nets: list, track } = sent, body = bodyOf(rods, solidsOf(seat)), nets = [];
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
  assert.throws(() => createClothOver(human, { chair: {} }), /chair/);
  assert.throws(() => createClothOver(human, { seat: { wide: 0 } }), /seat\.wide/);
  assert.throws(() => createClothOver(human, { seat: SEAT, motion: { duration: 1 } }), /motion\.sample/);
  assert.throws(() => createClothOver(human, { pose: {}, motion: { duration: 1, sample() {} } }), /not both/);
  human.dispose();
});

// A skirt stayed in its cut for good, up to 30 cm off the legs, once a sample had laid no net.
test('a sample that lays no net leaves the next pose its folds', () => {
  const human = assembleHuman(syntheticHuman(), { wardrobe: ['a_line_skirt'] }), seated = { joints: { hip_l: { raise: 80 }, hip_r: { raise: 80 }, knee_l: { flex: 80 }, knee_r: { flex: 80 } } };
  const sit = () => { human.setPose(seated); human.root.updateMatrixWorld(true); return shape(human); }, own = sit();
  const same = why => sit().forEach((now, k) => assert.ok(now.every((v, i) => v === own[k][i]), why));
  let fail = false;
  const cloth = createClothOver(human, { seat: SEAT, motion: { duration: .2, sample() { if (fail) throw new Error('lost'); human.setPose(seated); } } });
  human.setLevel('crowd');
  cloth.pose();
  human.setLevel('live');
  same('after a level without nets');
  fail = true;
  assert.throws(() => cloth.pose(), /lost/);
  same('after a movement that failed');
  cloth.dispose();
  human.dispose();
});

// The first picture after another cloth had the skirt folded twice, up to 2 cm off, and then it jumped.
test('two cloths of one figure take turns, and one is made while the other is on', () => {
  const human = assembleHuman(syntheticHuman(), { wardrobe: ['basic_top', 'pleated_skirt', 'peacoat'] }), legs = raise => ({ joints: { hip_l: { raise }, hip_r: { raise }, knee_l: { flex: 80 }, knee_r: { flex: 80 } } });
  const made = raise => createClothOver(human, { seat: SEAT, motion: { duration: .2, sample: () => human.setPose(legs(raise)) } }), show = cloth => { cloth.pose(); human.root.updateMatrixWorld(true); return shape(human); };
  const one = made(80), own = show(one), same = (now, why) => now.forEach((at, k) => assert.ok(at.every((v, i) => v === own[k][i]), why));
  const other = made(65);
  show(other);
  same(show(one), 'after the other one');
  show(other);
  const again = made(80);
  same(show(again), 'made while the other one was on');
  for (const cloth of [one, other, again]) cloth.dispose();
  human.dispose();
});

test('a figure that is disposed, before or while its cloth is prepared, is refused', async () => {
  const human = assembleHuman(syntheticHuman(), { wardrobe: ['pleated_skirt'] });
  let turns = 0;
  await assert.rejects(prepareClothOver(human, { seat: SEAT, wait: async () => { if (++turns === 3) human.dispose(); } }), /This figure was disposed/);
  assert.throws(() => createClothOver(human, { seat: SEAT }), /This figure was disposed/);
});

test('a skirt under a coat lies on the seat, is the same in any order and hangs as before afterwards', { skip }, async () => {
  const human = assembleHuman(await loadHuman(join(bases, 'female_base.glb')), { wardrobe: ['basic_top', 'pleated_skirt', 'peacoat', 'chelsea_boot'] });
  human.setPose({ surfaceY: 0 });
  human.root.updateMatrixWorld(true);
  const stood = shape(human), { pose } = planSitting(human, { seat: SEAT.height, legs: 'knee_over_knee' });
  const cloth = createClothOver(human, { seat: SEAT, pose });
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
  // Hands that feel for a skirt as it is cut on their way to the lap throw the arms about by
  // up to 5 cm between two pictures.
  const track = Array.from({ length: 50 }, (_, i) => { cloth.sample(1.05 + i / 60); human.root.updateMatrixWorld(true); return ['lowerarm_l', 'lowerarm_r'].map(name => human.bones[name].getWorldPosition(new Vector3())); });
  const jump = Math.max(...track.slice(2).flatMap((now, i) => now.map((at, k) => at.clone().addScaledVector(track[i + 1][k], -2).add(track[i][k]).length())));
  assert.ok(jump < .01, `an elbow jumps by ${jump.toFixed(3)} m on the way to the lap`);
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
  const other = await prepareClothOver(human, { seat: SEAT, pose, wait: async () => {} });
  other.pose();
  assert.ok(shape(human).every((own, k) => own.every((v, i) => v === sat[k][i])), 'the same with a worker');
  other.dispose();
  human.dispose();
});

// Work that stops between two short steps left the clothes off the net, or the figure in a pose
// that the next one started from.
test('a figure whose cloth was given up on the way takes the next pose as ever', async () => {
  const dressed = () => assembleHuman(syntheticHuman(), { wardrobe: ['pleated_skirt'] }), pose = { joints: { hip_l: { raise: 80 }, hip_r: { raise: 80 }, knee_l: { flex: 80 }, knee_r: { flex: 80 } } };
  const show = human => { human.setPose({ ...pose, surfaceY: 0 }); human.root.updateMatrixWorld(true); return [...human.lod[0].filter(mesh => mesh.isSkinnedMesh).map(placed), ...human.skeleton.bones.map(bone => bone.matrixWorld.elements.slice())]; };
  const fresh = dressed(), own = show(fresh);
  let steps = 0;
  const whole = await prepareClothOver(fresh, { seat: SEAT, pose, budget: 1e-6, wait: async () => { steps++; } });
  whole.dispose();
  for (const share of [.01, .1, .3, .6, .95]) {
    const human = dressed(), stop = new AbortController();
    let turns = 0;
    await assert.rejects(prepareClothOver(human, { seat: SEAT, pose, budget: 1e-6, signal: stop.signal, wait: async () => { if (++turns >= share * steps) stop.abort(new Error('enough')); } }), /enough/);
    show(human).forEach((now, k) => assert.ok(now.every((v, i) => Math.abs(v - own[k][i]) < 1e-9), `part ${k} after ${turns} of ${steps} steps`));
    human.dispose();
  }
  fresh.dispose();
});

// The cloth of a mesh that is nearest to somebody who looks down on `middle` from a side, in a
// field of cells of 4 mm. Both angles in degrees.
function nearest(mesh, middle, side, down, size) {
  const [s, c, S, C] = [side, down].flatMap(a => [Math.sin(a * Math.PI / 180), Math.cos(a * Math.PI / 180)]), own = placed(mesh), { array } = mesh.geometry.index, near = new Float32Array(size * size).fill(-9);
  const along = (x, y, z) => i => x * (own[3 * i] - middle.x) + y * (own[3 * i + 1] - middle.y) + z * (own[3 * i + 2] - middle.z), right = along(c, 0, -s), up = along(-s * S, C, -c * S), to = along(s * C, S, c * C), col = i => right(i) / .004 + size / 2, row = i => up(i) / .004 + size / 2;
  for (let k = 0; k < array.length; k += 3) {
    const ids = array.slice(k, k + 3), [ax, bx, cx] = Array.from(ids, col), [ay, by, cy] = Array.from(ids, row), [az, bz, cz] = Array.from(ids, to), area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (Math.abs(area) < 1e-9) continue;
    for (let j = Math.max(0, Math.ceil(Math.min(ay, by, cy))); j <= Math.min(size - 1, Math.max(ay, by, cy)); j++) for (let i = Math.max(0, Math.ceil(Math.min(ax, bx, cx))); i <= Math.min(size - 1, Math.max(ax, bx, cx)); i++) {
      const u = ((bx - i) * (cy - j) - (cx - i) * (by - j)) / area, v = ((cx - i) * (ay - j) - (ax - i) * (cy - j)) / area, w = 1 - u - v;
      if (u >= 0 && v >= 0 && w >= 0) near[j * size + i] = Math.max(near[j * size + i], u * az + v * bz + w * cz);
    }
  }
  return near;
}

// The front of a short jacket on somebody who leans forward faces the lap. Taken for the
// inside of the skirt, that came through it in patches as large as a coin.
test('a short jacket stays on the skirt of somebody who leans with the hands between the knees', { skip }, async () => {
  const human = assembleHuman(await loadHuman(join(bases, 'female_base.glb')), { wardrobe: ['blazer', 'oxford_shirt', 'pleated_skirt', 'derby'] }), { pose } = planSitting(human, { seat: SEAT.height, seed: 5, legs: 'even', hands: 'between' });
  const cloth = createClothOver(human, { seat: SEAT, pose });
  cloth.pose();
  human.root.updateMatrixWorld(true);
  const middle = human.bones.pelvis.getWorldPosition(new Vector3()).add(new Vector3(0, .05, .1)), size = 150;
  for (const side of [-30, 30]) {
    const [jacket, skirt] = ['Garment_outerwear', 'Garment_bottom'].map(name => human.lod[0].filter(mesh => mesh.material.name === name).map(mesh => nearest(mesh, middle, side, 35, size)).reduce((all, own) => all.map((v, i) => Math.max(v, own[i]))));
    let covered = 0, through = 0;
    for (let j = 3; j < size - 3; j++) for (let i = 3; i < size - 3; i++) {
      const n = j * size + i, off = skirt[n] - jacket[n];
      // Not at the edge of the jacket.
      if (skirt[n] < -8 || [-3, 0, 3].some(b => [-3, 0, 3].some(a => jacket[n + b * size + a] < -8))) continue;
      covered++;
      if (off > .001 && off < .06) through++;
    }
    assert.ok(covered > 3000 && through < 20, `${through} cells of ${covered} show the skirt, seen from ${side}`);
  }
  cloth.dispose();
  human.dispose();
});

// With the layers switched off for nets that are not there, trousers would come through the jacket.
test('without a skirt or long tails the clothes are those of the pose', { skip }, async () => {
  const human = assembleHuman(await loadHuman(join(bases, 'female_base.glb')), { wardrobe: ['basic_top', 'trousers', 'blazer', 'chelsea_boot'] }), { pose } = planSitting(human, { seat: SEAT.height });
  const drawn = () => { human.root.updateMatrixWorld(true); return clothesOf(human).map(placed); };
  human.setPose({ surfaceY: 0 });
  human.setPose(pose);
  const own = drawn(), cloth = createClothOver(human, { seat: SEAT, pose });
  cloth.pose();
  const most = drawn().reduce((most, at, k) => at.reduce((far, v, i) => Math.max(far, Math.abs(v - own[k][i])), most), 0);
  assert.ok(own.length > 1 && most < 1e-3, `${(1000 * most).toFixed(1)} mm`);
  cloth.dispose();
  human.dispose();
});
