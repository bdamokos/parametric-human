import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman, contract, createHelperDriver, fittedPositions } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createGarmentMotion, createIdleLife, evaluateLocomotionPose, evaluateSitToStandPose, planFootsteps, planSitToStand,
  solveArmClearance } from 'parametric-human/solvers';
import { firstCrossing } from './support/clearance.mjs';
import { sinking } from './support/sinking.mjs';
import { syntheticHuman } from './support/synthetic.mjs';
import { release } from './support/release.mjs';

const at = b => b.getWorldPosition(new Vector3());
const down = new Vector3(0, -1, 0);
const opening = ({ bones }, s) => at(bones['lowerarm_' + s]).sub(at(bones['upperarm_' + s])).angleTo(down);

// Check the actual posed triangles including coat tails, cuffs and fingers.
// Exclude the upper arm and the transition above it, which rest against the
// side of the chest and sink in a little.
function surfaces(human, level = 0) {
  const shells = human.lod[level].filter(m => m.skeleton === human.skeleton &&
    (m.material.name === 'Human_skin' || m.material.name.startsWith('Garment_')));
  const arms = new Set();
  for (const s of ['l', 'r']) {
    human.bones['upperarm_' + s].traverse(b => arms.add(b));
    arms.add(human.bones['upperarm_half_' + s]);
  }
  const { bones, boneInverses } = human.skeleton, origin = name => new Vector3().setFromMatrixPosition(boneInverses[bones.indexOf(human.bones[name])].clone().invert());
  const shoulder = origin('upperarm_l'), length = shoulder.distanceTo(origin('lowerarm_l')), p = new Vector3();
  const weights = new Map(), free = new Map();
  for (const mesh of shells) {
    const { skinIndex, skinWeight } = mesh.geometry.attributes;
    weights.set(mesh, Array.from({ length: skinIndex.count }, (_, i) => {
      let w = 0;
      for (let j = 0; j < 4; j++) {
        const bone = human.skeleton.bones[skinIndex.getComponent(i, j)];
        if (arms.has(bone)) w += skinWeight.getComponent(i, j) * (bone.name.startsWith('upperarm_half_') ? .5 : 1);
      }
      return w;
    }));
    const rest = fittedPositions(mesh);
    free.set(mesh, Array.from({ length: skinIndex.count }, (_, i) => {
      p.fromArray(rest, 3 * i);
      p.x = Math.abs(p.x);
      return p.distanceTo(shoulder) > .95 * length;
    }));
  }
  return () => firstCrossing(shells, shells, {
    includeA: (m, ids) => ids.every(i => weights.get(m)[i] > .8 && free.get(m)[i]),
    includeB: (m, ids) => ids.every(i => weights.get(m)[i] < .2),
  });
}

// Below a still picture a walk takes its arms from answers that it keeps. They must
// not depend on which moment was asked for first, nor stray from the solver.
test('the arms of a walker stay close to the solver in any order of time', () => {
  const [quick, again, exact] = ['live', 'live', 'still'].map(level => assembleHuman(syntheticHuman(), { wardrobe: ['peacoat', 'trousers'], level }));
  const plan = planFootsteps({ skeleton: exact.skeleton, targetPos: { x: .8, z: 2.4 }, targetYaw: .7, variability: 1, seed: 4 });
  const times = Array.from({ length: 40 }, (_, i) => plan.duration * i / 39);
  const arms = (h, t) => (evaluateLocomotionPose(h.skeleton, plan, t), h.root.updateMatrixWorld(true), ['lowerarm_l', 'hand_l', 'lowerarm_r', 'hand_r'].map(name => at(h.bones[name])));
  const backwards = times.toReversed().map(t => arms(again, t)).reverse();
  times.forEach((t, i) => {
    const kept = arms(quick, t), solved = arms(exact, t);
    kept.forEach((p, k) => {
      assert.ok(p.distanceTo(backwards[i][k]) < 1e-9, 'another order of time moves an arm at ' + t);
      assert.ok(p.distanceTo(solved[k]) < .008, `an arm is ${(1000 * p.distanceTo(solved[k])).toFixed(1)} mm from the solver at ${t}`);
    });
  });
  for (const h of [quick, again, exact]) h.dispose();
});

test('clearance preserves an authored arm, including explicit zero controls', () => {
  const h = assembleHuman(syntheticHuman(), { wardrobe: ['peacoat', 'trousers'] });
  release(h);
  const { bones, skeleton } = h;
  const joints = { shoulder_l: { abduct: 0 }, shoulder_r: { raise: 52 }, elbow_r: { flex: 70 } };
  h.setPose({ joints });
  assert.ok(opening(h, 'l') < 1e-6);
  const check = surfaces(h);
  assert.ok(check(), 'test pose must put an arm through the garment');
  const authored = [bones.upperarm_r, bones.lowerarm_r, bones.hand_r];
  const saved = authored.map(b => b.quaternion.clone());
  const correction = solveArmClearance(skeleton, { right: false });
  createHelperDriver(h)();
  assert.ok(correction.left > 0 && correction.right === 0);
  assert.ok(!check());
  h.setPose({ joints: { shoulder_r: joints.shoulder_r, elbow_r: joints.elbow_r } });
  assert.ok(opening(h, 'l') > .05);
  const plan = planFootsteps({ skeleton, targetPos: { x: 0, z: 3 }, armSwing: { right: false } });
  evaluateLocomotionPose(skeleton, plan, 1.5);
  authored.forEach((b, i) => assert.ok(b.quaternion.angleTo(saved[i]) < 1e-6));
});

test('free arms follow the figure through scaling, yaw, LOD changes and absolute seeks', () => {
  const h = assembleHuman(syntheticHuman(), { wardrobe: ['hoodie', 'a_line_skirt'] });
  release(h);
  const { bones, skeleton } = h;
  const rest = bones.upperarm_l.quaternion.clone();
  h.setLOD(1);
  h.setPose({ scale: .85, root: { x: 4, yaw: 2.3, pitch: 7 } });
  assert.ok(bones.upperarm_l.quaternion.angleTo(rest) < .002, 'the arm hangs another way at the other level');
  const plan = planFootsteps({ skeleton, targetPos: { x: 2, z: 4 } });
  const sample = t => {
    evaluateLocomotionPose(skeleton, plan, t);
    return at(bones.hand_l);
  };
  const time = plan.steps[3].land, hand = sample(time);
  sample(time + .37);
  assert.ok(sample(time).distanceTo(hand) < 1e-7);
  h.setLOD(0);
  h.setPose({});
  assert.ok(bones.upperarm_l.quaternion.angleTo(rest) < 1e-6);
});

test('contact eases in with a fractional side', () => {
  const h = assembleHuman(syntheticHuman(), { wardrobe: ['peacoat', 'trousers'] });
  release(h);
  const straight = { shoulder_l: { abduct: 0 }, shoulder_r: { abduct: 0 } };
  let last;
  for (let i = 0; i <= 200; i++) {
    h.setPose({ joints: straight });
    const { left, right } = solveArmClearance(h.skeleton, { left: i / 200, right: false });
    assert.equal(right, 0);
    if (i) assert.ok(left >= last - 1e-4 && left < last + .02, 'lift jumped at ' + i / 200);
    last = left;
  }
  assert.ok(last > .05);
});

function checkMotion(h) {
  const check = surfaces(h);
  function separated(phase) {
    const hit = check();
    if (hit) assert.fail(phase + ' ' + hit.meshA.material.name + ' crosses ' + hit.meshB.material.name + ' at ' + hit.point.toArray());
  }
  separated('rest');
  h.setPose(createIdleLife().sample(1.3).pose);
  separated('idle');
  h.setPose({ surfaceY: 0 });
  separated('standing');
  const { skeleton, bones } = h, helpers = createHelperDriver(h);
  const route = planFootsteps({ skeleton, targetPos: { x: 0, z: 5 }, speed: 1.35 });
  const start = route.steps[4].land, stride = route.steps[6].land - start;
  const hands = [bones.hand_l, bones.hand_r], last = [], previous = [];
  for (let i = 0; i <= 120; i++) {
    evaluateLocomotionPose(skeleton, route, start + stride * i / 120);
    helpers();
    if (i % 30 === 0 && i < 120) separated('stride ' + i / 120);
    // A hard change of contact can kick a wrist even if the sleeve clears.
    hands.forEach((hand, j) => {
      const p = at(hand);
      if (i >= 2) {
        const change = p.clone().add(previous[j]).addScaledVector(last[j], -2);
        assert.ok(change.length() < .003, hand.name + ' jerked at ' + i);
      }
      previous[j] = last[j];
      last[j] = p;
    });
  }
}

function checkPoses(name, base) {
  test(name + ' turns its arms with the chest through a deep lean', () => {
    const h = assembleHuman(base, { level: 'crowd' });
    release(h);
    const reach = (lean, s) => {
      h.setPose({ joints: { spine: { lean } } });
      const d = at(h.bones['lowerarm_' + s]).sub(at(h.bones['upperarm_' + s]));
      return s === 'l' ? d : d.setX(-d.x);
    };
    for (const sign of [1, -1]) for (let last, lean = 80; lean <= 100; lean += lean > 88 && lean < 92 ? .25 : 1) {
      const left = reach(sign * lean, 'l'), right = reach(sign * lean, 'r');
      assert.ok(left.distanceTo(right) < .02, 'arms differ by ' + left.distanceTo(right) + ' at ' + sign * lean);
      assert.ok(!last || left.distanceTo(last) < .02, 'arm jumped ' + left.distanceTo(last ?? left) + ' at ' + sign * lean);
      last = left;
    }
  });
  test(name + ' rests its arms on a hoodie instead of holding them away', () => {
    const [bare, dressed] = [[], ['hoodie', 'trousers']].map(wardrobe => {
      const h = assembleHuman(base, { wardrobe });
      h.setPose({});
      const out = ['l', 'r'].map(s => Math.abs(at(h.bones['hand_' + s]).x));
      h.dispose();
      return out;
    });
    dressed.forEach((x, i) => assert.ok(x - bare[i] < .03, 'the hand hangs ' + (1000 * (x - bare[i])).toFixed(0) + ' mm further out'));
  });
  test(name + ' walks and stands up the same after any pose', () => {
    const h = assembleHuman(base, { wardrobe: ['peacoat', 'jeans'], level: 'crowd' });
    release(h);
    const { skeleton, bones } = h, seated = { hip_l: { raise: 88 }, hip_r: { raise: 88 }, knee_l: { flex: 90 }, knee_r: { flex: 90 } };
    const route = planFootsteps({ skeleton, targetPos: { x: 0, z: 5 }, speed: 1.35 }), rise = planSitToStand({ skeleton });
    for (const [action, evaluate] of [
      ...[0, .25, .5, .75].map(t => ['walk', () => evaluateLocomotionPose(skeleton, route, route.steps[4].land + t)]),
      ['stand', () => evaluateSitToStandPose(skeleton, rise, rise.duration)]]) {
      const [a, b] = [{}, seated].map(joints => {
        h.setPose({ joints });
        evaluate();
        return ['l', 'r'].map(s => at(bones['hand_' + s]));
      });
      a.forEach((p, i) => assert.ok(p.distanceTo(b[i]) < 1e-6, action + ' moved a hand by ' + p.distanceTo(b[i])));
    }
  });
}

checkPoses('synthetic', syntheticHuman());

const folder = process.env.HUMAN_BASES;
for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  const base = await loadHuman(join(folder, file));
  checkPoses(file, base);
  for (const build of Object.keys(contract.presets.build)) {
    test(file + ' ' + build + ' clears the body and fitted peacoat throughout a stride', () => {
      const bare = assembleHuman(base, { build, level: 'crowd' });
      const angles = ['l', 'r'].map(s => opening(bare, s));
      try {
        checkMotion(bare);
      } finally {
        bare.dispose();
      }
      const coat = assembleHuman(base, { build, wardrobe: ['peacoat', 'trousers'], level: 'crowd' });
      try {
        for (const [i, side] of ['l', 'r'].entries()) {
          const angle = opening(coat, side);
          assert.ok(angle > angles[i] + .02 && angle < .36, 'shoulder carry must fit the coat');
        }
        checkMotion(coat);
      } finally {
        coat.dispose();
      }
    });
  }
  for (const [build, wardrobe] of [['muscular', ['puffer_jacket', 'jeans']], ['soft', ['hoodie', 'a_line_skirt']]]) {
    test(file + ' ' + build + ' hangs naturally in ' + wardrobe.join(' and '), () => {
      const h = assembleHuman(base, { build, wardrobe });
      release(h);
      const { bones, skeleton } = h, check = surfaces(h), helpers = createHelperDriver(h);
      const lean = (s, from, to) => {
        const d = at(bones[to + '_' + s]).sub(at(bones[from + '_' + s]));
        return Math.atan2(s === 'l' ? d.x : -d.x, -d.y);
      };
      // Bulk under the arm carries the elbow out. The forearm still hangs, or
      // rests on the hip where that is wider.
      const bare = assembleHuman(base, { build });
      const free = Math.atan2(at(bare.bones.hand_l).x - at(bare.bones.lowerarm_l).x, at(bare.bones.lowerarm_l).y - at(bare.bones.hand_l).y);
      bare.dispose();
      const upper = lean('l', 'upperarm', 'lowerarm'), fore = lean('l', 'lowerarm', 'hand');
      assert.ok(upper > .15 && fore > -.05 && fore < Math.max(free, .8 * upper), 'forearm leans ' + fore + ' under ' + upper + ', bare ' + free);
      assert.ok(Math.abs(lean('r', 'upperarm', 'lowerarm') - upper) < .035);
      const rest = at(bones.hand_l).sub(at(bones.pelvis));
      for (const spine of [{ lean: 30 }, { lean: -20 }, { side: 25 }, { side: -25 }, { twist: 35 }]) {
        h.setPose({ joints: { spine } });
        assert.ok(!check(), JSON.stringify(spine) + ' puts an arm through the clothes');
      }
      // The arm on the outside of a bend swings on with it and never jumps.
      let last;
      for (let side = 14; side <= 30; side++) {
        h.setPose({ joints: { spine: { side } } });
        const now = lean('r', 'lowerarm', 'hand');
        assert.ok(!(Math.abs(now - last) > .015), 'the forearm jumps by ' + (now - last) + ' at ' + side + ' degrees');
        last = now;
      }
      // Chair transfers end in the same hang.
      h.setPose({});
      const plan = planSitToStand({ skeleton });
      evaluateSitToStandPose(skeleton, plan, plan.duration);
      helpers();
      assert.ok(!check(), 'crossing after standing up');
      assert.ok(at(bones.hand_l).sub(at(bones.pelvis)).distanceTo(rest) < .04, 'hand moved ' + at(bones.hand_l).sub(at(bones.pelvis)).distanceTo(rest));
    });
    test(file + ' ' + build + ' clears ' + wardrobe.join(' and '), () => {
      const h = assembleHuman(base, { build, wardrobe, level: 'live' });
      release(h);
      assert.ok(!surfaces(h, 1)(), 'coarse mesh crossing');
      checkMotion(h);
    });
  }
  test(file + ' settles a pleated skirt against the hand beside it', () => {
    const h = assembleHuman(base, { build: 'soft', wardrobe: ['oxford_shirt', 'pleated_skirt'] });
    release(h);
    const motion = createGarmentMotion(h);
    h.setPose({ joints: { hip_l: { raise: 32 }, knee_l: { flex: 22 }, hip_r: { raise: -18 }, knee_r: { flex: 14 } } });
    motion.settle();
    const hit = surfaces(h)();
    assert.ok(!hit, hit && hit.meshA.material.name + ' crosses ' + hit.meshB.material.name);
  });
}

// The crossing checks above leave out the upper arm, because it rests against the
// side. This one says how deep it may lie there and how far it may stand off.
for (const [family, build, wardrobe, widest] of [['female', undefined, ['basic_top', 'jeans'], 12], ['male', 'soft', ['basic_top', 'jeans'], 13], ['male', 'soft', ['peacoat', 'trousers'], 18]]) {
  test(`the upper arm of a ${family} figure in a ${wardrobe[0]} rests against the side and hardly sinks in`, { skip: !folder && 'set HUMAN_BASES' }, async () => {
    const h = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { build, wardrobe, level: 'live' });
    release(h);
    const helpers = createHelperDriver(h), degrees = opening(h, 'l') * 180 / Math.PI;
    assert.ok(degrees < widest, `the arm stands ${degrees.toFixed(1)} degrees off`);
    const check = where => {
      const { hands, sleeves } = sinking(h, 0, { upper: true }), deep = 1000 * Math.max(hands, sleeves);
      assert.ok(deep < 5, `the arm lies ${deep.toFixed(1)} mm deep: ${where}`);
    };
    check('standing');
    for (const side of [-25, 25]) {
      h.setPose({ joints: { spine: { side } } });
      check('leaning ' + side + ' degrees to the side');
    }
    h.setPose({});
    const plan = planFootsteps({ skeleton: h.skeleton, targetPos: { x: 0, z: 5 }, speed: 1.35 }), from = plan.steps[4].land, stride = plan.steps[6].land - from;
    for (const share of [0, .3, .6]) {
      evaluateLocomotionPose(h.skeleton, plan, from + share * stride);
      helpers();
      check('walking, ' + share + ' of a stride');
    }
  });
}
