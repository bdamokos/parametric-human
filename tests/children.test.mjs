// Dressed child figures. The data part runs anywhere. The figures need
// HUMAN_BASES, a folder with child_07.glb and the others beside the adult bases.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import test from 'node:test';
import { Quaternion, Raycaster, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { assembleChild, childAges, childGait, childOutfits, childRecipe, childStature, drawChild, measureChild, prepareChild, pressButton } from 'parametric-human/children';
import { loadChild, loadHuman } from 'parametric-human/node';
import { samplePeople } from 'parametric-human/population';
import { fitPerson } from 'parametric-human/population/bodies';
import { createAid, moveAid, strapIn } from 'parametric-human/props/aids';
import { createGarmentMotion, evaluateLocomotionPose, evaluateRide, fitRider, planFootsteps, planPush, rideAlong, samplePushedThing } from 'parametric-human/solvers';
import { evaluateHandInHand, planHandInHand } from 'parametric-human/solvers/hand-holding';
import { clipperLine } from '../src/hair/short.mjs';
import { chartAt } from '../src/mouth/lips.mjs';
import { seatShell } from '../src/props/aids-wheeled.mjs';
import { sleevesTurn } from './support/forearm.mjs';

const folder = process.env.HUMAN_BASES;
const file = age => join(folder, 'child_' + String(age).padStart(2, '0') + '.glb');
const without = age => !folder ? 'set HUMAN_BASES to the folder with the GLB files' : !existsSync(file(age)) && 'no ' + basename(file(age));
const at = bone => new Vector3().setFromMatrixPosition(bone.matrixWorld);
const close = (a, b, limit, what) => assert.ok(Math.abs(a - b) <= limit, what + ': ' + a + ' against ' + b);

function numbers(seed) {
  let s = seed;
  return () => (s = s * 16807 % 2147483647) / 2147483647;
}

test('a drawn child repeats, always wears an outfit and has the stature of its region', () => {
  assert.deepEqual(drawChild(numbers(5)), drawChild(numbers(5)));
  const random = numbers(9), people = Array.from({ length: 600 }, () => drawChild(random, { ages: 7, region: 'NLD' }));
  for (const { child } of people) {
    assert.equal(child.base, 7);
    assert.ok(Object.hasOwn(childOutfits, child.outfit));
    for (const slot in child.colors) assert.ok(slot in childOutfits[child.outfit].cloth, child.outfit + ' has no ' + slot);
  }
  close(people.reduce((sum, p) => sum + p.dimensions.stature / 600, 0), childStature(7), .008, 'mean stature');
  // A group has children only when asked, and the adults in it stay who they are.
  const adults = samplePeople({ count: 200, seed: 5 }), mixed = samplePeople({ count: 200, seed: 5, children: { share: .2, ages: [6, 12] } });
  assert.ok(adults.every(person => !person.child));
  mixed.forEach((person, i) => person.child ? assert.ok(person.age >= 6 && person.age <= 12) : assert.deepEqual(person, adults[i]));
  close(mixed.filter(person => person.child).length / 200, .2, .08, 'share of children');
  // A child does not become a small adult.
  assert.throws(() => fitPerson(null, mixed.find(person => person.child)), TypeError);
  for (const children of [2, { ages: [4, 9] }]) assert.throws(() => samplePeople({ children }), RangeError);
  for (const bad of [{ ages: [2, 9] }, { ages: [4, 18] }, { sex: 'boy' }]) assert.throws(() => drawChild(random, bad), RangeError);
});

for (const age of childAges) test('at ' + age + ' a child is dressed, true to the survey and reaches a button', { skip: without(age) }, async () => {
  const base = await loadChild(file(age));
  // Nothing exists beneath the clothes, and nobody can ask for it.
  for (const recipe of [{ outfit: 'none' }, { wardrobe: [] }, { morphs: {} }, { build: 1 }, { colors: { skin: '#ffffff' } }]) {
    assert.throws(() => assembleChild(base, recipe), Error, JSON.stringify(recipe));
  }
  assert.throws(() => assembleHuman(base, {}));
  await assert.rejects(prepareChild(base, { build: 1 }));
  // The tallest and the shortest that the sampler can draw still assemble.
  const random = numbers(3), drawn = Array.from({ length: 3000 }, () => drawChild(random, { ages: [2.5, 13.5] })).filter(p => p.child.base === age)
    .sort((a, b) => a.dimensions.stature - b.dimensions.stature);
  (await prepareChild(base, childRecipe(drawn[0]))).dispose();
  const figure = assembleChild(base, { ...childRecipe(drawn.at(-1)), stature: undefined });
  const clothes = figure.lod[0].filter(mesh => /^Garment_/.test(mesh.material.name));
  assert.ok(clothes.length);
  sleevesTurn(figure);
  // The skin that exists is a head with its neck, and two hands.
  const { bones: joints } = figure.skeleton, collar = at(figure.bones.neck_01).y - .06, p = new Vector3();
  for (const mesh of figure.lod.flat().filter(m => m.material.name === 'Human_skin')) {
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
    for (let i = 0; i < position.count; i++) {
      const main = [0, 1, 2, 3].reduce((best, j) => skinWeight.getComponent(i, j) > skinWeight.getComponent(i, best) ? j : best, 0);
      const { name } = joints[skinIndex.getComponent(i, main)];
      if (/^(hand|thumb|index|middle|ring|pinky)_/.test(name)) continue;
      mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
      // The wrist ends just inside the sleeve.
      const side = /^lowerarm.*_([lr])$/.exec(name)?.[1];
      assert.ok(p.y > collar || side && p.distanceTo(at(figure.bones['hand_' + side])) < .06, 'skin on ' + name + ' at ' + p.toArray().map(x => x.toFixed(3)));
    }
  }

  const { measured, residual } = measureChild(figure);
  close(measured.stature, childStature(Math.max(age, 2.5)), .004, 'stature');
  const limits = { eyeHeight: .012, verticalGripReach: .035, frontalGripReach: .02, lateralGripReach: .025, sittingHeight: .015, eyeHeightSitting: .02 };
  for (const [name, limit] of Object.entries(limits)) close(residual[name], 0, limit, name);

  // A button at the top of the usual range in lifts, and one out of reach.
  const wall = .3 * measured.stature, normal = new Vector3(0, 0, -1);
  const low = pressButton(figure, { target: new Vector3(-.12, .9 * measured.verticalGripReach, .6 * wall), normal });
  assert.ok(low.reached && low.side === 'right', 'missed by ' + low.gap);
  assert.equal(pressButton(figure, { target: new Vector3(-.12, 2.2, wall), normal }).reached, false);
  figure.setPose({ surfaceY: 0 });

  const plan = planFootsteps({ skeleton: figure.skeleton, targetPos: { x: 0, z: 7 }, ...childGait(age), seed: 2 });
  // Solvers for loose cloth take the figure and leave its outfit alone.
  createGarmentMotion(figure).dispose();
  const steps = plan.steps.filter(step => step.kind === 'walk').slice(2, -2), cadence = 60 * steps.length / steps.reduce((sum, s) => sum + s.duration, 0);
  // Voss et al. 2020 for 7 to 13. No source for the younger ones: faster still.
  close(cadence, { 2: 150, 4: 143, 7: 131, 10: 124, 13: 122 }[age], 8, 'steps a minute');
  evaluateLocomotionPose(figure.skeleton, plan, plan.duration / 2);
  figure.dispose();
});

// With the head of the brow above its arch every child looks worried.
test('the brows of a child at rest rise from the nose to the arch', { skip: without(2) }, async () => {
  const child = assembleChild(await loadChild(file(2)), { level: 'preview' }), brows = child.lod[0].find(mesh => mesh.name === 'LOD0_brows');
  const points = Array.from({ length: brows.geometry.attributes.position.count }, (_, i) => brows.getVertexPosition(i, new Vector3())), wide = points.map(p => Math.abs(p.x));
  const start = Math.min(...wide), size = Math.max(...wide) - start;
  const height = (from, to) => {
    const part = points.filter((p, i) => wide[i] >= start + from * size && wide[i] <= start + to * size);
    return part.reduce((sum, p) => sum + p.y, 0) / part.length;
  };
  assert.ok(height(.35, .65) > height(0, .25) + .0005, 'the arch lies ' + 1000 * (height(.35, .65) - height(0, .25)) + ' mm above the head of the brow');
  child.dispose();
});

// The lower lip comes forward to meet the upper one. A ridge beside the mouth looks like a scar.
test('the skin above the upper lip stays smooth where a child at rest closes the mouth', { skip: without(4) }, async () => {
  const child = assembleChild(await loadChild(file(4)), { level: 'preview' }), skin = child.lod[0].find(mesh => mesh.material.name === 'Human_skin');
  const { attributes: { normal, uv1 }, morphAttributes } = skin.geometry, turn = morphAttributes.normal[skin.morphTargetDictionary.calm], turns = [], n = new Vector3(), d = new Vector3();
  for (let i = 0; i < uv1.count; i++) {
    const [far, , up] = chartAt(uv1, i) ?? [];
    if (far > .5 && far < 14 && up > 0) turns.push(n.fromBufferAttribute(normal, i).angleTo(d.fromBufferAttribute(turn, i).add(n)) * 180 / Math.PI);
  }
  assert.ok(turns.length > 400, turns.length + ' points');
  assert.ok(Math.max(...turns) < 35, 'the skin turns by ' + Math.max(...turns) + ' degrees');
  child.dispose();
});

test('a lost tooth leaves one gap, on its own side of its own jaw', { skip: without(7) }, async () => {
  const base = await loadChild(file(7)), whole = assembleChild(base);
  for (const lostTooth of ['upper_left', 'lower_right']) {
    const child = assembleChild(base, { lostTooth });
    for (const [level, name] of [[0, 'Human_teeth'], [1, 'Human_mouth']]) {
      const [before, after] = [whole, child].map(figure => figure.lod[level].find(mesh => mesh.material.name === name));
      const { index: all, attributes: { position, skinIndex } } = before.geometry, { index: left } = after.geometry;
      const kept = new Set(left.array), gone = [...new Set(all.array)].filter(i => !kept.has(i));
      assert.ok(gone.length && gone.length < (level ? 30 : position.count / 20), name + ' loses ' + gone.length + ' points');
      const bones = before.skeleton.bones;
      assert.ok(gone.every(i => position.getX(i) > 0 === lostTooth.endsWith('left') && (bones[skinIndex.getX(i)].name === 'jaw') === lostTooth.startsWith('lower')), name + ' loses another tooth');
    }
    child.dispose();
  }
  whole.dispose();
  assert.throws(() => assembleChild(base, { lostTooth: 'left' }), /lostTooth/);
});

test('the hair of a child grows further down at the temples and leaves that of adults alone', { skip: without(7) }, async () => {
  const adult = await loadHuman(join(folder, 'female_base.glb')), recipe = { hair: 'bob', level: 'live' };
  // How much of the head the roots cover, all directions together.
  const covered = figure => {
    const { data } = figure.lod[0].find(mesh => mesh.material.userData.follicles).material.userData.follicles.cover.image;
    figure.dispose();
    return data.reduce((sum, value, i) => sum + (i % 4 === 3 && value > 60), 0);
  };
  const before = covered(assembleHuman(adult, recipe)), child = covered(assembleChild(await loadChild(file(7)), recipe));
  assert.equal(covered(assembleHuman(adult, recipe)), before);
  assert.ok(child > 1.01 * before, 'the roots cover ' + child / before + ' of what they cover on an adult');
});

test('a child and an adult walk hand in hand', { skip: without(7) || without(10) }, async () => {
  const left = assembleHuman(await loadHuman(join(folder, 'female_base.glb')), { pose: { surfaceY: 0 } });
  const right = assembleChild(await loadChild(file(7)), { pose: { surfaceY: 0 } });
  const plan = planHandInHand({ left, right, points: [{ x: 0, z: 0 }, { x: 0, z: 3 }, { x: 2, z: 5 }], variability: { left: 1, right: 2.5 } });
  // Hands stay together: wrists on the clasp, fingers closed, neither through the other.
  const [big, small] = plan.clasp.links();
  let nearest = Infinity;
  for (const a of big) for (const b of small) {
    const d = [];
    for (const [p, q] of [[a.a, a.b], [b.a, b.b]]) d.push([0, .25, .5, .75, 1].map(t => p.clone().lerp(q, t)));
    for (const p of d[0]) for (const q of d[1]) nearest = Math.min(nearest, p.distanceTo(q) - a.r - b.r);
  }
  close(nearest, 0, .006, 'depth of the grip');
  // The adult's thumb and fingers reach round to the back of the child's hand.
  const palm = links => links.filter(link => link.digit === 'palm'), bars = palm(small);
  const middle = links => links.reduce((sum, link) => sum.add(link.a).add(link.b), new Vector3()).divideScalar(2 * links.length);
  const back = bars[0].b.clone().sub(bars[0].a).cross(bars.at(-1).a.clone().sub(bars[0].a)).normalize();
  if (back.dot(middle(palm(big)).sub(middle(bars))) > 0) back.negate();
  for (const digit of ['thumb', 'index', 'middle', 'ring']) {
    assert.ok(big.findLast(link => link.digit === digit).b.clone().sub(middle(bars)).dot(back) > 0, digit + ' does not hold');
  }
  for (let i = 0; i <= 12; i++) {
    const { error, time } = evaluateHandInHand(plan, i / 12 * plan.duration);
    assert.ok(error.left.position < .008 && error.right.position < .008, 'hands apart at ' + i);
    assert.ok(Math.abs(time.left - time.right) < .8, 'out of pace at ' + i);
  }
  // The same moment gives the same pose, whatever came before.
  const hand = t => (evaluateHandInHand(plan, t), at(right.bones.hand_l));
  const first = hand(1.3);
  hand(3);
  close(hand(1.3).distanceTo(first), 0, 1e-6, 'seek');

  // The hold keeps its attitude through a stride, also where a wrist is near its limit.
  {
    const ten = assembleChild(await loadChild(file(10)), { pose: { surfaceY: 0 } });
    const walk = planHandInHand({ left, right: ten, points: [{ x: 0, z: 0 }, { x: 0, z: 3 }] });
    let before;
    for (let t = 1; t < 2.1; t += 1 / 30) {
      evaluateHandInHand(walk, t);
      const now = left.bones.hand_r.getWorldQuaternion(new Quaternion());
      if (before) assert.ok(now.angleTo(before) < .09, 'the hold turns over at ' + t);
      before = now;
    }
    ten.dispose();
  }
  left.dispose();
  right.dispose();
});

// Cards that start lower than the roots in the skin stand on the bare forehead as rows of dashes.
test('the curls of a child start on the line of their roots', { skip: without(2) }, async () => {
  const child = assembleChild(await loadChild(file(2)), { hair: 'short_curls', level: 'live' });
  const { centre, radii } = child.lod[0].find(mesh => mesh.userData.groom).userData.groom, p = new Vector3(), low = new Float32Array(15).fill(9);
  const bind = child.skeleton.boneInverses[child.skeleton.bones.indexOf(child.bones.head)].clone().invert(), origin = new Vector3().setFromMatrixPosition(bind);
  const still = bind.multiply(child.bones.head.matrixWorld.clone().invert()), line = clipperLine(child, { origin, centre: centre.clone().sub(origin).multiplyScalar(1000), radii: radii.clone().multiplyScalar(1000) });
  for (const mesh of child.lod[0].filter(mesh => /^Hair_/.test(mesh.material.name))) for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
    mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).applyMatrix4(still).sub(centre).divide(radii).normalize();
    const at = Math.round(10 * Math.atan2(p.x, p.z)) + 7;
    if (at >= 0 && at < 15) low[at] = Math.min(low[at], p.y);
  }
  low.forEach((y, at) => close(y, line((at - 7) / 10), .09, 'the lowest hair ' + (at - 7) / 10 + ' from the middle'));
  child.dispose();
});

// The hem of a long top hangs behind the hips, where the backrest is.
test('nothing that a child in a pushchair wears comes out behind the seat', { skip: without(2) || without(13) }, async () => {
  const base = await loadChild(file(2)), pusher = assembleChild(await loadChild(file(13)), { level: 'crowd' });
  const plan = planPush({ skeleton: pusher.skeleton, thing: 'pushchair', load: 14, route: [[0, 0], [0, 3], [2, 3]] }), chair = createAid(plan.thing, { level: 'preview' });
  const { on, w } = seatShell(plan.thing), cover = Array.from({ length: 121 }, (_, j) => on(0, j / 120, -.02)), out = Array.from({ length: 121 }, (_, j) => on(0, j / 120, .1).sub(on(0, j / 120, 0)).normalize());
  const p = new Vector3();
  for (const outfit of Object.keys(childOutfits)) {
    const child = assembleChild(base, { outfit, level: 'crowd' }), fit = fitRider(child, plan.thing, { slouch: .4 }), way = rideAlong(plan);
    const deepest = () => {
      let least = Infinity;
      for (const mesh of child.lod[0].filter(mesh => /^Garment_/.test(mesh.material.name))) for (let i = 0; i < mesh.geometry.attributes.position.count; i += 3) {
        chair.worldToLocal(mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld));
        if (Math.abs(p.x) > .5 * w) continue;
        let near = Infinity, j = 0;
        cover.forEach((q, k) => { const d = (p.y - q.y) ** 2 + (p.z - q.z) ** 2; if (d < near) { near = d; j = k; } });
        if (j && j < 120) least = Math.min(least, (p.y - cover[j].y) * out[j].y + (p.z - cover[j].z) * out[j].z);
      }
      return least;
    };
    for (const t of [0, .62 * plan.duration]) {
      const thing = samplePushedThing(plan, t);
      moveAid(chair, thing);
      evaluateRide(child, fit, way, t, { thing });
      chair.updateMatrixWorld(true);
      if (!t) strapIn(chair, child);
      assert.ok(deepest() > 0, `the ${outfit} comes out ${(-1000 * deepest()).toFixed(0)} mm behind the seat after ${t.toFixed(1)} s`);
    }
    strapIn(chair);
    child.dispose();
  }
  pusher.dispose();
});

// The straps follow the clothes as a skin of their own, which no pose of the child draws anew.
test('the harness of a pushchair lies on the jacket of its rider all the way', { skip: without(2) || without(13) }, async () => {
  const child = assembleChild(await loadChild(file(2)), { outfit: 'jacket', level: 'crowd' }), pusher = assembleChild(await loadChild(file(13)), { level: 'crowd' });
  const plan = planPush({ skeleton: pusher.skeleton, thing: 'pushchair', load: 14, route: [[0, 0], [0, 3], [2, 3]] }), chair = createAid(plan.thing, { level: 'preview' });
  const fit = fitRider(child, plan.thing, { slouch: .4 }), way = rideAlong(plan), ray = new Raycaster(), p = new Vector3(), back = new Vector3();
  const jacket = child.lod[0].filter(mesh => mesh.material.name === 'Garment_top');
  const ride = t => {
    const thing = samplePushedThing(plan, t);
    moveAid(chair, thing);
    evaluateRide(child, fit, way, t, { thing });
    chair.updateMatrixWorld(true);
  };
  ride(0);
  strapIn(chair, child);
  assert.equal(chair.getObjectByName('harness').visible, false, 'the empty harness still lies under the child');
  const straps = chair.getObjectByName('harness_worn_webbing'), belt = chair.getObjectByName('harness_worn'), seen = [];
  const { position, normal } = straps.geometry.attributes;
  for (let i = 0; i < position.count; i++) if (position.getY(i) > .66 && position.getY(i) < .80 && normal.getZ(i) > .5) seen.push(i);
  assert.ok(seen.length > 50, 'no straps in front of the chest');
  const slots = Array.from({ length: position.count }, (_, i) => i).filter(i => position.getY(i) > .7 && position.getZ(i) < -.1).slice(0, 20).map(i => [i, straps.getVertexPosition(i, new Vector3()).applyMatrix4(straps.matrix)]);
  for (const t of [0, .3 * plan.duration, .62 * plan.duration, .9 * plan.duration]) {
    ride(t);
    back.set(0, 0, -1).transformDirection(chair.matrixWorld);
    for (let k = 0; k < seen.length; k += Math.ceil(seen.length / 24)) {
      straps.getVertexPosition(seen[k], p).applyMatrix4(straps.matrixWorld);
      ray.set(p.clone().addScaledVector(back, -.3), back);
      for (const mesh of jacket) mesh.computeBoundingSphere();
      const [hit] = ray.intersectObjects(jacket, false), over = hit ? hit.distance - .3 : NaN;
      assert.ok(over > -.003 && over < .05, `a strap is ${(over * 1000).toFixed(0)} mm off the jacket after ${t.toFixed(1)} s`);
    }
    for (const [i, start] of slots) close(straps.getVertexPosition(i, p).applyMatrix4(straps.matrix).distanceTo(start), 0, .004, 'a strap slides in its slot');
  }
  strapIn(chair);
  assert.ok(chair.getObjectByName('harness').visible && !belt.parent, 'the harness stays on after the ride');
  assert.throws(() => strapIn(createAid('pram'), child), /has no harness/);
  for (const figure of [child, pusher]) figure.dispose();
});
