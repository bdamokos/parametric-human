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
  assert.throws(() => planHandrail({ skeleton, route, points, variability: 9 }), RangeError);
});

test('up two steps the hand holds once and leaves the rail from rest', () => {
  const { skeleton } = assembleHuman(syntheticHuman()), end = 1.29;
  const route = planFootsteps({ skeleton, targetPos: { x: 0, z: end + 1.6 }, seed: 1, ground: groundStairs({ rise: .17, run: .29, count: 2, start: 1 }) });
  const rail = planHandrail({ skeleton, route, points: [[-.36, .9, .65], [-.36, 1.07, 1], [-.36, 1.24, end], [-.36, 1.24, end + .4]] });
  assert.equal(rail.holds.length, 1);
  const [{ until }] = rail.holds, place = t => {
    evaluateLocomotionPose(skeleton, route, t);
    evaluateHandrail(skeleton, rail, t);
    return skeleton.getBoneByName('hand_' + rail.key).getWorldPosition(new Vector3());
  };
  // A hand that held still and took on the speed of the body at once started at 0.6 m/s.
  const speed = place(until + .005).distanceTo(place(until)) / .005;
  assert.ok(speed < .1, 'the hand starts at ' + speed + ' m/s');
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
    // She climbs with the right hand. He descends with the left, sure of foot and with a weak leg.
    for (const [rise, x, walker] of base === 'female' ? [[.17, -.36]] : [[-.17, .36], [-.17, .36, { age: 80, weaker: { side: 'left', strength: .4 } }]]) {
      const route = planFootsteps({ skeleton, targetPos: { x: 0, z: 4 }, seed: 2, walker, ground: groundStairs({ rise, run: .29, count: 5, start: 1 }) });
      const end = 2.16 + (rise < 0 ? .29 : 0), top = .9 + 5 * rise;
      const line = [[x, .9, .65], [x, .9 + Math.max(0, rise), 1], [x, top, end], [x, top, end + .4]].map(p => new Vector3(...p));
      const rail = planHandrail({ skeleton, route, points: line, grip: rise > 0 ? undefined : 'hold' }), k = rail.key, holds = new Map(), closed = new Map();
      assert.equal(rail.side, x > 0 ? 'left' : 'right');
      assert.ok(rail.holds.length >= (rise > 0 ? 2 : 3));
      const fromRail = p => Math.min(...line.slice(1).map((b, i) => {
        const d = b.clone().sub(line[i]), u = Math.min(1, Math.max(0, p.clone().sub(line[i]).dot(d) / d.lengthSq()));
        return p.distanceTo(line[i].clone().addScaledVector(d, u));
      }));
      const [upper, lower] = ['upperarm_' + k, 'lowerarm_' + k];
      let before, speed = 0, bent, snap = 0, back = 0, off = 0, wide = 0, low = Infinity, tight = Infinity;
      const bones = ['thumb', 'index', 'middle', 'ring', 'pinky'].map(f => [f + '_02_' + k, f + '_03_' + k]);
      for (let s = 0; s < route.duration; s += 1 / 30) {
        evaluateLocomotionPose(skeleton, route, s);
        const plain = pose(), r = evaluateHandrail(skeleton, rail, s), hand = place('hand_' + k);
        if (!r.weight) assert.ok(same(plain, pose()));
        if (r.hold !== null) {
          const first = holds.get(r.hold) ?? hand;
          holds.set(r.hold, first);
          assert.ok(hand.distanceTo(first) < .001 && r.miss < .001, `the hand slides ${hand.distanceTo(first)} and misses ${r.miss} at ${s}`);
          // The middle joint, the last one and the tip of each finger lie outside
          // the rail. In a closed hand they are a finger's thickness from it.
          let widest = 0;
          for (const [name, end] of bones.slice(1)) for (const p of [place(name), place(end), bone(end).localToWorld(bone(end).position.clone().multiplyScalar(.8))]) {
            const gap = fromRail(p) - rail.radius;
            assert.ok(gap > .005, name + ' is ' + gap + ' m off the rail at ' + s);
            widest = Math.max(widest, gap);
          }
          tight = Math.min(tight, widest);
          if (widest < .022) closed.set(r.hold, (closed.get(r.hold) ?? 0) + 1);
        }
        // Reaching, moving on and letting go, no finger passes through the rail.
        else if (r.weight) for (const [a, b] of bones) for (const u of [0, .5, 1]) {
          const gap = fromRail(place(a).lerp(place(b), u));
          assert.ok(gap > rail.radius, b + ' goes ' + (rail.radius - gap) + ' m into the rail at ' + s);
        }
        // Backwards and outwards from hanging down.
        const arm = place(lower).sub(place(upper)).normalize(), behind = Math.atan2(-arm.z, -arm.y) * 180 / Math.PI;
        if (r.weight && s > rail.holds.at(-1).until) off = Math.max(off, behind);
        if (r.weight === 1) {
          back = Math.max(back, behind);
          wide = Math.max(wide, Math.asin(arm.x * Math.sign(x)) * 180 / Math.PI);
          // Half way to the next hold the wrist is well above the line between the two.
          const next = rail.holds.find(h => Math.abs(h.from - h.move / 2 - s) <= 1 / 60 && h !== rail.holds[0]);
          if (next) low = Math.min(low, fromRail(hand));
        }
        if (before) speed = Math.max(speed, hand.distanceTo(before) * 30);
        before = hand;
        const curl = bone('middle_02_' + k).quaternion.clone();
        if (bent) snap = Math.max(snap, bent.angleTo(curl) * 30 * 180 / Math.PI);
        bent = curl;
      }
      assert.ok(snap < 400, 'the fingers snap at ' + snap + ' degrees a second');
      assert.equal(holds.size, rail.holds.length);
      // Every hold lasts long enough to be seen, with all four fingers round the rail.
      for (const [i, { from, until }] of rail.holds.entries()) assert.ok(until - from > .25 && closed.get(i) >= 4, `hold ${i} lasts ${until - from} s, closed for ${closed.get(i)} frames, at best ${tight} m from the rail`);
      for (const { from, move } of rail.holds.slice(1)) {
        const alone = route.steps.reduce((sum, step) => sum + Math.max(0, Math.min(from, step.land) - Math.max(from - move, step.lift)), 0);
        // Someone who needs the rail is back on it before long.
        assert.ok(alone < (walker ? .3 : .5), 'the hand is away for ' + alone + ' s over one leg');
      }
      assert.ok(speed < 3.5, 'the hand moves at ' + speed + ' m/s');
      // The elbow does not flap: it stays close to the body and never goes far behind it.
      if (rise > 0) {
        assert.ok(back < 62 && wide < 26, `the upper arm goes ${back} degrees back and ${wide} out`);
        assert.ok(off < 52, `the upper arm goes ${off} degrees back as the hand lets go`);
        assert.ok(low > rail.radius + .05, 'the hand moves on ' + low + ' m from the middle of the rail');
        for (const { move } of rail.holds.slice(1)) assert.ok(move >= .5 && move < .8, 'the hand moves on in ' + move + ' s');
      }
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
