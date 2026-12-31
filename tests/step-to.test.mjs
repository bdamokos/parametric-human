// Stairs with both feet on every step. The faults to catch: a step that only
// one foot touches, a lead that changes on the way, two low steps taken at once,
// a foot through a riser, and a jump in the legs where the feet come together.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { evaluateLocomotionPose, groundSlope, groundStairs, planFootsteps, planHandrail } from 'parametric-human/solvers';
import { carriedLoad } from 'parametric-human/solvers/carrying';
import { railUse } from '../src/solvers/handrail-habits.mjs';
import { soleGap } from './support/soles.mjs';

const folder = process.env.HUMAN_BASES, needs = { skip: !folder && 'set HUMAN_BASES' };

// Read the steps as they were planned, without asking the plan what it calls them.
function check({ steps }, { rise, count, lead }, what) {
  const level = foot => Math.round(foot.rest.height / rise), seen = { left: new Set([0]), right: new Set([0]) };
  let edges = 0;
  for (const { side, to, support } of steps) {
    seen[side].add(level(to));
    if (level(to) === level(support)) continue;
    edges++;
    assert.equal(side, lead, `${what}: the ${side} foot takes edge ${edges}`);
    assert.equal(level(to) - level(support), 1, `${what}: ${level(to) - level(support)} edges at once`);
    // A man's shoe goes down a tread of 25 cm with .57 of it on the step, one foot a step too.
    assert.ok(to.rest.support > .55, `${what}: ${to.rest.support} of the sole rests`);
  }
  assert.equal(edges, count, what);
  for (const side of ['left', 'right']) assert.equal(seen[side].size, count + 1, `${what}: the ${side} foot stands on ${seen[side].size - 1} of ${count} steps`);
}

test('both feet stand on every step and the same foot leads, for anybody on any stairs', () => {
  const people = [
    ['adult', { legLength: .82 }], ['tall', { legLength: .94 }], ['old', { legLength: .78, walker: { age: 82, balance: .6 } }],
    ['under a pack', { legLength: .86, carrying: carriedLoad({ as: 'backpack', share: .3 }) }], ['tired', { legLength: .82, mood: 'tired' }],
    ['small child', { legLength: .42, profile: 'child' }], ['child', { legLength: .55, profile: 'child' }],
  ];
  let k = 0;
  for (const [name, person] of people) for (const [rise, run] of [[.17, .29], [.2, .25], [.08, .36], [.12, .6], [.15, 1.1]]) for (const sign of [1, -1]) {
    const count = [5, 1, 3][k % 3], start = [1, .15, .5, 1.13][k % 4], lead = k % 2 ? 'left' : 'right', beyond = k % 5 < 2 ? .25 : .8;
    const plan = planFootsteps({ ...person, seed: k++, targetPos: { x: 0, z: start + run * (count - 1) + beyond }, ground: groundStairs({ rise: sign * rise, run, count, start }), stairs: { pattern: 'step-to', lead } });
    check(plan, { rise: sign * rise, count, lead }, `${name}, ${count} of ${sign * rise} by ${run} from ${start}, seed ${k - 1}`);
  }
});

test('the lead goes over the top and follows a weaker leg unless it is given', () => {
  const hill = (_, z) => .17 * Math.max(0, Math.min(4, Math.floor((z - 1) / .3) + 1, 4 - Math.floor((z - 3.4) / .3) - 1));
  const leads = options => {
    const { steps } = planFootsteps({ legLength: .82, targetPos: { x: 0, z: 6 }, ground: hill, stairs: 'step-to', ...options });
    const edges = steps.filter(({ to, support }) => Math.abs(to.rest.height - support.rest.height) > .1);
    assert.equal(edges.length, 8);
    return [1, -1].map(way => [...new Set(edges.filter(({ to, support }) => way * (to.rest.height - support.rest.height) > 0).map(step => step.side))].join());
  };
  const walker = { weaker: { side: 'right', strength: .5 } };
  assert.deepEqual(leads({}), ['right', 'right']);
  assert.deepEqual(leads({ stairs: { pattern: 'step-to', lead: 'left' } }), ['left', 'left']);
  assert.deepEqual(leads({ walker }), ['left', 'right']);
  assert.deepEqual(leads({ walker, stairs: { pattern: 'step-to', lead: 'right' } }), ['right', 'right']);
});

test('it takes longer than one foot a step and changes nothing where there is no step', () => {
  const plan = (ground, stairs) => planFootsteps({ legLength: .82, targetPos: { x: 0, z: 4 }, seed: 3, ground, stairs });
  const flight = groundStairs({ rise: .17, run: .29, count: 6 });
  assert.ok(plan(flight, 'step-to').duration > plan(flight).duration + 2);
  for (const ground of [undefined, () => 0, groundSlope({ pitch: 9, start: 1, length: 2 })]) {
    const [asked, usual] = ['step-to', undefined].map(stairs => plan(ground, stairs).steps.map(({ side, to, lift, land }) => [side, to.position.x, to.position.z, lift, land]));
    assert.deepEqual(asked, usual);
  }
  for (const stairs of ['both', 'step-over', null, { lead: 'left' }, { pattern: 'step-to', lead: 'both' }]) assert.throws(() => plan(flight, stairs), RangeError);
  assert.throws(() => plan(flight, { pattern: 'step-to', foot: 'left' }), /foot in stairs/);
  // Whoever brings the feet together also wants the rail, whatever the seed says.
  for (let seed = 0; seed < 50; seed++) assert.equal(railUse(plan(flight, 'step-to'), 'auto', seed), 'hold');
});

for (const family of ['female', 'male']) test(family + ' brings the feet together without a jump and clear of the risers, with a hand on the rail', needs, async t => {
  const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { wardrobe: ['oxford_shoes'] }), { skeleton } = human;
  t.after(() => human.dispose());
  const at = name => skeleton.getBoneByName(name).getWorldPosition(new Vector3()), joints = ['calf_l', 'calf_r', 'foot_l', 'foot_r'];
  for (const [rise, run, lead] of [[.17, .29, 'left'], [-.17, .29, 'right'], [.2, .25, 'right'], [-.2, .25, 'left'], [.12, .36, 'left']]) {
    const what = `${family} ${rise} by ${run}`, count = 4, ground = groundStairs({ rise, run, count, start: 1 });
    const plan = planFootsteps({ skeleton, targetPos: { x: 0, z: 1 + run * 3 + .8 }, seed: 2, ground, armSwing: false, stairs: { pattern: 'step-to', lead } });
    check(plan, { rise, count, lead }, what);
    const past = [];
    for (let i = 0; i <= Math.ceil(plan.duration * 60); i++) {
      const time = Math.min(plan.duration, i / 60), { feet } = evaluateLocomotionPose(skeleton, plan, time);
      for (const side of ['left', 'right']) {
        const gap = soleGap(human, side, feet[side], plan.ground);
        assert.ok(gap > -.002, `${what}: ${side} shoe ${(-1000 * gap).toFixed(1)} mm in the stairs at ${time.toFixed(2)} s`);
      }
      const now = joints.map(at);
      if (past.length === 2) now.forEach((p, j) => {
        const jump = 1000 * p.clone().add(past[0][j]).addScaledVector(past[1][j], -2).length();
        assert.ok(jump < 25, `${what}: ${joints[j]} jumps ${jump.toFixed(1)} mm at ${time.toFixed(2)} s`);
      });
      past.push(now);
      if (past.length > 2) past.shift();
    }
    if (Math.abs(rise) !== .17) continue;
    const y = z => .9 + rise * Math.max(0, Math.min(count, (z - 1) / run + 1)), points = [.55, 1 - run, 1 + 3 * run, 1 + 3 * run + .4].map(z => [.42, y(z), z]);
    const rail = planHandrail({ skeleton, route: plan, points, rail: 'auto', seed: 1 }), flight = plan.steps.filter(({ to, support }) => Math.abs(to.rest.height - support.rest.height) > .1);
    assert.equal(rail.use, 'hold');
    for (const step of flight) assert.ok(rail.holds.some(({ touch, until }) => touch < step.land && until > step.lift), `${what}: no hand on the rail at ${step.lift.toFixed(2)} s`);
  }
});
