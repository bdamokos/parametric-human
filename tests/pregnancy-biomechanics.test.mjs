// A pregnant adult walks, stands, sits and gets up with the belly in mind, and
// turns up in a crowd only when asked for.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { samplePeople } from 'parametric-human/population';
import { appearanceOf } from 'parametric-human/population/bodies';
import { bodyCapsules, evaluateLocomotionPose, planFootsteps, planSitting, planStanding } from 'parametric-human/solvers';
import { planStance } from '../src/solvers/ways-to-stand.mjs';
import { evaluateSitToStandPose, planSitToStand } from 'parametric-human/solvers/sit-to-stand';
import { setStepRoom } from '../src/shared/step-room.mjs';
import { depth, halfWidth, measureOutline } from '../src/solvers/outline.mjs';
import { drawPregnancy, pregnancyShareAt } from '../src/population/pregnancy-data.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const make = (pregnancy, family = 'female', wardrobe) => assembleHuman(syntheticHuman({ family }), { pregnancy, ...wardrobe && { wardrobe } });
const flat = make(0), mid = make(24), term = make(38), man = make(34, 'male'), man0 = make(0, 'male');
const walk = (human, more) => planFootsteps({ skeleton: human.skeleton, targetPos: { x: 0, z: 4 }, variability: 0, ...more });
const step = plan => plan.steps[2];
const finite = value => assert.ok(!/null/.test(JSON.stringify(value, (k, v) => typeof v === 'number' ? (Number.isFinite(v) ? v : null) : v === null ? undefined : v)));

test('gait slows, widens, stays longer on both feet and twists less', () => {
  const softer = (less, more) => {
    const [p, q] = [step(less).gait, step(more).gait];
    assert.ok(q.transfer > p.transfer && q.pelvis < p.pelvis && q.thorax < p.thorax);
    assert.ok(more.steps.at(-1).end > less.steps.at(-1).end);
  };
  const [none, some, late] = [flat, mid, term].map(h => walk(h));
  softer(none, some);
  softer(some, late);
  softer(walk(man0), walk(man));
  // Where the two feet come to rest.
  const stance = (plan, i) => Math.abs(plan.steps.at(-1).to.position.x - plan.steps.at(-1).support.position.x);
  const start = plan => Math.abs(plan.steps[0].from.position.x - plan.steps[0].support.position.x);
  const stride = plan => Math.abs(plan.steps[2].to.position.x - plan.steps[2].support.position.x);
  // Standing: 27.7 cm in week 13 and 29.9 in week 36, Opala-Berdzik et al. 2015.
  for (const width of [stance, start]) assert.ok(width(late) > width(none) + .02, String(width(late) - width(none)));
  // Steps while walking: 1.0 cm wider in week 36 than without a pregnancy, McCrory
  // et al. 2014, and 1.2 cm wider in week 38 than in week 24, Gilleard 2013.
  const wider = stride(late) - stride(none);
  assert.ok(wider > .008 && wider < .016, String(wider));
  assert.deepEqual(walk(flat, { pregnancy: 0 }).steps.map(s => s.gait), none.steps.map(s => s.gait));
});

// Full thighs already keep the feet apart, and a belly once added nothing to that.
test('a belly widens the steps of somebody with full thighs as well', t => {
  const width = human => { const { to, support } = walk(human).steps[2]; return Math.abs(to.position.x - support.position.x); };
  t.after(() => { for (const human of [flat, term]) setStepRoom(human.skeleton, 0); });
  const slim = width(term) - width(flat);
  for (const human of [flat, term]) setStepRoom(human.skeleton, .046);
  const full = width(term) - width(flat);
  assert.ok(Math.abs(full - slim) < .001, `${full} against ${slim}`);
});

// McCrory et al. 2014: 4.6 cm at the hips without a pregnancy and 6.0 at its end.
// The legs once swung further late in pregnancy, up to 55 degrees instead of 42.
test('the body goes further from side to side and the legs swing no further', () => {
  const range = values => Math.max(...values) - Math.min(...values);
  const ways = human => [6.6, 7, 7.8].map(z => {
    human.setPose({});
    const plan = walk(human, { targetPos: { x: 0, z } }), [a, b] = [plan.steps[4].start, plan.steps[6].start], hips = [], thigh = [];
    for (let i = 0; i <= 60; i++) {
      evaluateLocomotionPose(human.skeleton, plan, a + (b - a) * i / 60);
      human.root.updateMatrixWorld(true);
      const [hip, knee] = ['thigh_l', 'calf_l'].map(name => human.bones[name].getWorldPosition(new Vector3()));
      hips.push(human.bones.pelvis.getWorldPosition(new Vector3()).x);
      thigh.push(Math.atan2(knee.z - hip.z, hip.y - knee.y) * 180 / Math.PI);
    }
    return { side: range(hips), swing: range(thigh) };
  });
  const [none, late] = [flat, term].map(ways);
  late.forEach(({ side, swing }, i) => {
    assert.ok(side > 1.2 * none[i].side && side < 1.4 * none[i].side, `side to side ${side / none[i].side} times as far`);
    assert.ok(swing < none[i].swing + 1, `the thigh swings through ${swing} degrees instead of ${none[i].swing}`);
  });
});

test('a careful walker keeps the gait of pregnancy', () => {
  const walker = { balance: .5 };
  const [p, q] = [flat, term].map(h => step(walk(h, { walker })).gait);
  assert.ok(q.transfer > p.transfer && q.pelvis < p.pelvis);
});

test('walking poses are the same in any order and do not jump', () => {
  const plan = walk(term), times = Array.from({ length: 121 }, (_, i) => i / 30);
  const read = t => (evaluateLocomotionPose(term.skeleton, plan, t), term.root.updateMatrixWorld(true), term.skeleton.bones.flatMap(b => b.getWorldPosition(new Vector3()).toArray()));
  const forward = times.map(read);
  forward.forEach(finite);
  assert.deepEqual(read(times[40]), forward[40]);
  for (let i = 1; i < forward.length; i++) for (let k = 0; k < forward[i].length; k++) assert.ok(Math.abs(forward[i][k] - forward[i - 1][k]) < .2);
});

test('standing is wider and the hands stay off the front of the belly', () => {
  for (let seed = 0; seed < 8; seed++) {
    const [a, b] = [flat, term].map(h => planStance(h.skeleton, { seed }));
    assert.ok(b.feet.left.x - b.feet.right.x > a.feet.left.x - a.feet.right.x + .025);
    assert.equal(b.head.yaw, a.head.yaw);
  }
  for (const seed of [1]) assert.ok(planStanding(term, { seed, uses: 2 }).ways.every(way => !['clasp', 'crossed'].includes(way?.use)));
});

test('sitting opens the knees, also in a skirt, and leaves the belly free', () => {
  const knees = (human, options) => {
    const { pose } = planSitting(human, options);
    human.setPose(pose);
    human.root.updateMatrixWorld(true);
    return Math.abs(human.bones.calf_l.getWorldPosition(new Vector3()).x - human.bones.calf_r.getWorldPosition(new Vector3()).x);
  };
  const skirt = h => Object.assign(Object.create(h), { recipe: { wardrobe: ['pencil_skirt'] } });
  for (let seed = 0; seed < 4; seed++) {
    const given = { seed, hands: 'thighs', legs: 'even' };
    assert.ok(knees(term, given) > knees(flat, given) + .02);
    assert.ok(knees(skirt(term), given) > knees(skirt(flat), given) + .04);
    const own = planSitting(term, { seed });
    assert.ok(!['ankles', 'together'].includes(own.legs) && !['between', 'crossed'].includes(own.hands), own.hands + ' ' + own.legs);
  }
});

test('getting up takes longer, leans less and stays smooth', () => {
  const peak = (human, direction) => {
    const plan = planSitToStand({ skeleton: human.skeleton, direction });
    let most = 0, last;
    for (let i = 0; i <= 60; i++) {
      const pose = evaluateSitToStandPose(human.skeleton, plan, plan.duration * i / 60);
      const now = [...pose.pelvis.toArray(), ...pose.hands.left.position.toArray(), ...pose.hands.right.position.toArray()];
      finite(now);
      if (last) assert.ok(Math.hypot(...now.map((v, k) => v - last[k])) < .25);
      last = now;
      most = Math.max(most, pose.trunkLean);
    }
    const t = .4 * plan.duration, a = evaluateSitToStandPose(human.skeleton, plan, t).pelvis.toArray();
    evaluateSitToStandPose(human.skeleton, plan, 0);
    assert.deepEqual(evaluateSitToStandPose(human.skeleton, plan, t).pelvis.toArray(), a);
    return { most, plan };
  };
  for (const direction of ['rise', 'sit']) {
    const a = peak(flat, direction), b = peak(term, direction);
    assert.ok(b.plan.duration > a.plan.duration * 1.1 && b.most < a.most * .85);
    assert.ok(b.plan.ankles.left.x - b.plan.ankles.right.x > a.plan.ankles.left.x - a.plan.ankles.right.x + .025);
    assert.equal(a.plan.pregnancy, undefined);
  }
});

const folder = process.env.HUMAN_BASES;
for (const [family, weeks] of [['female', 38], ['male', 34]]) test(`the outline of a pregnant ${family} figure is deeper and hardly wider`, { skip: !folder && 'set HUMAN_BASES' }, async () => {
  const base = await loadHuman(join(folder, family + '_base.glb'));
  const [a, b] = [0, weeks].map(pregnancy => {
    const human = assembleHuman(base, { pregnancy, level: 'crowd' });
    human.setPose({ surfaceY: 0 });
    const outline = measureOutline(human), waist = bodyCapsules(human).find(c => c.part === 'waist').radius;
    human.dispose();
    return { front: depth(outline).front, half: halfWidth(outline), waist };
  });
  assert.ok(b.front > a.front + .07, `${a.front} ${b.front}`);
  assert.ok(Math.abs(b.half - a.half) < .035, `${a.half} ${b.half}`);
  assert.ok(b.waist > a.waist);
});

test('nobody is pregnant in a crowd unless asked', () => {
  const options = { count: 300, seed: 3, age: [18, 95], children: .2 };
  const plain = samplePeople(options);
  assert.ok(plain.every(p => !('pregnancy' in p)));
  assert.deepEqual(samplePeople({ ...options, pregnancy: false }), plain);
  assert.deepEqual(samplePeople({ ...options, pregnancy: true }).map(({ pregnancy, ...rest }) => rest), plain);
});

test('a usual crowd has a few pregnant women, and no child, man or older woman', () => {
  const women = samplePeople({ count: 1000, seed: 2, sex: 'female', age: [18, 44], pregnancy: true }), some = women.filter(p => 'pregnancy' in p);
  assert.ok(some.length > 15 && some.length < 60, String(some.length));
  assert.ok(some.every(p => Number.isInteger(p.pregnancy) && p.pregnancy >= 6 && p.pregnancy <= 40));
  const all = samplePeople({ count: 600, seed: 4, children: .3, pregnancy: 1 });
  for (const p of all) assert.equal('pregnancy' in p, !p.child && p.sex === 'female' && p.age < 45, p.sex + p.age);
  const both = samplePeople({ count: 200, age: [18, 44], children: .3, pregnancy: { share: 1, includeMale: true } });
  assert.ok(both.some(p => p.sex === 'male' && p.pregnancy) && both.every(p => !p.child || !('pregnancy' in p)));
  assert.equal(pregnancyShareAt(17.9, 'female'), 0);
  assert.equal(pregnancyShareAt(45, 'female'), 0);
  assert.equal(pregnancyShareAt(30, 'male'), 0);
  assert.equal(drawPregnancy(30, 'female', () => 0), 6);
  for (const pregnancy of ['yes', null, []]) assert.throws(() => samplePeople({ pregnancy }), TypeError);
  for (const pregnancy of [-1, 2, NaN, { share: 3 }]) assert.throws(() => samplePeople({ pregnancy }), RangeError);
  assert.throws(() => samplePeople({ pregnancy: { males: true } }), TypeError);
  const [person] = some;
  assert.equal(appearanceOf(person).pregnancy, person.pregnancy);
  const { pregnancy, ...before } = person, { pregnancy: kept, ...look } = appearanceOf(person);
  assert.deepEqual(look, appearanceOf(before));
});

test('fitPerson fits the body from before and keeps the weeks', { skip: !folder && 'set HUMAN_BASES' }, async () => {
  const { fitPerson } = await import('parametric-human/population/bodies');
  const base = await loadHuman(join(folder, 'female_base.glb'));
  const [person] = samplePeople({ sex: 'female', age: 30, pregnancy: 1 }), { pregnancy, ...before } = person;
  const a = fitPerson(base, before, { steps: 1 }), b = fitPerson(base, person, { steps: 1 });
  assert.equal(b.recipe.pregnancy, pregnancy);
  const { pregnancy: weeks, ...rest } = b.recipe;
  assert.deepEqual(rest, a.recipe);
  assert.deepEqual(b.measured, a.measured);
});
