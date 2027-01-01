// Bags that are fitted to the posed clothes again after every pose.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createChannelMixer, createIdleLife, evaluateLocomotionPose, groundStairs, measureLegs, planFootsteps, planStanding } from 'parametric-human/solvers';
import { createMotionComposer } from 'parametric-human/solvers/composer';
import { createFloorPosture } from 'parametric-human/solvers/floor-postures';
import { evaluateGetUp, planGetUp } from 'parametric-human/solvers/get-up';
import { planLying } from 'parametric-human/solvers/lying';
import { bags as worn } from '../src/shared/worn-handles.mjs';
import { accessorySuite, poses, tried } from './support/catalog.mjs';
import { crossingTest, firstCrossing } from './support/clearance.mjs';
import { check } from './support/known.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

// The sleeves of a wide jacket or a soft build already rest on the trunk, so
// the straps that pass under an arm may touch them. The test below holds the
// straps to the trunk instead. The padded straps of the pack also meet the
// deltoid of an arm that is raised overhead.
const still = ['neutral', 'turn', 'seated'];
accessorySuite([
  { id: 'crossbody_bag', touch: /_strap$/ },
  { id: 'messenger_bag', touch: /_strap$/ },
  { id: 'document_bag', touch: /_strap$/ },
  { id: 'backpack', touch: /_strap$/, inPoses: still },
]);

const bags = ['crossbody_bag', 'messenger_bag', 'document_bag', 'backpack'];
const bagMeshes = human => human.lod[0].filter(m => m.material.name.startsWith('Accessory_'));
const positions = human => bagMeshes(human).map(m => m.geometry.attributes.position.array.slice());

test('bags follow the side option and refuse an unknown side', () => {
  const base = syntheticHuman(), centre = side => {
    const human = assembleHuman(base, { accessories: [{ id: 'crossbody_bag', side }] });
    const mesh = bagMeshes(human).find(m => m.material.name.endsWith('_metal'));
    mesh.geometry.computeBoundingBox();
    const { x } = mesh.geometry.boundingBox.getCenter(new Vector3());
    human.dispose();
    return x;
  };
  assert.ok(centre('l') > .01 && centre('r') < -.01);
  assert.throws(() => assembleHuman(base, { accessories: [{ id: 'crossbody_bag', side: 'front' }] }), /side/);
});

test('switching the hip takes the strap over the opposite shoulder on both bags', () => {
  const base = syntheticHuman();
  for (const id of ['crossbody_bag', 'messenger_bag']) for (const side of [undefined, 'l', 'r', 'left', 'right']) {
    const human = assembleHuman(base, { accessories: [side ? { id, side } : id] });
    const sign = side?.startsWith('r') ? -1 : 1, p = new Vector3(), crest = new Vector3(0, -Infinity, 0);
    const strap = bagMeshes(human).find(m => m.material.name === 'Accessory_' + id + '_strap');
    for (let i = 0; i < strap.geometry.attributes.position.count; i++) {
      strap.getVertexPosition(i, p);
      if (p.y > crest.y) crest.copy(p);
    }
    const bag = bagMeshes(human).find(m => m.material.name.endsWith('_metal'));
    bag.geometry.computeBoundingBox();
    assert.ok(sign * bag.geometry.boundingBox.getCenter(p).x > 0 && sign * crest.x < 0, id + ' ' + side);
    human.dispose();
  }
});

test('a bag depends on the pose alone, not on the poses before it', () => {
  for (const id of bags) {
    const human = assembleHuman(syntheticHuman(), { wardrobe: ['basic_top', 'trousers'], accessories: [id], pose: poses.seated });
    const first = positions(human);
    human.setPose(poses.turn);
    assert.ok(positions(human).some((array, i) => array.some((v, k) => Math.abs(v - first[i][k]) > .002)), id + ' is fitted again');
    human.setPose(poses.seated);
    positions(human).forEach((array, i) => assert.deepEqual(array, first[i], id));
    human.dispose();
  }
});

// Largest step of the bag from one pose to the next, as a mean over all of its
// points in the world, in metres.
function largestStep(human, frames) {
  const v = new Vector3();
  let before, most = 0;
  for (const pose of frames) {
    human.setPose(pose);
    human.root.updateMatrixWorld(true);
    const now = bagMeshes(human).flatMap(mesh => Array.from({ length: mesh.geometry.attributes.position.count },
      (_, i) => mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld).toArray()));
    if (before) most = Math.max(most, now.reduce((sum, p, i) => sum + Math.hypot(...p.map((x, k) => x - before[i][k])), 0) / now.length);
    before = now;
  }
  return most;
}

test('a bag stays where it is when the level changes', () => {
  for (const id of ['crossbody_bag', 'messenger_bag']) {
    const human = assembleHuman(syntheticHuman(), { wardrobe: ['breton', 'maxi_skirt'], accessories: [id], pose: poses.seated });
    const near = positions(human);
    human.setLOD(1);
    human.setPose(poses.seated);
    const most = Math.max(...positions(human).map((array, i) => array.reduce((far, v, k) => Math.max(far, Math.abs(v - near[i][k])), 0)));
    assert.ok(most < .005, id + ' moves ' + most);
    human.dispose();
  }
});

test('a bag makes room for an arm little by little', () => {
  for (const id of ['crossbody_bag', 'messenger_bag', 'document_bag']) {
    const human = assembleHuman(syntheticHuman(), { wardrobe: ['basic_top', 'trousers'], accessories: [id] });
    // The hand moves by about 1 mm from pose to pose.
    const swing = Array.from({ length: 360 }, (_, i) => ({ joints: { shoulder_l: { raise: -15 + .1 * i, abduct: 8 }, elbow_l: { flex: 12 } } }));
    const most = largestStep(human, swing);
    assert.ok(most < .008, id + ' jumps ' + most);
    human.dispose();
  }
});

const folder = process.env.HUMAN_BASES;
const files = folder ? (await readdir(folder)).filter(file => file.endsWith('_base.glb')) : [];

// Catches the cuff of the hand on a strap that is taken for the chest: the loose end of
// the strap then climbs over it in a zigzag.
for (const file of files.filter(file => /^(fe)?male_/.test(file))) test(file + ' the strap of a backpack hangs straight at the hand that holds it', async t => {
  const human = assembleHuman(await loadHuman(join(folder, file)), { level: 'live', wardrobe: ['oxford_shirt', 'peacoat', 'jeans'], accessories: ['backpack'] });
  t.after(() => human.dispose());
  const standing = planStanding(human, { seed: 5, uses: ['strap'] }), idle = createIdleLife({ seed: 5, standing, way: 1 }), [bag] = worn.get(human.skeleton).values();
  for (const seconds of [2, 5, 8]) {
    human.setPose(idle.sample(seconds, { pose: { surfaceY: 0 } }).pose);
    const turns = bag.straps.map(({ frames }) => Math.max(...frames.slice(1).map(({ along }, i) => along.angleTo(frames[i].along) * 180 / Math.PI)));
    t.diagnostic(`${seconds} s: ${turns.map(turn => turn.toFixed(0)).join(' ')} degrees`);
    assert.ok(Math.max(...turns) < 32, `a strap turns by ${Math.max(...turns).toFixed(0)} degrees from one place to the next after ${seconds} s`);
  }
});

// Catches a pack that stays stiff when the trunk leans under it. It stands off the
// small of the back like a wedge, and the ends of its straps come loose.
for (const file of ['synthetic', ...files]) test(file + ' a backpack stays on the back of somebody who leans under a load', async t => {
  const base = file === 'synthetic' ? syntheticHuman() : await loadHuman(join(folder, file));
  for (const tops of [['basic_top'], ['hoodie'], ['basic_top', 'jacket']]) {
    const human = assembleHuman(base, { level: 'live', wardrobe: [...tops, 'trousers'], accessories: ['backpack'] }), top = tops.at(-1);
    const world = mesh => Array.from({ length: mesh.geometry.attributes.position.count }, (_, i) => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld));
    const part = name => human.lod[0].find(m => m.material.name === 'Accessory_backpack_' + name), clothes = human.lod[0].filter(m => m.material.name.startsWith('Garment_'));
    const pose = share => {
      human.setPose({});
      if (share) {
        const route = planFootsteps({ skeleton: human.skeleton, targetPos: { x: 0, z: 4 }, seed: 1, carrying: { share } });
        evaluateLocomotionPose(human.skeleton, route, route.duration / 2);
      }
      human.root.updateMatrixWorld(true);
      return { pads: world(part('trim')), strap: world(part('pad_strap')), back: clothes.flatMap(world) };
    };
    const still = pose(0), high = Math.max(...still.pads.map(p => p.y)), low = Math.min(...still.pads.map(p => p.y));
    // Points of the padded panel from its top to its end, on both sides of the spine.
    const spots = [.12, .5, .9].flatMap(share => [-1, 1].map(side => still.pads.reduce((best, p, i) => {
      const off = Math.hypot(p.y - high + share * (high - low), p.x - side * .06, .5 * (p.z - 1));
      return off < best.off ? { i, off } : best;
    }, { off: Infinity }).i));
    const near = (points, p) => points.reduce((least, q) => Math.min(least, p.distanceTo(q)), Infinity);
    const gaps = ({ pads, back }) => spots.map(i => near(back, pads[i])), rest = gaps(still);
    // The ends of the padded straps are sewn to the pack.
    const seams = [0, still.strap.length / 2].map(i => ({ i, k: still.pads.reduce((best, p, k) => (p.distanceTo(still.strap[i]) < still.pads[best].distanceTo(still.strap[i]) ? k : best), 0) }));
    for (const share of [.15, .3]) {
      const now = pose(share), moved = gaps(now).map((gap, i) => gap - rest[i]), most = Math.max(...moved.map(Math.abs));
      t.diagnostic(`${top} ${share}: ${moved.map(v => (1000 * v).toFixed(0)).join(' ')} mm`);
      assert.ok(most < .01, `${top}: the pack moves on the back by ${most.toFixed(3)} m`);
      for (const { i, k } of seams) assert.ok(Math.abs(now.pads[k].distanceTo(now.strap[i]) - still.pads[k].distanceTo(still.strap[i])) < .004, top + ': a strap comes off the pack');
    }
    human.dispose();
  }
});

for (const file of files) test(file + ' the raised thigh clears the crossbody bag on the way up stairs', async () => {
  const base = await loadHuman(join(folder, file));
  for (const side of ['l', 'r']) {
    const human = assembleHuman(base, { level: 'live', wardrobe: ['long_sleeve', 'jeans', 'court_sneaker'], accessories: [{ id: 'crossbody_bag', side }] });
    const { skeleton } = human, ground = groundStairs({ rise: .16, run: .3, count: 6, start: 1.6 });
    const route = planFootsteps({ skeleton, targetPos: { x: 0, z: 4.5 }, ground, seed: 1 });
    const composer = createMotionComposer(human, { locomotion: route });
    const trousers = human.lod[0].filter(m => m.material.name === 'Garment_bottom');
    const bag = bagMeshes(human);
    assert.ok(trousers.length && bag.length);
    const step = route.steps.filter(s => s.rise > .1 && s.side[0] === side)[1];
    for (const share of [.55, .72, .9]) {
      const time = step.lift + share * (step.land - step.lift);
      if (share === .72) composer.pose(time);
      else evaluateLocomotionPose(skeleton, route, time);
      human.root.updateMatrixWorld(true);
      const hit = firstCrossing(trousers, bag);
      assert.ok(!hit, [side, time, hit?.meshB.material.name, hit?.point.toArray()].join(' '));
    }
    human.dispose();
  }
});

// A bag that keeps the place it had before the legs moved lets the hand that
// swings back pass through it. One that makes way for that hand alone jumps
// from the hip to the back within a step, and one that sets out too early
// slides away under somebody who still stands.
for (const file of files.filter(file => /^(fe)?male_/.test(file))) test(file + ' a bag at the hip stays clear of the hands of somebody who walks', async () => {
  const base = await loadHuman(join(folder, file));
  for (const id of bags.slice(0, 3)) {
    const human = assembleHuman(base, { level: 'live', wardrobe: ['blazer', 'trousers'], accessories: [id] });
    const { skeleton } = human, route = planFootsteps({ skeleton, targetPos: { x: 0, z: 2.4 }, seed: 1 });
    const pouch = bagMeshes(human).filter(m => !/strap/.test(m.material.name)), body = human.lod[0].filter(m => /^(Human_skin$|Garment_)/.test(m.material.name));
    const sleeve = skeleton.bones.map(bone => /^(upperarm|lowerarm)_/.test(bone.name));
    const bare = ({ material, geometry: { attributes: { skinIndex } } }, ids) => material.name === 'Human_skin' || !ids.some(i => sleeve[skinIndex.getX(i)]);
    let before, idle = 0;
    for (let k = 0; k < 30 * route.steps.at(-1).land; k++) {
      const time = k / 30;
      evaluateLocomotionPose(skeleton, route, time);
      human.root.updateMatrixWorld(true);
      const [mesh] = pouch, now = new Vector3(), p = new Vector3(), { count } = mesh.geometry.attributes.position;
      for (let i = 0; i < count; i++) now.add(mesh.getVertexPosition(i, p));
      human.bones.pelvis.worldToLocal(now.divideScalar(count).applyMatrix4(mesh.matrixWorld));
      const step = before?.distanceTo(now) ?? 0;
      assert.ok(step < .03, [id, 'jumps', step, 'at', time].join(' '));
      if (time < route.steps[0].lift) assert.ok((idle += step) < .06, id + ' slides away before the first step');
      before = now;
      if (k % 6) continue;
      const hit = crossingTest(body, bare)(pouch);
      assert.ok(!hit, [id, 'cuts', hit?.meshA.material.name, 'at', time, hit?.point.toArray()].join(' '));
    }
    human.dispose();
  }
});

// The strap came off the bag on somebody who knelt or squatted, and on all fours the bag stood up on the back.
// Fitted again, a bag behind the hip hung straight down there, and its strap slid off the shoulder and round the hip.
for (const file of files.filter(file => /^(fe)?male_/.test(file))) test(file + ' a bag keeps to its strap and the strap to the shoulder on the floor', async () => {
  const base = await loadHuman(join(folder, file)), p = new Vector3(), up = new Vector3(), front = new Vector3();
  for (const id of ['messenger_bag', 'crossbody_bag']) {
    const human = assembleHuman(base, { level: 'live', wardrobe: ['oxford_shirt', 'jeans', 'peacoat'], accessories: [id] }), { skeleton, bones } = human, at = name => bones[name].getWorldPosition(new Vector3());
    const drawn = pattern => human.lod[0].filter(m => m.material.name.startsWith('Accessory_') && pattern.test(m.material.name)).flatMap(m => Array.from({ length: m.geometry.attributes.position.count }, (_, i) => m.getVertexPosition(i, new Vector3()).applyMatrix4(m.matrixWorld)));
    let whole;
    const holds = pose => {
      human.root.updateMatrixWorld(true);
      const strap = drawn(/_strap$/), corner = [...drawn(/_canvas$/), ...drawn(/_leather$/)][0], shoulder = at('upperarm_r');
      up.subVectors(at('neck_01'), at('pelvis')).normalize();
      front.crossVectors(at('upperarm_l').sub(shoulder), up).normalize();
      // The long strap comes first and the other pieces after it, somewhere else. Its end behind keeps its place on the bag.
      const next = strap.findIndex((q, i) => i && q.distanceTo(strap[i - 1]) > .1), far = strap.at(next < 0 ? -1 : next - 1).distanceTo(corner), torn = Math.abs(far - (whole ??= far));
      assert.ok(torn < .02, `${id}, ${pose}: the end of the strap is ${Math.round(1000 * torn)} mm from its place on the bag`);
      // At the height of the shoulder one strand goes down behind and one before it.
      const across = strap.filter(q => Math.abs(p.subVectors(q, shoulder).dot(up)) < .03).map(q => p.subVectors(q, shoulder).dot(front));
      assert.ok(Math.min(...across) < -.05 && Math.max(...across) > .05, `${id}, ${pose}: the strap is off the shoulder, ${across.length ? Math.round(1000 * Math.min(...across)) : '-'} mm behind it`);
    };
    human.setPose({});
    holds('standing');
    for (const options of [{ posture: 'one_knee', task: 'shoelace' }, { posture: 'deep_squat' }]) {
      human.setPose({});
      const posture = createFloorPosture(human, options);
      posture.pose();
      holds(options.posture);
      posture.dispose();
    }
    human.setPose({});
    planLying(human, { way: 'supine', surface: 0, softness: 0, pillow: false });
    const plan = planGetUp({ skeleton, way: 'knees' });
    human.setPose({});
    evaluateGetUp(skeleton, plan, plan.times.fours);
    holds('on all fours');
    human.dispose();
  }
});

for (const file of files) test(file + ' bag straps stay outside the trunk', async t => {
  const base = await loadHuman(join(folder, file));
  for (const identity of tried) for (const wardrobe of [[], ['long_sleeve', 'trousers'], ['jacket', 'trousers']]) {
    const human = assembleHuman(base, { wardrobe, accessories: bags, ...identity });
    const arms = human.skeleton.bones.map(bone => /^(upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_/.test(bone.name));
    const onTrunk = ({ geometry: { attributes: { skinIndex, skinWeight } } }, ids) => ids.every(i =>
      [0, 1, 2, 3].reduce((sum, j) => sum + (arms[skinIndex.getComponent(i, j)] ? skinWeight.getComponent(i, j) : 0), 0) < .5);
    for (const name of ['neutral', 'turn', 'raised', 'seated']) {
      human.setPose(poses[name]);
      human.root.updateMatrixWorld(true);
      for (const level of [0, 1]) {
        human.setLOD(level);
        const crosses = crossingTest(human.lod[level].filter(m => /^(Human_skin$|Garment_)/.test(m.material.name)), onTrunk);
        for (const mesh of bagMeshes(human).filter(m => m.material.name.endsWith('_strap'))) {
          if (name === 'raised' && mesh.material.name.includes('backpack')) continue;
          const hit = crosses([mesh]);
          await check(t, !hit, hit && [mesh.name, 'crosses', hit.meshA.material.name, 'at', hit.point.toArray().map(v => v.toFixed(3)), 'LOD' + level, name, wardrobe, JSON.stringify(identity)].join(' '));
        }
      }
    }
    human.dispose();
  }
});

for (const file of files) test(file + ' bags stay calm on an idle figure', async () => {
  const base = await loadHuman(join(folder, file)), sweep = process.env.HUMAN_SWEEP;
  for (const [top, bag] of [['basic_top', 'messenger_bag'], ['basic_top', 'crossbody_bag'], ['blazer', 'document_bag'], ['jacket', 'crossbody_bag']]) {
    const human = assembleHuman(base, { wardrobe: [top, 'trousers'], accessories: [bag] });
    for (const seed of sweep ? [3, 12] : [3]) {
      const idle = createIdleLife({ seed, legs: measureLegs(human.skeleton) });
      const most = largestStep(human, Array.from({ length: 30 * (sweep ? 30 : 5) }, (_, i) => idle.sample(20 + i / 30).pose));
      assert.ok(most < .005, [bag, 'over', top, 'jumps', most, 'seed', seed].join(' '));
    }
    human.dispose();
  }
});

for (const file of files) test(file + ' a side bag swings back smoothly when gesturing arms leave it', async () => {
  const human = assembleHuman(await loadHuman(join(folder, file)), { build: 'broad', wardrobe: ['blazer', 'trousers'], accessories: ['crossbody_bag'] });
  const idle = createIdleLife({ seed: 1 }), mixer = createChannelMixer({ layers: { gesture: { priority: 1 } } });
  mixer.claim('gesture', { channels: ['arms', 'head'], at: .3, until: 3 });
  const swing = t => Math.sin(1.6 * Math.PI * t);
  // Talking hands: the forearms lift off the bag.
  const gesture = t => ({ joints: {
    shoulder_r: { raise: 22 + 5 * swing(t - .2), abduct: 14, twist: -18 }, elbow_r: { flex: 84 + 9 * swing(t - .3) }, wrist_r: { twist: -46 },
    shoulder_l: { raise: 24 + 6 * swing(t - .3), abduct: 15, twist: -18 }, elbow_l: { flex: 88 + 11 * swing(t - .38) }, wrist_l: { twist: -46 },
  } });
  const most = largestStep(human, Array.from({ length: 36 }, (_, i) => idle.sample(.35 + i / 60, { pose: { surfaceY: 0 }, mixer, layers: { gesture } }).pose));
  // The hands move by up to 3 cm from pose to pose.
  assert.ok(most < .045, 'the bag jumps ' + most);
  human.dispose();
});
