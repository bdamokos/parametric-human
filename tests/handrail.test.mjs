import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { evaluateHandrail, evaluateLocomotionPose, groundStairs, planFootsteps, planHandrail } from 'parametric-human/solvers';
import { loadHuman } from 'parametric-human/node';
import { syntheticHuman } from './support/synthetic.mjs';

test('a rail needs a line, a grip and a hand', () => {
  const { skeleton } = assembleHuman(syntheticHuman());
  const route = planFootsteps({ legLength: .82, targetPos: { x: 0, z: 2 } }), points = [[.35, .9, 0], [.35, .9, 2]];
  assert.throws(() => planHandrail({ skeleton, route, points: [points[0]] }), TypeError);
  assert.throws(() => planHandrail({ skeleton, route }), /points/);
  assert.throws(() => planHandrail({ skeleton, route, points, radius: .1 }), RangeError);
  assert.throws(() => planHandrail({ skeleton, route, points, side: 'both' }), RangeError);
  assert.throws(() => planHandrail({ skeleton, route, points, grip: 'tight' }), RangeError);
});

const folder = process.env.HUMAN_BASES;
for (const base of ['female', 'male']) {
  const file = folder && join(folder, base + '_base.glb');
  if (!file || !existsSync(file)) continue;
  test(base + ': the hand holds the rail still, wraps it, never passes through it and gives the arm back', async t => {
    const human = assembleHuman(await loadHuman(file), { wardrobe: [] });
    t.after(() => human.dispose());
    const { skeleton } = human, bone = n => skeleton.getBoneByName(n), place = n => bone(n).getWorldPosition(new Vector3());
    const pose = () => skeleton.bones.map(b => b.quaternion.toArray()).flat();
    const same = (a, b) => a.every((x, i) => Math.abs(x - b[i]) < 1e-6);
    // One climbs with the right hand, the other descends with the left.
    for (const [rise, x] of [base === 'female' ? [.17, -.36] : [-.17, .36]]) {
      const route = planFootsteps({ skeleton, targetPos: { x: 0, z: 4 }, seed: 2, ground: groundStairs({ rise, run: .29, count: 5, start: 1 }) });
      const end = 2.16 + (rise < 0 ? .29 : 0), top = .9 + 5 * rise;
      const line = [[x, .9, .65], [x, .9 + Math.max(0, rise), 1], [x, top, end], [x, top, end + .4]].map(p => new Vector3(...p));
      const rail = planHandrail({ skeleton, route, points: line, grip: 'hold' }), k = rail.key, holds = new Map();
      assert.equal(rail.side, x > 0 ? 'left' : 'right');
      assert.ok(rail.holds.length >= 3);
      const fromRail = p => Math.min(...line.slice(1).map((b, i) => {
        const d = b.clone().sub(line[i]), u = Math.min(1, Math.max(0, p.clone().sub(line[i]).dot(d) / d.lengthSq()));
        return p.distanceTo(line[i].clone().addScaledVector(d, u));
      }));
      let before, speed = 0, bent, snap = 0;
      const bones = ['thumb', 'index', 'middle', 'ring', 'pinky'].map(f => [f + '_02_' + k, f + '_03_' + k]);
      for (let s = 0; s < route.duration; s += 1 / 30) {
        evaluateLocomotionPose(skeleton, route, s);
        const plain = pose(), r = evaluateHandrail(skeleton, rail, s), hand = place('hand_' + k);
        if (!r.weight) assert.ok(same(plain, pose()));
        if (r.hold !== null) {
          const first = holds.get(r.hold) ?? hand;
          holds.set(r.hold, first);
          assert.ok(hand.distanceTo(first) < .001 && r.miss < .001, `the hand slides ${hand.distanceTo(first)} and misses ${r.miss} at ${s}`);
          // Joints lie outside the rail, a finger's thickness from its surface. The
          // grip closes in the first moments of a hold and loosens in the last.
          const { from, until } = rail.holds[r.hold], closed = s > from + .35 && s < until - .15;
          for (const f of ['index_02_', 'index_03_', 'middle_02_', 'middle_03_']) {
            const gap = fromRail(place(f + k)) - rail.radius;
            assert.ok(gap > .005 && gap < (closed ? .03 : .065), f + k + ' is ' + gap + ' m off the rail at ' + s);
          }
        }
        // Reaching, moving on and letting go, no finger passes through the rail.
        else if (r.weight) for (const [a, b] of bones) for (const u of [0, .5, 1]) {
          const gap = fromRail(place(a).lerp(place(b), u));
          assert.ok(gap > rail.radius, b + ' goes ' + (rail.radius - gap) + ' m into the rail at ' + s);
        }
        if (before) speed = Math.max(speed, hand.distanceTo(before) * 30);
        before = hand;
        const curl = bone('middle_02_' + k).quaternion.clone();
        if (bent) snap = Math.max(snap, bent.angleTo(curl) * 30 * 180 / Math.PI);
        bent = curl;
      }
      assert.ok(snap < 400, 'the fingers snap at ' + snap + ' degrees a second');
      assert.equal(holds.size, rail.holds.length);
      // The hand moves on while both feet are down, and over one leg only for a
      // moment at either end of that.
      for (const { from, move } of rail.holds.slice(1)) {
        const alone = route.steps.reduce((sum, step) => sum + Math.max(0, Math.min(from, step.land) - Math.max(from - move, step.lift)), 0);
        assert.ok(alone < .3, 'the hand is away for ' + alone + ' s over one leg');
      }
      assert.ok(speed < 3.5, 'the hand moves at ' + speed + ' m/s');
      // A loose hand touches down once and runs along with the body.
      const loose = planHandrail({ skeleton, route, points: line, grip: 'slide' }), [touch] = loose.holds;
      assert.equal(loose.holds.length, 1);
      // It lets go where the rail ends and not where the wrist runs out.
      evaluateLocomotionPose(skeleton, route, touch.until);
      assert.ok(place('upperarm_' + k).z > line.at(-1).z - .3, 'the hand lets go at ' + place('upperarm_' + k).z);
      before = null;
      for (let s = touch.from; s < touch.until; s += 1 / 30) {
        evaluateLocomotionPose(skeleton, route, s);
        const { hold, miss } = evaluateHandrail(skeleton, loose, s), hand = place('hand_' + k);
        assert.ok(hold === 0 && miss < .001, 'the hand misses the rail by ' + miss + ' at ' + s);
        for (const [a, b] of bones) for (const u of [0, .5, 1]) assert.ok(fromRail(place(a).lerp(place(b), u)) > rail.radius, b + ' is inside the rail at ' + s);
        if (before) assert.ok(hand.distanceTo(before) * 30 < 1.8, 'the hand darts at ' + hand.distanceTo(before) * 30 + ' m/s at ' + s);
        before = hand;
      }
      const far = line.map(p => p.clone().setX(3 * p.x));
      assert.equal(planHandrail({ skeleton, route, points: far }).holds.length, 0);
      // A rail at the wrong height is refused and not held with an arm through it.
      const raised = by => planHandrail({ skeleton, route, points: line.map(p => p.clone().setY(p.y + by)) });
      assert.throws(() => raised(rise > 0 ? .25 : .6), /lower rail/);
      assert.throws(() => raised(-.4), /can reach/);
      // The far hand does not reach across the body.
      assert.equal(planHandrail({ skeleton, route, points: line, side: x > 0 ? 'right' : 'left' }).holds.length, 0);
    }
  });
}
