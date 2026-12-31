// Dressed babies. The data part runs anywhere. The figures need baby.glb beside
// the adult bases in HUMAN_BASES, or BABY_BASE set to the file.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { Line3, Vector3 } from 'three';
import { assembleHuman, createHelperDriver } from 'parametric-human';
import { BABY_MONTHS, assembleBaby, babyLength, babyRecipe, babyWeight, drawBaby, evaluateBabyHold, evaluateBabyInPram, evaluateBabySling, fitBabyInPram, planBabyHold, planBabySling, survey, wearCarrier } from 'parametric-human/babies';
import { bakePerson } from 'parametric-human/crowd';
import { loadBaby, loadHuman } from 'parametric-human/node';
import { samplePeople } from 'parametric-human/population';
import { createAid, moveAid } from 'parametric-human/props/aids';
import { pramBed } from '../src/props/aids-wheeled.mjs';
import { evaluateLocomotionPose, evaluatePush, planFootsteps, planPush } from 'parametric-human/solvers';
import { sleevesTurn } from './support/forearm.mjs';

const folder = process.env.HUMAN_BASES;
const beside = folder && join(folder, 'baby.glb');
const babyFile = beside && existsSync(beside) ? beside : process.env.BABY_BASE;
const noBaby = !(babyFile && existsSync(babyFile)) && 'set HUMAN_BASES to a folder with baby.glb, or BABY_BASE';
const noFigures = noBaby || !folder && 'set HUMAN_BASES to the folder with the GLB files';
const at = bone => new Vector3().setFromMatrixPosition(bone.matrixWorld);
const numbers = seed => {
  let s = seed;
  return () => (s = s * 16807 % 2147483647) / 2147483647;
};

test('a drawn baby repeats and keeps to the growth standards', () => {
  assert.deepEqual(drawBaby(numbers(5)), drawBaby(numbers(5)));
  for (const months of [3, 6, 9, 12]) {
    assert.ok(Math.abs(babyLength(months) - survey.who[months].length.mean) < 1e-9, 'length at ' + months);
    assert.ok(Math.abs(babyWeight(months) - survey.who[months].weight.mean) < 1e-9, 'weight at ' + months);
  }
  const random = numbers(9), [youngest, oldest] = BABY_MONTHS;
  for (let i = 0; i < 300; i++) {
    const drawn = drawBaby(random);
    assert.ok(drawn.ageMonths >= youngest && drawn.ageMonths <= oldest);
    assert.ok(Math.abs(drawn.dimensions.length / babyLength(drawn.ageMonths) - 1) < .12);
    assert.ok(drawn.mode !== 'sling' || drawn.baby.outfit !== 'swaddle');
    assert.equal(babyRecipe(drawn).length, drawn.dimensions.length);
    // Clothes in the colour of the skin would look like no clothes from afar.
    const [cloth, skin] = [drawn.baby.colors.main, drawn.baby.skinHex].map(hex => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16)));
    assert.ok(Math.hypot(...cloth.map((value, i) => value - skin[i])) > 40, drawn.baby.colors.main + ' on ' + drawn.baby.skinHex);
  }
});

test('babies are off by default, go to adults only and change nobody else', () => {
  const options = { count: 200, seed: 5, children: .2 }, plain = samplePeople(options);
  assert.deepEqual(samplePeople({ ...options, babies: 0 }), plain);
  assert.deepEqual(samplePeople({ ...options, babies: { share: 0 } }), plain);
  const mixed = samplePeople({ ...options, babies: { share: .3, months: [3, 6], modes: ['held'] } });
  assert.deepEqual(mixed.map(({ baby, ...person }) => person), plain);
  const parents = mixed.filter(person => person.baby);
  assert.ok(parents.length > 25 && parents.length < 75, parents.length + ' parents');
  for (const person of parents) {
    assert.ok(!person.child && !person.aid);
    assert.equal(person.baby.mode, 'held');
    assert.ok(person.baby.ageMonths <= 6);
  }
  assert.throws(() => samplePeople({ babies: 2 }), RangeError);
  assert.throws(() => samplePeople({ babies: { share: .1, month: 4 } }), RangeError);
});

test('there is no body under the clothes, and no way to take them off', { skip: noBaby }, async () => {
  const base = await loadBaby(babyFile);
  base.scene.updateMatrixWorld(true);
  const joints = {};
  base.scene.traverse(object => { if (object.isBone) joints[object.name] = at(object); });
  const point = new Vector3();
  let skins = 0;
  base.scene.traverse(mesh => {
    if (!mesh.isSkinnedMesh || !/^LOD[01]_body/.test(mesh.name)) return;
    skins++;
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
    for (let i = 0; i < position.count; i++) {
      let most = 0, main;
      for (let j = 0; j < 4; j++) if (skinWeight.getComponent(i, j) > most) [most, main] = [skinWeight.getComponent(i, j), mesh.skeleton.bones[skinIndex.getComponent(i, j)].name];
      point.fromBufferAttribute(position, i).applyMatrix4(mesh.bindMatrix);
      const side = main.at(-1);
      // The rim of the neck follows the chest and the shoulders a little.
      if (/^(spine_03|clavicle)/.test(main)) assert.ok(Math.abs(point.x) < .045 && point.y > joints.neck_01.y - .015, main + ' skin away from the neck at ' + point.toArray());
      else if (/^(head|neck|jaw|eye|tongue)/.test(main)) assert.ok(point.y > joints.neck_01.y - .015, main + ' skin below the collar at ' + point.y);
      else {
        assert.match(main, /^(hand|thumb|index|middle|ring|pinky|lowerarm)/, 'skin of ' + main);
        const wrist = joints['hand_' + side], along = wrist.clone().sub(joints['lowerarm_' + side]).normalize();
        assert.ok(point.clone().sub(wrist).dot(along) > -.01, main + ' skin above the wrist');
      }
    }
  });
  assert.equal(skins, 2);
  for (const bad of [{ outfit: 'none' }, { outfit: null }, { wardrobe: [] }, { morphs: {} }, { build: 'lean' }, { age: 1 }, { age: 70 }, { ageing: { sag: .5 } }, { accessories: [] }, { heightScale: 1 }, { nude: true }]) {
    assert.throws(() => assembleBaby(base, bad), RangeError, JSON.stringify(bad));
  }
  assert.throws(() => assembleHuman(base), TypeError);

  const worn = figure => figure.lod.flat().map(mesh => mesh.name);
  for (const outfit of ['sleepsuit', 'swaddle']) {
    const figure = assembleBaby(base, { outfit, ageMonths: 3, cap: outfit === 'swaddle', expression: 'sleeping' });
    assert.ok(worn(figure).some(name => name.includes('outfit_' + outfit)));
    assert.equal(worn(figure).some(name => name.endsWith('_cap')), outfit === 'swaddle');
    if (outfit === 'sleepsuit') sleevesTurn(figure);
    // The wet margins of the lids are drawn from the solved lids of a small eye.
    figure.root.traverse(({ name, geometry }) => assert.ok(!geometry || geometry.attributes.position.array.every(Number.isFinite), name));
    // A blanket takes the hands in, whatever the pose and the face do.
    figure.setExpression('smile');
    figure.setPose({});
    for (const mesh of figure.lod.flat()) {
      const k = mesh.morphTargetDictionary?.swaddled;
      if (k !== undefined) assert.equal(mesh.morphTargetInfluences[k], outfit === 'swaddle' ? 1 : 0);
    }
    // Bent fingers must not come through the blanket.
    if (outfit === 'swaddle') {
      figure.root.updateMatrixWorld(true);
      const wrists = ['l', 'r'].map(side => at(figure.bones['hand_' + side])), low = at(figure.bones.spine_03).y, p = new Vector3();
      for (const mesh of figure.lod.flat().filter(({ name }) => /_body$/.test(name))) for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
        mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
        if (p.y < low) assert.ok(Math.min(...wrists.map(wrist => wrist.distanceTo(p))) < .002, mesh.name + ' ' + i);
      }
    }
    figure.dispose();
  }
});

test('hair and cap never appear together', { skip: noBaby }, async () => {
  const base = await loadBaby(babyFile);
  for (const outfit of ['sleepsuit', 'snowsuit', 'swaddle']) {
    for (const cap of [true, false]) {
      const figure = assembleBaby(base, { outfit, cap });
      const meshes = figure.lod.flat(), wearing = meshes.some(mesh => mesh.name.endsWith('_cap')), hair = meshes.some(mesh => mesh.name.endsWith('_hair'));
      assert.deepEqual([wearing, hair], [cap, !cap], outfit + ', cap ' + cap);
      figure.dispose();
    }
  }
});

const route = [[0, 0], [0, 4]];
// Positions of a baby's joints as seen from a pram.
const inPram = (baby, thing) => baby.skeleton.bones.map(bone => at(bone).sub(thing.position).applyQuaternion(thing.quaternion.clone().invert()));
const arms = adult => Object.values(adult.bones).filter(bone => /^(clavicle|upperarm|lowerarm|hand)_[lr]$/.test(bone.name)).flatMap(bone => bone.quaternion.toArray());

for (const [family, wardrobe] of [['female', ['oxford_shirt', 'peacoat', 'chinos']], ['male', ['oxford_shirt', 'chinos']]]) {
  test('a ' + family + ' adult pushes, holds and carries a baby', { skip: noFigures }, async () => {
    const adult = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { wardrobe }), { skeleton } = adult;
    const base = await loadBaby(babyFile), baby = assembleBaby(base, { ageMonths: 4 }), drive = createHelperDriver(adult);
    const walk = planFootsteps({ skeleton, targetPos: { x: 0, z: 3 } }), stand = () => adult.setPose({});

    const push = planPush({ skeleton, thing: 'pram', route, seed: 2 }), lying = fitBabyInPram(baby, 'pram');
    const lie = t => {
      const { thing } = evaluatePush(skeleton, push, t);
      evaluateBabyInPram(baby, lying, thing, t);
      return inPram(baby, thing);
    };
    const first = lie(2);
    lie(3.3);
    lie(2).forEach((p, i) => {
      assert.ok(p.distanceTo(first[i]) < 1e-6, 'the pram depends on what was shown before');
      assert.ok(Math.abs(p.x) < pramBed.halfWidth + .02 && Math.abs(p.z - pramBed.z) < pramBed.halfLength && p.y > pramBed.y - .03 && p.y < pramBed.y + .25,
        baby.skeleton.bones[i].name + ' outside the pram at ' + p.toArray().map(x => x.toFixed(3)));
    });
    const pram = createAid('pram', { level: 'crowd' }), cot = pram.getObjectByName('cot'), { thing } = evaluatePush(skeleton, push, 1);
    const inCot = swing => {
      const rocked = { ...thing, parts: { ...thing.parts, ...swing && { cot: swing } } };
      moveAid(pram, rocked);
      pram.updateMatrixWorld(true);
      evaluateBabyInPram(baby, lying, rocked, 1);
      return baby.skeleton.bones.map(bone => cot.worldToLocal(at(bone)));
    };
    const still = inCot();
    inCot({ axis: [.6, 0, .8], angle: .035 }).forEach((p, i) => assert.ok(p.distanceTo(still[i]) < 1e-6, baby.skeleton.bones[i].name + ' does not rock with the carrycot'));
    pram.userData.dispose();

    for (const style of ['cradle', 'shoulder']) {
      stand();
      const plan = planBabyHold(adult, baby, { style, seed: 1 });
      const hold = t => {
        evaluateLocomotionPose(skeleton, walk, t);
        const result = evaluateBabyHold(adult, baby, plan, t);
        drive();
        assert.ok(result.clearance > 0, style + ' goes into the chest: ' + result.clearance);
        for (const hand of Object.values(result.hands)) assert.ok(hand.positionError < .01, style + ' hand misses by ' + hand.positionError);
        return result.baby.position;
      };
      const once = hold(1.2);
      hold(0);
      hold(2.5);
      assert.ok(hold(1.2).distanceTo(once) < 1e-6, style + ' depends on what was shown before');
      // Something carries the weight: a forearm below the head, or a hand below the bottom.
      const elbow = at(adult.bones.lowerarm_l), hand = at(adult.bones.hand_l), carried = at(baby.bones[style === 'cradle' ? 'head' : 'pelvis']);
      const far = style === 'cradle' ? new Line3(elbow, hand).closestPointToPoint(carried, true, new Vector3()).distanceTo(carried) : hand.distanceTo(carried);
      assert.ok(far < .16 && hand.y < at(baby.bones.spine_02).y, style + ' without support, ' + far + ' away');
    }

    stand();
    const style = family === 'female' ? 'structured' : 'wrap', plan = planBabySling(adult, baby, { style }), carrier = wearCarrier(adult, baby, plan);
    assert.ok(carrier.children.length && carrier.parent === adult.root);
    // With the legs round the adult, the feet are apart and the knees above the bottom.
    for (const t of [0, 1.4]) {
      evaluateLocomotionPose(skeleton, walk, t);
      const before = arms(adult), free = evaluateBabySling(adult, baby, plan, t);
      arms(adult).forEach((x, i) => assert.equal(x, before[i]));
      assert.ok(free.clearance > 0, 'the carrier goes into the chest: ' + free.clearance);
      for (const s of ['l', 'r']) assert.ok(at(baby.bones['calf_' + s]).y > at(baby.bones.pelvis).y + .02, 'knee below the bottom');
      assert.ok(at(baby.bones.foot_l).distanceTo(at(baby.bones.foot_r)) > .2, 'legs together');
      const held = evaluateBabySling(adult, baby, plan, t, { hands: 'support' });
      assert.equal(Object.keys(held.hands).length, 2);
      for (const hand of Object.values(held.hands)) assert.ok(hand.positionError < .01, 'a hand misses the carrier by ' + hand.positionError);
    }

    if (family === 'female') {
      const baked = bakePerson(adult, { things: [baby.root, carrier], levels: [{ triangles: 1200, texels: 256, reach: .03, samples: 1, size: .012 }] });
      assert.ok(baked.levels[0].position.length > 300 && baked.levels[0].position.every(Number.isFinite));
    }
    carrier.userData.dispose();
    assert.equal(carrier.parent, null);
    baby.dispose();
    adult.dispose();
  });
}
