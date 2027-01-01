// Ordinary ways to sit: soles on the floor, a trunk that carries itself, and
// hands that lie on the lap, on each other or on an armrest.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createIdleLife, planSitting } from 'parametric-human/solvers';
import { syntheticHuman } from './support/synthetic.mjs';

const at = (human, name) => human.bones[name].getWorldPosition(new Vector3()), turned = (human, name) => human.bones[name].getWorldQuaternion(new Quaternion());
const show = (human, pose) => (human.setPose(pose), human.root.updateMatrixWorld(true));
const middle = (human, name) => at(human, name + '_l').lerp(at(human, name + '_r'), .5);
const human = assembleHuman(syntheticHuman());
const plans = Array.from({ length: 24 }, (_, seed) => planSitting(human, { seed, hands: 'thighs' }));

// Over trousers and under a top nobody heard that the clothes lay as on two legs side by side.
test('crossing the legs without seated folds warns once for each dressed figure', t => {
  const warn = t.mock.method(console, 'warn', () => {});
  const base = syntheticHuman();
  const calls = (wardrobe, ways = [{ legs: 'knee_over_knee', cross: 'left' }]) => {
    const human = assembleHuman(base, { level: 'crowd', wardrobe }), before = warn.mock.callCount();
    try { for (const way of ways) planSitting(human, { seat: .45, ...way }); }
    finally { human.dispose(); }
    return warn.mock.callCount() - before;
  };

  const twice = [{ legs: 'knee_over_knee', cross: 'left' }, { legs: 'knee_over_knee', cross: 'right' }];
  assert.equal(calls(['breton', 'chinos', 'court_sneaker'], twice), 1);
  assert.equal(calls(['breton', 'chinos'], [{ legs: 'ankle_over_knee' }]), 1);
  for (const wardrobe of [['breton', 'pencil_skirt'], ['shirt_dress']]) assert.equal(calls(wardrobe), 1, wardrobe.join());
  assert.equal(calls(['breton', 'chinos'], [{ legs: 'ankles' }]), 0);
  assert.equal(calls(['court_sneaker']), 0);
  for (const { arguments: [text] } of warn.mock.calls) assert.match(text, /enableSeatedFolds\(\).*parametric-human\/wardrobe\/seated-folds/);
});

test('everybody sits in a way of their own, with no two hands alike', () => {
  assert.deepEqual(planSitting(human, { seed: 7, hands: 'thighs' }), plans[7]);
  assert.equal(new Set(plans.map(p => JSON.stringify(p.pose.joints))).size, plans.length);
  assert.ok(new Set(plans.map(p => p.legs)).size > 2);
  for (const { pose: { handRest: { left, right } } } of plans) assert.notDeepEqual(left, right);
});

test('soles lie flat on the floor, whatever the seat', () => {
  show(human, { surfaceY: 0 });
  const rest = ['foot_l', 'foot_r'].map(name => ({ y: at(human, name).y, up: new Vector3(0, 1, 0).applyQuaternion(turned(human, name).invert()) }));
  const check = (pose, label) => {
    show(human, pose);
    ['foot_l', 'foot_r'].forEach((name, i) => {
      const off = at(human, name).y - rest[i].y, lean = rest[i].up.clone().applyQuaternion(turned(human, name)).angleTo(new Vector3(0, 1, 0));
      assert.ok(Math.abs(off) < .008 && lean < .03, `${label} ${name}: ${1000 * off} mm off the floor, ${lean} rad tilted`);
    });
  };
  plans.slice(0, 6).forEach(({ pose }, seed) => check(pose, 'seed ' + seed));
  for (const seat of [.38, .47]) check(planSitting(human, { seed: 3, hands: 'thighs', seat, root: { yaw: 1 } }).pose, `seat ${seat}`);
  // On a seat that is too high the heels come up and the thighs stay a lap.
  show(human, planSitting(human, { seed: 3, hands: 'thighs', seat: .56 }).pose);
  const fall = middle(human, 'thigh').sub(middle(human, 'calf')), rise = at(human, 'foot_l').y - rest[0].y;
  assert.ok(rise > .01 && fall.y / fall.length() < .5, `the thighs drop by ${fall.y} m, the ankles rise by ${rise} m`);
});

test('nobody leans back without a backrest', () => {
  const lean = pose => (show(human, pose), middle(human, 'upperarm').z - middle(human, 'thigh').z);
  plans.forEach(({ pose }, seed) => assert.ok(lean(pose) > -.01, `seed ${seed} leans back by ${-1000 * lean(pose)} mm`));
  assert.ok(lean(planSitting(human, { seed: 3, hands: 'thighs', backrest: { lean: 12, behind: .2 } }).pose) < -.05);
});

test('nonsense is refused', () => {
  assert.throws(() => planSitting(human, { hands: 'juggling' }), /Expected .*between/);
  assert.throws(() => planSitting(human, { legs: 'plaited' }), /Expected .*tucked/);
  assert.throws(() => planSitting(human, { hands: 'armrests' }), /Expected armrests/);
  assert.throws(() => planSitting(human, { seat: 45 }), /seat height/);
  assert.throws(() => planSitting(human, { backrest: 10 }), /\{ lean, behind \}/);
  assert.throws(() => human.setPose({ seat: true, handRest: { left: { along: .5, on: 'left' } } }), /other hand/);
  assert.throws(() => human.setPose({ seat: true, handRest: { left: { upon: 'right' } } }), /Use along/);
});

const bases = process.env.HUMAN_BASES;
if (!bases) test('one hand lies on the other', { skip: 'set HUMAN_BASES to a folder of generated bases' }, () => {});
else test('one hand lies on the other and on an armrest, and a breath leaves them there', async t => {
  const human = assembleHuman(await loadHuman(join(bases, 'male_base.glb')), { level: 'crowd', wardrobe: ['basic_top', 'jeans', 'court_sneaker'] });
  t.after(() => human.dispose());
  for (const seed of [1, 2, 3]) {
    const { pose } = planSitting(human, { seed, hands: 'lap' }), over = pose.handRest.left.on ? 'l' : 'r', under = over === 'l' ? 'r' : 'l', idle = createIdleLife({ seed });
    const places = [0, 3, 6].map(s => {
      show(human, idle.sample(s, { pose }).pose);
      return human.bones['hand_' + under].worldToLocal(at(human, 'middle_01_' + over));
    });
    const back = at(human, 'hand_' + under).lerp(at(human, 'middle_01_' + under), .5), palm = at(human, 'hand_' + over).lerp(at(human, 'middle_01_' + over), .6), up = palm.y - back.y;
    assert.ok(up > .015 && up < .07 && palm.setY(back.y).distanceTo(back) < .07, `seed ${seed}: the upper hand is ${1000 * up} mm higher and ${1000 * palm.distanceTo(back)} mm away`);
    for (const p of places) assert.ok(p.distanceTo(places[0]) < .004, `seed ${seed} slides ${1000 * p.distanceTo(places[0])} mm`);
  }
  show(human, planSitting(human, { seed: 1, hands: 'between' }).pose);
  const [left, right] = ['l', 'r'].map(s => at(human, 'hand_' + s).lerp(at(human, 'middle_01_' + s), .8)), knees = [at(human, 'calf_r').x, at(human, 'calf_l').x], label = [left, right].map(p => p.toArray()).join(' and ');
  assert.ok(left.distanceTo(right) < .09 && [left, right].every(p => p.x > knees[0] && p.x < knees[1] && p.y < at(human, 'lowerarm_l').y - .1), 'the hands do not meet between the knees: ' + label);
  const rail = [.27, .67, .2];
  show(human, planSitting(human, { seed: 2, armrests: { left: rail }, hands: 'armrests' }).pose);
  const palm = at(human, 'hand_l').lerp(at(human, 'middle_01_l'), .7);
  assert.ok(Math.abs(palm.x - rail[0]) < .03 && palm.y - rail[1] > .01 && palm.y - rail[1] < .05, 'the hand misses the armrest: ' + palm.toArray());
});

if (!bases) test('shoes stand on the floor', { skip: 'set HUMAN_BASES to a folder of generated bases' }, () => {});
else test('shoes stand on the floor, neither above it nor in it', async t => {
  const p = new Vector3();
  for (const [sex, shape, shoe, way] of [['female', { morphs: { weight: .9 } }, 'derby'], ['male', { morphs: { weight: -.6 }, heightScale: .94 }, 'court_sneaker'], ['male', { morphs: { weight: .9 } }, 'derby', { hands: 'clasp', legs: 'ankles' }]]) {
    const human = assembleHuman(await loadHuman(join(bases, sex + '_base.glb')), { ...shape, level: 'crowd', wardrobe: ['basic_top', 'jeans', shoe] });
    t.after(() => human.dispose());
    for (let seed = 0; seed < 6; seed++) {
      const seat = [.42, .45, .48][seed % 3], { pose, legs } = planSitting(human, { seed, seat, root: { yaw: .4 * seed }, ...seed % 2 && { backrest: { lean: 9, behind: .18 } }, ...way });
      show(human, pose);
      for (const side of ['l', 'r']) {
        const mine = human.skeleton.bones.map(({ name }) => name === 'foot_' + side || name === 'ball_' + side);
        let low = Infinity;
        for (const mesh of human.lod[0]) if (mesh.isSkinnedMesh) {
          const { index, attributes: { skinIndex, skinWeight } } = mesh.geometry;
          for (const i of new Set(index.array)) if ([0, 1, 2, 3].reduce((sum, k) => sum + mine[skinIndex.getComponent(i, k)] * skinWeight.getComponent(i, k), 0) > .5) low = Math.min(low, mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).y);
        }
        assert.ok(Math.abs(low) < .0025, `${sex} seed ${seed}, ${legs} on ${seat} m: foot_${side} is ${1000 * low} mm off the floor`);
      }
    }
  }
});

if (!bases) test('people lean on a backrest', { skip: 'set HUMAN_BASES to a folder of generated bases' }, () => {});
else test('people lean on a backrest without sinking into it, and cross their ankles clear of each other', async t => {
  const slope = Math.tan(8 * Math.PI / 180), backrest = { lean: 8, behind: .17 };
  for (const [sex, shape, top] of [['female', {}, 'basic_top'], ['male', { build: 'broad', morphs: { weight: .95 } }, 'hoodie']]) {
    const human = assembleHuman(await loadHuman(join(bases, sex + '_base.glb')), { ...shape, level: 'crowd', wardrobe: [top, 'jeans', 'court_sneaker'] });
    t.after(() => human.dispose());
    const p = new Vector3(), gaps = [1, 2, 3, 4, 5, 6].map(seed => {
      show(human, planSitting(human, { seed, hands: 'thighs', legs: 'ankles', backrest }).pose);
      const apart = Math.min(...[.6, .8, 1].flatMap(u => [.6, .8, 1].map(w => at(human, 'calf_l').lerp(at(human, 'foot_l'), u).distanceTo(at(human, 'calf_r').lerp(at(human, 'foot_r'), w))))), cross = at(human, 'foot_r').x - at(human, 'foot_l').x;
      assert.ok(cross > .03 && apart > .08, `${sex} seed ${seed}: the ankles pass by ${1000 * cross} mm, the shanks are ${1000 * apart} mm apart`);
      let gap = Infinity;
      const trunk = human.skeleton.bones.map(bone => /^(pelvis|spine|thigh|clavicle|scapula)/.test(bone.name));
      human.root.traverse(mesh => {
        if (!mesh.isSkinnedMesh || !mesh.visible) return;
        const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
        for (let i = 0; i < position.count; i += 3) {
          if ([0, 1, 2, 3].reduce((sum, k) => sum + trunk[skinIndex.getComponent(i, k)] * skinWeight.getComponent(i, k), 0) < .5) continue;
          mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
          if (Math.abs(p.x) < .19 && p.y > .52 && p.y < 1.03) gap = Math.min(gap, p.z + .17 + (p.y - .45) * slope);
        }
      });
      return gap;
    });
    const told = `${sex}: the back is ${gaps.map(g => Math.round(1000 * g)).join(', ')} mm off the backrest`;
    assert.ok(gaps.every(gap => gap > -.005) && gaps.filter(gap => gap < .02).length > 3, told);
  }
});
