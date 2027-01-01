// Dressed figures of 14 to 17 years. The data part runs anywhere. The figures
// need HUMAN_BASES with the four teenage bases, child_13.glb and both adult bases.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { assembleChild, childGait, childOutfits, childRecipe, childStature, drawChild, measureChild, prepareChild, pressButton, statureRegions, survey, teenBases } from 'parametric-human/children';
import { bakePerson, standClip, walkClip } from 'parametric-human/crowd';
import { loadChild, loadHuman } from 'parametric-human/node';
import { samplePeople } from 'parametric-human/population';
import { fitPerson } from 'parametric-human/population/bodies';
import { childBase } from 'parametric-human/children/sample';
import { closestPair, createMeetingActor, describeWalker, evaluateLocomotionPose, evaluatePassenger, measureOutline, planFootsteps, planPassenger, planQueue, typicalWalker } from 'parametric-human/solvers';
import { evaluateHandInHand, planHandInHand } from 'parametric-human/solvers/hand-holding';
import { sleevesTurn } from './support/forearm.mjs';

const folder = process.env.HUMAN_BASES;
const file = base => join(folder, 'child_' + base + '.glb');
const without = (...bases) => !folder ? 'set HUMAN_BASES to the folder with the GLB files' : bases.map(base => !existsSync(file(base)) && 'no ' + basename(file(base))).find(Boolean) ?? false;
const at = bone => new Vector3().setFromMatrixPosition(bone.matrixWorld);
const close = (a, b, limit, what) => assert.ok(Math.abs(a - b) <= limit, what + ': ' + a + ' against ' + b);

function numbers(seed) {
  let s = seed;
  return () => (s = s * 16807 % 2147483647) / 2147483647;
}

test('a teenager has a base of one sex and needs it named', () => {
  assert.deepEqual(teenBases, ['15_female', '15_male', '17_female', '17_male']);
  for (const sex of ['female', 'male']) {
    for (const [age, years] of [[13.51, 15], [15.99, 15], [16, 17], [17.99, 17]]) assert.equal(childBase(age, sex), years + '_' + sex);
  }
  for (const age of [13.51, 15, 17.99]) assert.throws(() => childBase(age), RangeError);
  assert.throws(() => childBase(18, 'male'), RangeError);
  assert.equal(childBase(13.5), 13);
});

test('teenagers grow as their region does', () => {
  for (const region of statureRegions) for (const sex of ['boys', 'girls']) {
    let last = childStature(13, { sex, region });
    for (let age = 13.1; age < 18; age += .1) {
      const now = childStature(age, { sex, region });
      // At 13.5 the line through the years before lies a little above a girl of 14.
      assert.ok(Math.abs(now - last) < .012 && now > last - .004, `${region} ${sex} goes from ${last} to ${now} at ${age}`);
      last = now;
    }
  }
  assert.equal(childStature(15, { sex: 'boys' }), 1.731);
  assert.equal(childStature(17, { sex: 'girls' }), 1.637);
});

test('teenagers are drawn only when asked, dressed, and children stay who they were', () => {
  assert.deepEqual(drawChild(numbers(5), { ages: [14, 17.9] }), drawChild(numbers(5), { ages: [14, 17.9] }));
  assert.deepEqual(drawChild(numbers(5)), drawChild(numbers(5), { ages: [3.5, 13.5] }));
  const random = numbers(11);
  for (let i = 0; i < 400; i++) assert.ok(drawChild(random).age <= 13.5);
  const outfits = { female: new Set(), male: new Set() };
  for (let i = 0; i < 600; i++) {
    const person = drawChild(random, { ages: [14, 17.9] });
    assert.equal(person.child.base, childBase(person.age, person.sex));
    assert.ok(Object.hasOwn(childOutfits, person.child.outfit));
    assert.equal(person.child.lostTooth, null);
    assert.equal(childRecipe(person).stature, person.dimensions.stature);
    outfits[person.sex].add(person.child.outfit);
  }
  assert.deepEqual([...outfits.female].sort(), ['dress', 'hoodie', 'jacket', 'sweatshirt']);
  assert.deepEqual([...outfits.male].sort(), ['hoodie', 'jacket', 'sweatshirt']);
  const adults = samplePeople({ count: 200, seed: 5 }), mixed = samplePeople({ count: 200, seed: 5, children: { share: .3, ages: [14, 17] } });
  mixed.forEach((person, i) => person.child
    ? assert.ok(person.age >= 14 && person.age <= 17 && teenBases.includes(person.child.base))
    : assert.deepEqual(person, adults[i]));
  assert.ok(mixed.some(person => person.child));
});

test('the walk of a teenager turns into that of an adult step by step', () => {
  assert.deepEqual(childGait(13), { profile: 'child', variability: 2.5 });
  assert.equal(childGait(13.5).profile, 'child');
  let last = childGait(13.5).variability;
  for (let age = 13.6; age < 18; age += .1) {
    const { variability } = childGait(age);
    assert.ok(variability <= last && last - variability < .1, 'variability at ' + age);
    last = variability;
  }
  // Pace and steps of a girl and a boy, whose legs are the same share of their stature at every age.
  for (const [sex, tall] of [['girls', 1.64], ['boys', 1.8]]) {
    const walk = age => {
      const leg = .485 * (age < 18 ? childStature(age, { sex }) : tall), { profile } = age < 18 ? childGait(age) : { profile: 'adult' };
      const { speed, gait } = planFootsteps({ legLength: leg, targetPos: { x: 0, z: 12 }, profile, variability: 0 });
      return { speed, step: gait.stepLength };
    };
    const ages = [13, 14, 15, 16, 17, 18], walks = ages.map(walk);
    for (let i = 1; i < ages.length; i++) for (const part of ['speed', 'step']) {
      const change = walks[i][part] / walks[i - 1][part] - 1;
      assert.ok(change > -.03 && change < .05, `the ${part} of ${sex} changes by ${(100 * change).toFixed(1)}% from ${ages[i - 1]} to ${ages[i]}`);
    }
  }
  assert.throws(() => planFootsteps({ legLength: .8, targetPos: { x: 0, z: 4 }, profile: 1.2 }), RangeError);
  assert.equal(typicalWalker({ age: 14 }).age, 14);
  assert.throws(() => typicalWalker({ age: 13 }), RangeError);
});

// Compare the rest joints at the original scale, before straightening the legs.
// Estimate the adult landmarks using the child rig's convention. Its head
// pivot is 70% of the way from crown to chin and the shoulder joint is 2%
// of stature below the notch.
function proportions({ scene }) {
  scene.updateMatrixWorld(true);
  const { survey, nativeHeight } = scene.userData.parametricHuman;
  const stature = survey?.stature ?? nativeHeight;
  const joint = name => at(scene.getObjectByName(name));
  const head = joint('head'), shoulder = joint('upperarm_l'), neck = joint('neck_01');
  const chin = stature - (survey?.headHeight ?? (stature - head.y) / .70);
  const notch = shoulder.y + .020 * stature;
  return { headToShoulder: (head.y - shoulder.y) / stature, chinToNotch: (chin - notch) / stature, forward: (head.z - neck.z) / stature };
}

for (const sex of ['female', 'male']) {
  const adult = folder && join(folder, sex + '_base.glb');
  const skip = without(13, '15_' + sex, '17_' + sex) || (!existsSync(adult) && 'no ' + basename(adult));
  test('the neck and shoulders of a ' + sex + ' teenager follow the change from 13 to 18', { skip }, async () => {
    const young = proportions(await loadChild(file(13))), grown = proportions(await loadHuman(adult));
    let previous = young;
    for (const age of [15, 17]) {
      const current = proportions(await loadChild(file(age + '_' + sex)));
      for (const name of Object.keys(current)) {
        const low = Math.min(previous[name], grown[name]), high = Math.max(previous[name], grown[name]);
        assert.ok(current[name] >= low && current[name] <= high, name + ' at ' + age + ' should progress toward the adult base');
        const between = young[name] + (grown[name] - young[name]) * (age - 13) / 5;
        close(current[name], between, .0015, name + ' at ' + age);
      }
      previous = current;
    }
  });
}

for (const id of teenBases) {
  const [years, sex] = id.split('_'), age = Number(years);
  test('at ' + years + ' a ' + sex + ' teenager is dressed, and nothing else can be asked for', { skip: without(id) }, async () => {
    const base = await loadChild(file(id)), path = file(id);
    for (const recipe of [{ outfit: 'none' }, { wardrobe: [] }, { morphs: {} }, { build: 1 }, { age: 16 }, { age: 70 }, { ageing: { sag: .5 } }, { age: 70, ageing: {} }, { accessories: [] },
      { heightScale: 1 }, { chest: .5 }, { navel: .5 }, { plugins: [] }, { colors: { skin: '#ffffff' } }]) {
      assert.throws(() => assembleChild(base, recipe), Error, JSON.stringify(recipe));
    }
    assert.throws(() => assembleChild(base, {}, { plugins: [] }));
    assert.throws(() => assembleHuman(base));
    await assert.rejects(loadHuman(path));
    await assert.rejects(prepareChild(base, { morphs: {} }));
    const random = numbers(3), drawn = Array.from({ length: 2000 }, () => drawChild(random, { ages: [14, 17.9], sex }))
      .filter(p => p.child.base === id).sort((a, b) => a.dimensions.stature - b.dimensions.stature);
    assert.throws(() => fitPerson(null, drawn[0]), TypeError);

    // The shortest and the tallest that the sampler can draw still assemble.
    for (const level of ['crowd', 'preview']) (await prepareChild(base, { ...childRecipe(drawn[0]), level })).dispose();
    const figure = assembleChild(base, childRecipe(drawn.at(-1)));
    assert.equal(figure.sex, sex);
    assert.equal(figure.age, age);
    assert.ok(figure.lod[0].some(mesh => /^Garment_/.test(mesh.material.name)));
    sleevesTurn(figure);
    // The skin that exists is a head with its neck, and two hands.
    const { bones: joints } = figure.skeleton, collar = at(figure.bones.neck_01).y - .06 * Math.max(1, figure.root.scale.x), p = new Vector3();
    for (const mesh of figure.lod.flat().filter(m => m.material.name === 'Human_skin')) {
      const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
      for (let i = 0; i < position.count; i++) {
        const main = [0, 1, 2, 3].reduce((best, j) => skinWeight.getComponent(i, j) > skinWeight.getComponent(i, best) ? j : best, 0);
        const { name } = joints[skinIndex.getComponent(i, main)];
        if (/^(hand|thumb|index|middle|ring|pinky)_/.test(name)) continue;
        mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
        const side = /^lowerarm.*_([lr])$/.exec(name)?.[1];
        assert.ok(p.y > collar || side && p.distanceTo(at(figure.bones['hand_' + side])) < .06, 'skin on ' + name + ' at ' + p.toArray().map(x => x.toFixed(3)));
      }
    }
    figure.dispose();
  });

  test('a ' + sex + ' of ' + years + ' is true to the survey and reaches a button', { skip: without(id) }, async () => {
    const figure = assembleChild(await loadChild(file(id)), { level: 'live' });
    const { measured, residual } = measureChild(figure);
    // Keep comparisons against the published means, even where two such
    // heights give a poor estimate of a much shorter distance on the face.
    for (const [name, [mean]] of Object.entries(survey.dimensions[id])) assert.equal(figure.meta.survey[name], mean, name);
    const crownToEye = (measured.stature - measured.eyeHeight) / figure.root.scale.x;
    close(figure.meta.survey.tragionToVertex - crownToEye, .010, .003, 'eyes above the ear');
    close(measured.stature, childStature(age, { sex: sex === 'female' ? 'girls' : 'boys' }), .004, 'stature');
    const limits = { eyeHeight: .012, verticalGripReach: .035, frontalGripReach: .02, lateralGripReach: .025, sittingHeight: .015, eyeHeightSitting: .02 };
    for (const [name, limit] of Object.entries(limits)) close(residual[name], 0, limit, name);
    const wall = .3 * measured.stature, normal = new Vector3(0, 0, -1);
    const low = pressButton(figure, { target: new Vector3(-.12, .9 * measured.verticalGripReach, .6 * wall), normal });
    assert.ok(low.reached, 'missed by ' + low.gap);
    assert.equal(pressButton(figure, { target: new Vector3(-.12, 2.6, wall), normal }).reached, false);
    figure.dispose();
  });
}

test('young men are taller, broader and reach further than young women, whose hips are wider for their shoulders', { skip: without(...teenBases) }, async () => {
  for (const years of [15, 17]) {
    const [female, male] = await Promise.all(['female', 'male'].map(async sex => {
      const base = await loadChild(file(years + '_' + sex)), figure = assembleChild(base, { level: 'crowd' });
      const { measured } = measureChild(figure), meta = (base.scene ?? base).userData.parametricHuman ?? figure.meta;
      figure.dispose();
      return { measured, survey: meta.survey };
    }));
    assert.ok(male.measured.stature > female.measured.stature);
    assert.ok(male.measured.verticalGripReach > female.measured.verticalGripReach);
    assert.ok(male.survey.shoulderBreadth > female.survey.shoulderBreadth);
    assert.ok(female.survey.hipBreadth / female.survey.shoulderBreadth > male.survey.hipBreadth / male.survey.shoulderBreadth);
  }
});

// Points of the clothes in the world, with the share of each that the named bones move.
function* worn(figure, material, bone) {
  const p = new Vector3();
  for (const mesh of figure.lod[0]) {
    if (!material.test(mesh.material.name)) continue;
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes, counts = mesh.skeleton.bones.map(b => bone.test(b.name));
    for (let i = 0; i < position.count; i++) {
      let share = 0;
      for (let j = 0; j < 4; j++) if (counts[skinIndex.getComponent(i, j)]) share += skinWeight.getComponent(i, j);
      yield [mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld), share];
    }
  }
}

test('a seated teenager rests on the bench from the hips to the thighs, with both soles on the floor', { skip: without(...teenBases) }, async () => {
  const joints = { hip_l: { raise: 90 }, hip_r: { raise: 90 }, knee_l: { flex: 90 }, knee_r: { flex: 90 } };
  for (const id of teenBases) for (const outfit of ['sweatshirt', 'jacket']) {
    const figure = assembleChild(await loadChild(file(id)), { outfit, level: 'crowd' });
    const sit = surfaceY => {
      figure.setPose({ seat: true, surfaceY, joints });
      figure.root.updateMatrixWorld(true);
      const hips = at(figure.bones.pelvis), low = { hips: Infinity, thighs: Infinity, left: Infinity, right: Infinity };
      for (const [p] of worn(figure, /^Garment_bottom$/, /^$/)) {
        const ahead = p.z - hips.z;
        if (Math.abs(ahead) < .1) low.hips = Math.min(low.hips, p.y);
        else if (ahead > 0 && ahead < .2) low.thighs = Math.min(low.thighs, p.y);
      }
      for (const [p] of worn(figure, /^Garment_(feet|sole)$/, /^$/)) low[p.x > 0 ? 'left' : 'right'] = Math.min(low[p.x > 0 ? 'left' : 'right'], p.y);
      return low;
    };
    const { left } = sit(0), bench = -left;
    assert.ok(bench > .36 && bench < .48, id + ' needs a bench of ' + bench);
    const low = sit(bench);
    close(low.hips, bench, .005, id + ' in a ' + outfit + ' hovers over the bench');
    close(low.thighs, bench, .005, id + ' in a ' + outfit + ' has thighs off the bench');
    close(low.left, 0, .002, id + ' left sole');
    close(low.right, 0, .002, id + ' right sole');
    figure.dispose();
  }
});

test('teenagers hand in hand keep their arms beside the body and their hands together', { skip: without(...teenBases) }, async () => {
  for (const ids of [['15_female', '17_male'], ['17_female', '15_male'], ['17_female', '15_female']]) {
    const [left, right] = await Promise.all(ids.map(async id => assembleChild(await loadChild(file(id)), { outfit: 'sweatshirt', level: 'crowd', pose: { surfaceY: 0 } })));
    const plan = planHandInHand({ left, right, points: [{ x: 0, z: -3 }, { x: 0, z: 3 }] });
    for (let i = 0; i < 6; i++) {
      const { error } = evaluateHandInHand(plan, (.42 + .03 * i) * plan.duration);
      for (const [side, s, out] of [['left', 'r', -1], ['right', 'l', 1]]) {
        const { figure } = plan.pair[side], [upper, elbow, wrist] = ['upperarm_', 'lowerarm_', 'hand_'].map(name => at(figure.bones[name + s]));
        assert.ok(error[side].position < .005 && error[side].turn < .3, `${ids} ${side} hand off the clasp by ${error[side].position} and ${error[side].turn}`);
        // The middle of the sleeve stays outside the cloth of the trunk at its height and depth.
        const line = [upper.clone().lerp(elbow, .8), elbow, elbow.clone().lerp(wrist, .25), elbow.clone().lerp(wrist, .5)], edge = line.map(() => -Infinity);
        for (const [p, arm] of worn(figure, /^Garment_(top|trim|bottom)$/, /^(clavicle|scapula|upperarm|lowerarm|hand)/)) {
          if (arm < .2) line.forEach((q, k) => { if (Math.abs(p.y - q.y) < .015 && Math.abs(p.z - q.z) < .02) edge[k] = Math.max(edge[k], out * (p.x - q.x)); });
        }
        assert.ok(Math.max(...edge) < -.04, `${ids} ${side} arm is ${1000 * Math.max(...edge)} mm into the clothes at ${i}`);
      }
    }
    // Every finger of the larger hand closes round the other hand.
    const [a, b] = plan.clasp.links(), gap = (one, other) => Math.min(...[0, .5, 1].flatMap(t => other.flatMap(link => [0, .25, .5, .75, 1].map(u =>
      one.a.clone().lerp(one.b, t).distanceTo(link.a.clone().lerp(link.b, u)) - one.r - link.r))));
    for (const digit of ['thumb', 'index', 'middle', 'ring']) {
      const near = Math.min(...a.filter(link => link.digit === digit).map(link => gap(link, b)));
      assert.ok(near < .006, `${ids} ${digit} stands ${1000 * near} mm off the other hand`);
    }
    left.dispose();
    right.dispose();
  }
});

test('teenagers walk, sit, hold hands, wait, ride and bake', { skip: without('15_female', '17_male') }, async () => {
  const girl = assembleChild(await loadChild(file('15_female')), { level: 'crowd', pose: { surfaceY: 0 } });
  const boy = assembleChild(await loadChild(file('17_male')), { level: 'crowd', pose: { surfaceY: 0 } });
  for (const figure of [girl, boy]) {
    const plan = planFootsteps({ skeleton: figure.skeleton, targetPos: { x: 0, z: 7 }, ...childGait(figure.age), seed: 2 });
    const steps = plan.steps.filter(step => step.kind === 'walk').slice(2, -2), cadence = 60 * steps.length / steps.reduce((sum, s) => sum + s.duration, 0);
    close(cadence, 122, 12, 'steps a minute');
    evaluateLocomotionPose(figure.skeleton, plan, plan.duration / 2);
    figure.setPose({ surfaceY: 0, seat: true });
    assert.equal(figure.seated, 1);
    figure.setPose({ surfaceY: 0 });
    assert.equal(figure.seated, 0);
  }

  const pair = planHandInHand({ left: girl, right: boy, points: [{ x: 0, z: 0 }, { x: 0, z: 4 }] });
  const { error } = evaluateHandInHand(pair, pair.duration / 2);
  assert.ok(error.left.position < .01 && error.right.position < .01, 'hands apart');
  // Their common pace lies between the ones they have alone.
  const paces = [girl, boy].map(({ skeleton, age }) => planFootsteps({ skeleton, targetPos: { x: 0, z: 4 }, profile: childGait(age).profile }).speed).sort((a, b) => a - b);
  close(pair.speed, paces[0] + .12 * (paces[1] - paces[0]), 1e-6, 'pace of the pair');

  for (const figure of [girl, boy]) figure.setPose({ surfaceY: 0, root: { x: 0, z: 0, yaw: 0 } });
  const people = [girl, boy].map((figure, i) => describeWalker(figure, measureOutline(figure), { seed: 30 + i }));
  const queue = planQueue({ people, path: [{ x: 0, z: 0 }, { x: 0, z: -4 }], exit: [{ x: -1.2, z: .2 }, { x: -5, z: -1 }], service: 4, duration: 12 });
  assert.ok(closestPair(queue).gap > 0);
  [girl, boy].forEach((figure, i) => createMeetingActor(figure, queue.people[i], { people: queue.people })(6));

  const motion = { duration: 6, at: () => ({ x: 0, y: 0, z: 0 }) };
  for (const figure of [girl, boy]) evaluatePassenger(figure, planPassenger({ human: figure, motion, hold: null }), 3);

  const double = bakePerson(girl, { levels: [{ triangles: 300, texels: 64, reach: .06, samples: 1 }], size: .06, clips: { walk: figure => walkClip(figure, childGait(girl.age)), stand: standClip } });
  assert.ok(double.clips.walk.data.every(Number.isFinite) && double.clips.stand.data.every(Number.isFinite));
  girl.dispose();
  boy.dispose();
});
