import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { Line3, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { samplePeople } from 'parametric-human/population';
import { evaluateHandrail, evaluateLocomotionPose, groundStairs, planFootsteps, planHandrail } from 'parametric-human/solvers';
import { loadHuman } from 'parametric-human/node';
import { railUse } from '../src/solvers/handrail-habits.mjs';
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
  for (const rail of ['sometimes', {}, null, { to: 1.5 }, { from: 0 }, { from: 2, to: 1 }])
    assert.throws(() => planHandrail({ skeleton, route, points, rail }), /rail|treads/);
});

test('seeded rail choices vary with age, direction and length and protect a weak leg', () => {
  const people = age => samplePeople({ age, count: 500, aids: false });
  const young = people(26), older = people(68);
  const choices = (group, rise, count) => {
    const route = planFootsteps({ legLength: .82, targetPos: { x: 0, z: 2 + count * .29 }, ground: groundStairs({ rise, run: .29, count, start: 1 }) });
    return group.map(({ id, walker }) => railUse({ steps: route.steps, walker }, 'auto', id));
  };
  const up = choices(young, .17, 9), down = choices(young, -.17, 9), using = list => list.filter(s => s !== 'off').length;
  assert.deepEqual(up, choices(young, .17, 9));
  for (const list of [up, down]) {
    assert.ok(list.includes('off') && list.includes('hold'));
    assert.ok(list.some(use => use.from > 1) && list.some(use => use.to < 9));
  }
  assert.ok(using(up) < using(down) && using(up) > using(choices(young, .17, 3)));
  assert.ok(using(choices(older, .17, 9)) > using(up));
  const steps = Array.from({ length: 9 }, () => ({ ledge: -.17, grade: -.58 }));
  for (const walker of [{ weaker: { side: 'left', strength: .5 } }, { age: 75 }, { balance: .6 }, { strength: 1 }]) {
    for (let seed = 0; seed < 100; seed++) assert.equal(railUse({ steps, walker }, 'auto', seed), 'hold');
    assert.deepEqual(railUse({ steps, walker }, { from: 4, to: 6 }, 0), { from: 4, to: 6 });
    assert.equal(railUse({ steps, walker }, 'off', 0), 'off');
  }
});

test('an existing request for a rail always uses it, sampling is opt-in', t => {
  const human = assembleHuman(syntheticHuman()), { skeleton } = human;
  t.after(() => human.dispose());
  const person = samplePeople({ count: 20, age: 30, aids: false });
  const ground = groundStairs({ rise: .17, run: .29, count: 2, start: 1 });
  const route = planFootsteps({ skeleton, targetPos: { x: 0, z: 3 }, walker: person[0].walker, ground });
  const { id } = person.find(p => railUse(route, 'auto', p.id) === 'off');
  const options = { skeleton, route, points: [[-.36, .9, .65], [-.36, 1.07, 1], [-.36, 1.24, 1.29], [-.36, 1.24, 1.69]], seed: id };
  const off = planHandrail({ ...options, rail: 'auto' });
  assert.equal(off.use, 'off');
  assert.equal(off.holds.length, 0);
  assert.equal(evaluateHandrail(skeleton, off, 1.5).weight, 0);
  const full = planHandrail(options);
  assert.ok(full.holds.length > 0);
  assert.deepEqual(planHandrail({ ...options, rail: 'hold' }).holds.map(h => h.from), full.holds.map(h => h.from));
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

test('a short fixed grip on descending treads survives the landing trim', t => {
  const human = assembleHuman(syntheticHuman()), { skeleton } = human;
  t.after(() => human.dispose());
  const ground = groundStairs({ rise: -.17, run: .29, count: 5, start: 1 });
  const route = planFootsteps({ skeleton, targetPos: { x: 0, z: 4 }, ground, seed: 1 });
  const points = [[-.36, .9, .65], [-.36, .9, 1], [-.36, .05, 2.45], [-.36, .05, 2.85]];
  const flight = route.steps.filter(s => s.ledge < -.06);
  for (const to of [3, 4]) {
    const plan = planHandrail({ skeleton, route, points, rail: { from: 3, to }, grip: 'hold', seed: 1 });
    for (const step of flight.slice(2, to))
      assert.ok(plan.holds.some(h => h.from < step.land && h.until > step.lift), 'missed a requested tread');
    for (const [j, h] of plan.holds.entries()) {
      assert.ok(h.touch >= flight[2].lift && h.until <= flight[to - 1].land + 1 / 30);
      assert.ok(h.until - h.from >= .25);
      const sample = time => {
        evaluateLocomotionPose(skeleton, route, time);
        const r = evaluateHandrail(skeleton, plan, time);
        assert.equal(r.hold, j);
        return r.wrist;
      };
      assert.ok(sample(h.from + .04).distanceTo(sample(h.until - .04)) < .001, 'the fixed grip slid');
    }
  }
  // On the other side the proposed second grip only lasts seven frames.
  // Asking for another tread must not cost the last part of the first grip.
  const opposite = points.map(([x, y, z]) => [-x, y, z]);
  const holds = to => planHandrail({ skeleton, route, points: opposite, rail: { from: 3, to }, grip: 'hold', seed: 1 }).holds;
  const [single] = holds(3);
  for (const to of [4, flight.length]) {
    const [first, ...later] = holds(to);
    assert.equal(first.from, single.from, `through tread ${to}, the original pickup was lost`);
    if (!later.length) assert.ok(first.until >= single.until, `through tread ${to}, no regrip justified an earlier release`);
    assert.ok(later.every(h => h.until - h.from >= .25));
  }
});

test('one rail can serve the second of two flights or a level walk', t => {
  const human = assembleHuman(syntheticHuman()), { skeleton } = human;
  t.after(() => human.dispose());
  const up = start => groundStairs({ rise: .17, run: .29, start, count: 3 });
  const first = up(1), second = up(3);
  const route = planFootsteps({ skeleton, targetPos: { x: 0, z: 5 }, ground: (x, z) => first(x, z) + second(x, z) });
  const points = [[-.36, 1.41, 2.65], [-.36, 1.58, 3], [-.36, 1.92, 3.58], [-.36, 1.92, 3.98]];
  const plan = planHandrail({ skeleton, route, points, rail: { from: 2, to: 2 } });
  const step = route.steps.filter(s => s.ledge > .06).at(-2);
  assert.ok(plan.holds[0].touch >= step.lift && plan.holds[0].touch <= step.land);
  assert.throws(() => planHandrail({ skeleton, route, points, rail: { to: 4 } }), RangeError);
  const level = planFootsteps({ skeleton, targetPos: { x: 0, z: 3 } });
  const bar = planHandrail({ skeleton, route: level, points: [[-.36, .9, .3], [-.36, .9, 2.7]], rail: 'auto', seed: 2 });
  assert.equal(bar.use, 'hold');
  assert.ok(bar.holds.length);
});

test('a kerb before an uphill rail is outside it even when the foot lands beside it', t => {
  const human = assembleHuman(syntheticHuman()), { skeleton } = human;
  t.after(() => human.dispose());
  const kerb = groundStairs({ rise: .12, run: .29, start: .6, count: 1 });
  const stairs = groundStairs({ rise: .17, run: .29, start: 1, count: 5 });
  const route = planFootsteps({ skeleton, seed: 1, targetPos: { x: 0, z: 4 }, ground: (x, z) => kerb(x, z) + stairs(x, z) });
  const line = [[-.36, 1.02, .65], [-.36, 1.19, 1], [-.36, 1.87, 2.16], [-.36, 1.87, 2.56]];
  const [approach, , second] = route.steps.filter(s => s.ledge > .06);
  assert.ok(approach.to.position.z > line[0][2]);
  for (const points of [line, line.toReversed()]) {
    const plan = rail => planHandrail({ skeleton, route, points, rail, seed: 1 });
    assert.throws(() => plan({ from: 6 }), RangeError);
    const [h] = plan({ from: 2, to: 5 }).holds;
    assert.ok(h.touch >= second.lift && h.touch <= second.land);
  }
});

test('a kerb before the rail does not renumber the stairs or remove support on the way down', t => {
  const human = assembleHuman(syntheticHuman()), { skeleton } = human;
  t.after(() => human.dispose());
  const kerb = groundStairs({ rise: .12, run: .29, start: .7, count: 1 });
  const stairs = groundStairs({ rise: -.17, run: .29, start: 2, count: 5 });
  const route = planFootsteps({ skeleton, walker: { age: 75 }, seed: 1, targetPos: { x: 0, z: 5 },
    ground: (x, z) => kerb(x, z) + stairs(x, z) });
  const line = [[-.36, 1.02, 1.65], [-.36, 1.02, 2], [-.36, .17, 3.45], [-.36, .17, 3.85]];
  const flight = route.steps.filter(s => s.ledge < -.06);
  for (const points of [line, line.toReversed()]) {
    const plan = rail => planHandrail({ skeleton, route, points, rail, seed: 2 });
    const auto = plan('auto');
    assert.equal(auto.use, 'hold');
    assert.ok(auto.holds.at(-1).until >= flight.at(-1).land);
    const [h] = plan({ from: 3, to: 4 }).holds;
    assert.ok(h.touch >= flight[2].lift && h.touch <= flight[2].land);
    assert.ok(h.until >= flight[3].lift && h.until <= flight[3].land + 1 / 30);
    assert.throws(() => plan({ from: 6 }), RangeError);
  }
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
    // On the longer descent the last hold can open again before the
    // forefinger has caught up with the other three.
    const weak = { age: 80, weaker: { side: 'left', strength: .4 } };
    const routes = base === 'female' ? [[.17, -.36], [-.17, .36, weak, 7]] : [[-.17, .36], [-.17, .36, weak]];
    for (const [rise, x, walker, count = 5] of routes) {
      const route = planFootsteps({ skeleton, targetPos: { x: 0, z: 4 + (count - 5) * .29 }, seed: 2, walker, ground: groundStairs({ rise, run: .29, count, start: 1 }) });
      const end = 1 + (count - (rise > 0 ? 1 : 0)) * .29, top = .9 + count * rise;
      const line = [[x, .9, .65], [x, .9 + Math.max(0, rise), 1], [x, top, end], [x, top, end + .4]].map(p => new Vector3(...p));
      const rail = planHandrail({ skeleton, route, points: line, grip: rise > 0 ? undefined : 'hold' }), k = rail.key, holds = new Map(), closed = new Map();
      assert.equal(rail.side, x > 0 ? 'left' : 'right');
      assert.ok(rail.holds.length >= (rise > 0 ? 2 : 3));
      const fromRail = p => Math.min(...line.slice(1).map((b, i) => {
        const d = b.clone().sub(line[i]), u = Math.min(1, Math.max(0, p.clone().sub(line[i]).dot(d) / d.lengthSq()));
        return p.distanceTo(line[i].clone().addScaledVector(d, u));
      }));
      const [upper, lower] = ['upperarm_' + k, 'lowerarm_' + k];
      const tight = new Map();
      const tip = end => bone(end).localToWorld(bone(end).position.clone().multiplyScalar(.8));
      let before, speed = 0, bent, snap = 0, back = 0, off = 0, wide = 0, low = Infinity;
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
          for (const [name, end] of bones.slice(1)) for (const p of [place(name), place(end), tip(end)]) {
            const gap = fromRail(p) - rail.radius;
            assert.ok(gap > .005, name + ' is ' + gap + ' m off the rail at ' + s);
            widest = Math.max(widest, gap);
          }
          tight.set(r.hold, Math.min(tight.get(r.hold) ?? Infinity, widest));
          if (widest < .022) {
            closed.set(r.hold, (closed.get(r.hold) ?? 0) + 1);
            // Fingers can all touch yet fan apart along the rail like a claw.
            const span = place('index_01_' + k).distanceTo(place('pinky_01_' + k));
            const spread = tip('index_03_' + k).distanceTo(tip('pinky_03_' + k));
            assert.ok(spread < 1.35 * span, `fingertips spread ${spread} m across a ${span} m hand at ${s}`);
          }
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
      for (const [i, { from, until, slant }] of rail.holds.entries()) {
        assert.ok(until - from > .25 && closed.get(i) >= 4, `hold ${i} lasts ${until - from} s, closed for ${closed.get(i) ?? 0} frames, at best ${tight.get(i)} m from the rail`);
        // Along the rail the middle fingertip could still stand away even
        // when the joints nearer the palm were already pressed against it.
        if (slant < Math.PI / 4) assert.ok(tight.get(i) < .02, `hold ${i} leaves a finger ${tight.get(i)} m off the rail`);
      }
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

if (folder && existsSync(join(folder, 'female_base.glb')) && existsSync(join(folder, 'male_base.glb'))) {
  const fromRail = (line, p) => Math.min(...line.slice(1).map((b, i) => {
    const d = b.clone().sub(line[i]), u = Math.min(1, Math.max(0, p.clone().sub(line[i]).dot(d) / d.lengthSq()));
    return p.distanceTo(line[i].clone().addScaledVector(d, u));
  }));
  const makeLine = (rise, run, count, x, h, runOn = .4) => {
    const end = 1 + (count - (rise > 0 ? 1 : 0)) * run, top = h + count * rise;
    return [[x, h, .65], [x, h + Math.max(0, rise), 1], [x, top, end], [x, top, end + runOn]].map(p => new Vector3(...p));
  };

  // Measure the visible palm and the cuff. A fingertip-only check can
  // miss an entire sleeve sweeping through the rail on the way out.
  function skinGaps(human, plan, points) {
    const segments = points.slice(1).map((b, i) => new Line3(points[i], b)), samples = [];
    human.root.traverseVisible(mesh => {
      if (!mesh.isSkinnedMesh || !['Human_skin', 'Garment_top'].includes(mesh.material.name)) return;
      const { skinIndex, skinWeight } = mesh.geometry.attributes;
      for (const i of new Set(mesh.geometry.index.array)) {
        let joint = 0;
        for (let k = 1; k < 4; k++) if (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, joint)) joint = k;
        const name = mesh.skeleton.bones[skinIndex.getComponent(i, joint)].name;
        // The skin and the sleeve of a forearm turn with joints of their own.
        if (/^(hand|hand_half|lowerarm|lowerarm_(twist_0\d|half|fold))_[lr]$/.test(name) && name.endsWith('_' + plan.key))
          samples.push({ mesh, i, palm: name === 'hand_' + plan.key && mesh.material.name === 'Human_skin' });
      }
    });
    assert.ok(samples.some(s => s.palm) && samples.some(s => s.mesh.material.name === 'Garment_top'));
    const p = new Vector3(), q = new Vector3();
    return () => {
      human.root.updateMatrixWorld(true);
      let hand = Infinity, arm = Infinity;
      for (const { mesh, i, palm } of samples) {
        mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
        for (const line of segments) {
          const d = line.closestPointToPoint(p, true, q).distanceTo(p) - plan.radius;
          if (palm) hand = Math.min(d, hand);
          else arm = Math.min(d, arm);
        }
      }
      return { hand, arm };
    };
  }

  test('the palm clears the upper rail, relaxes in flight and seats on the lower landing', async t => {
    const base = await loadHuman(join(folder, 'female_base.glb'));
    for (const [rise, x, h, seed, age] of [[.17, -.4, .95, 1, 30], [-.17, .36, .9, 2, 75]]) {
      const human = assembleHuman(base, { age, level: 'live', wardrobe: ['oxford_shirt', 'chinos', 'oxford_shoes'] });
      t.after(() => human.dispose());
      human.setPose({});
      const { skeleton } = human, ground = groundStairs({ rise, run: .29, count: 5, start: 1 });
      const walker = age > 70 ? { age, weaker: { side: 'left', strength: .4 } } : { age };
      const route = planFootsteps({ skeleton, targetPos: { x: 0, z: 4 }, ground, seed, walker });
      const points = makeLine(rise, .29, 5, x, h), plan = planHandrail({ skeleton, route, points, seed });
      const gaps = skinGaps(human, plan, points), { until } = plan.holds.at(-1);
      const last = route.steps.findLast(s => Math.abs(s.ledge) > .06);
      assert.ok(until >= last.land, 'released before the leading foot reached the landing');
      const joint = j => skeleton.getBoneByName('middle_0' + j + '_' + plan.key).getWorldPosition(new Vector3());
      let seated = 0;
      for (let i = -90; i <= 21; i++) {
        const s = until + i / 60;
        if (rise > 0 && i < 0) continue;
        evaluateLocomotionPose(skeleton, route, s);
        const r = evaluateHandrail(skeleton, plan, s);
        if (i === 0) assert.ok(r.position.z >= points[2].z, 'the hand never got past the bend');
        if (i >= 0) {
          const { hand, arm } = gaps();
          assert.ok(Math.min(hand, arm) > -.001, `palm ${hand} m, forearm and cuff ${arm} m at ${s} s`);
          if (i >= 9 && i <= 15) {
            const bend = joint(2).sub(joint(1)).angleTo(joint(3).sub(joint(2)));
            assert.ok(bend > .2, `flat hand at ${s} s`);
          }
        } else if (r.hold !== null && r.position.z > points[2].z + .08) {
          const { hand } = gaps();
          assert.ok(hand > -.001 && hand < .002, `palm is ${hand} m from the landing rail`);
          seated++;
        }
      }
      if (rise < 0) assert.ok(seated > 5, 'the hand never rested on the horizontal rail');
    }
  });

  test('automatic support for a weak leg lasts until both feet have landed', async t => {
    const woman = assembleHuman(await loadHuman(join(folder, 'female_base.glb')), { age: 80, wardrobe: ['oxford_shoes'] });
    const man = assembleHuman(await loadHuman(join(folder, 'male_base.glb')), { age: 80, wardrobe: ['derby'] });
    t.after(() => { woman.dispose(); man.dispose(); });
    const walker = { age: 80, weaker: { side: 'left', strength: .4 } };
    for (const [{ skeleton }, rise, x] of [[woman, .17, -.36], [woman, -.17, -.36], [man, .17, .36]]) {
      const ground = groundStairs({ rise, run: .29, count: 5, start: 1 });
      const route = planFootsteps({ skeleton, targetPos: { x: 0, z: 4 }, ground, walker, seed: 1 });
      const points = makeLine(rise, .29, 5, x, .9);
      const plan = planHandrail({ skeleton, route, points, rail: 'auto', seed: 1 });
      const last = route.steps.findLastIndex(s => Math.abs(s.ledge) > .06);
      const landed = route.steps[last + 1].land;
      assert.equal(plan.use, 'hold');
      assert.equal(plan.holds.length, 1);
      assert.ok(plan.holds[0].until >= landed, `released at ${plan.holds[0].until} s before both feet landed at ${landed} s`);
      evaluateLocomotionPose(skeleton, route, landed);
      assert.equal(evaluateHandrail(skeleton, plan, landed).weight, 1);
      const at = part => skeleton.getBoneByName(part + '_' + plan.key).getWorldPosition(new Vector3());
      for (let i = 1; i <= 36; i++) {
        const time = plan.holds[0].until + i / 60;
        evaluateLocomotionPose(skeleton, route, time);
        if (!evaluateHandrail(skeleton, plan, time).weight) break;
        const arm = at('lowerarm').sub(at('upperarm'));
        const back = Math.atan2(-arm.z, -arm.y) * 180 / Math.PI;
        assert.ok(back <= 52, `upper arm goes ${back}° back after release at ${time} s`);
      }
    }
  });

  test('a midway pickup or release happens on the requested tread without a jump in the elbow', async t => {
    const human = assembleHuman(await loadHuman(join(folder, 'female_base.glb')), { wardrobe: ['oxford_shoes'] });
    t.after(() => human.dispose());
    const { skeleton } = human, at = name => skeleton.getBoneByName(name).getWorldPosition(new Vector3());
    for (const rise of [.17, -.17]) {
      const ground = groundStairs({ rise, run: .29, count: 9, start: 1 });
      const route = planFootsteps({ skeleton, targetPos: { x: 0, z: 5.16 }, ground, seed: 1 });
      const flight = route.steps.filter(s => Math.abs(s.ledge) > .06);
      for (const [range, x] of [[{ from: 4 }, -.36], [{ to: 4 }, .36]]) {
        const points = makeLine(rise, .29, 9, x, .9);
        const plan = planHandrail({ skeleton, route, points, rail: range, seed: 1 });
        const { lift, land } = flight[3], change = range.from ? plan.holds[0]?.touch : plan.holds.at(-1)?.until;
        const label = `${rise} m, ${JSON.stringify(range)}`;
        assert.ok(change >= lift - 1 / 30 && change <= land + 1 / 30, `${label} changed at ${change} s outside ${lift}–${land}`);
        const sample = s => {
          evaluateLocomotionPose(skeleton, route, s);
          const r = evaluateHandrail(skeleton, plan, s);
          return { weight: r.weight, elbow: at('lowerarm_' + plan.key), wrist: at('hand_' + plan.key) };
        };
        const middle = sample(change), past = [];
        for (let i = -54; i <= 42; ++i) {
          const { elbow, weight } = sample(change + i / 60);
          if (i === -54 && range.from || i === 42 && range.to) assert.equal(weight, 0);
          if (past.length === 2) {
            const jolt = 1000 * elbow.clone().add(past.shift()).addScaledVector(past[0], -2).length();
            assert.ok(jolt < 25, `${label} elbow jolts ${jolt} mm at frame ${i}`);
          }
          past.push(elbow);
        }
        assert.equal(middle.weight, 1);
        assert.ok(middle.wrist.distanceTo(sample(change).wrist) < 1e-6);
      }
    }
  });

  test('going down with a rail keeps the hand on every step and the elbow below the shoulder', async t => {
    const [fBase, mBase] = await Promise.all([loadHuman(join(folder, 'female_base.glb')), loadHuman(join(folder, 'male_base.glb'))]);
    const woman = assembleHuman(fBase, { wardrobe: ['oxford_shoes'] });
    const man = assembleHuman(mBase, { wardrobe: ['oxford_shoes'] });
    const oldMan = assembleHuman(mBase, { age: 80, wardrobe: ['derby'] });
    t.after(() => { woman.dispose(); man.dispose(); oldMan.dispose(); });
    const cases = [
      ['man80 5s R h=.85', oldMan, -.17, .29, 5, -.36, .85, 2, { age: 80, weaker: { side: 'left', strength: .4 } }],
      ['man80 5s R h=.90', oldMan, -.17, .29, 5, -.36, .90, 2, { age: 80, weaker: { side: 'left', strength: .4 } }],
      ['man80 5s L h=.95', oldMan, -.17, .29, 5, .36, .95, 1, { age: 80, weaker: { side: 'left', strength: .4 } }],
      ['woman 3s L h=.85', woman, -.17, .29, 3, .36, .85, 1, undefined],
      ['woman 9s R h=.90', woman, -.17, .29, 9, -.36, .90, 2, { age: 75, weaker: { side: 'left', strength: .4 } }],
      ['man 5s L h=.85', man, -.20, .26, 5, .36, .85, 1, undefined],
    ];
    for (const [label, human, rise, run, count, x, h, seed, walker] of cases) {
      const sk = human.skeleton, ground = groundStairs({ rise, run, count, start: 1 });
      const route = planFootsteps({ skeleton: sk, targetPos: { x: 0, z: 1 + count * run + 1.55 }, seed, walker, armSwing: false, ground });
      const line = makeLine(rise, run, count, x, h), rail = planHandrail({ skeleton: sk, route, points: line, seed });
      assert.ok(rail.holds.length > 0, `${label}: expected a handrail plan`);
      const k = rail.key, botY = count * rise;
      const flightSteps = route.steps.filter(st => {
        const y0 = ground(st.from.position.x, st.from.position.z), y1 = ground(st.to.position.x, st.to.position.z);
        return Math.abs(y1 - y0) > .02 || (y0 > botY + .02 && y0 < -.02) || (y1 > botY + .02 && y1 < -.02);
      });
      const held = new Array(flightSteps.length).fill(false);
      const bone = n => sk.getBoneByName(n), at = n => bone(n).getWorldPosition(new Vector3());
      const bones = ['thumb', 'index', 'middle', 'ring', 'pinky'].map(f => [f + '_02_' + k, f + '_03_' + k]);
      let over60 = 0, maxOver60 = 0, past = [];
      for (let i = 0; i <= Math.ceil(route.duration * 60); i++) {
        const s = Math.min(route.duration, i / 60);
        evaluateLocomotionPose(sk, route, s);
        const r = evaluateHandrail(sk, rail, s);
        const el = at('lowerarm_' + k), sh = at('upperarm_' + k);
        if (past.length === 2) {
          const jolt = 1000 * el.clone().add(past[0]).addScaledVector(past[1], -2).length();
          assert.ok(jolt < 25, `${label}: elbow jolts ${jolt.toFixed(1)} mm at ${s.toFixed(2)} s`);
        }
        past.push(el.clone()); if (past.length > 2) past.shift();
        if (!r.weight) { over60 = 0; continue; }
        assert.ok(el.y < sh.y, `${label}: elbow rises above shoulder at ${s.toFixed(2)} s`);
        const raise = Math.acos(Math.max(-1, Math.min(1, -el.clone().sub(sh).normalize().y))) * 180 / Math.PI;
        over60 = raise > 60 ? over60 + 1 : 0;
        maxOver60 = Math.max(maxOver60, over60);
        for (let si = 0; si < flightSteps.length; si++) if (s >= flightSteps[si].lift && s <= flightSteps[si].land && r.weight >= .99) held[si] = true;
        for (const [a, b] of bones) for (const u of [0, .5, 1]) {
          const gap = fromRail(line, at(a).lerp(at(b), u));
          assert.ok(gap >= rail.radius - 1e-4, `${label}: ${b} enters rail by ${((rail.radius - gap) * 1000).toFixed(1)} mm at ${s.toFixed(2)} s`);
        }
      }
      const first = held.indexOf(true);
      assert.ok(first >= 0 && held.slice(first).every(Boolean), `${label}: hand lost the rail on descent (${held.map(Number).join('')})`);
      assert.ok(maxOver60 <= 6, `${label}: upper arm stayed over 60 deg for ${(maxOver60 / 60).toFixed(2)} s`);
    }
  });

  test('letting go at the top clears thumb and fingers, keeps the elbow back under 52 deg and reports elbowFlex', async t => {
    const [fBase, mBase] = await Promise.all([loadHuman(join(folder, 'female_base.glb')), loadHuman(join(folder, 'male_base.glb'))]);
    const woman = assembleHuman(fBase, { wardrobe: ['oxford_shoes'] });
    const small = assembleHuman(fBase, { heightScale: 1.50 / woman.nativeHeight, wardrobe: ['oxford_shoes'] });
    const man = assembleHuman(mBase, { wardrobe: ['oxford_shoes'] });
    t.after(() => { woman.dispose(); small.dispose(); man.dispose(); });
    const cases = [
      ['woman 1.50 3s R h=.85 s0', small, .17, .29, 3, -.36, .85, .4, 0],
      ['woman 5s R h=.95 s1', woman, .17, .29, 5, -.40, .95, .4, 1],
      ['woman 2s R h=.90 s1', woman, .17, .29, 2, -.36, .90, .4, 1],
      ['man 2s L h=.92 runOn.9 s2', man, .17, .29, 2, .36, .92, .9, 2],
      ['man 5s L h=.92 runOn.9 s12', man, .17, .29, 5, .38, .92, .9, 12],
    ];
    for (const [label, human, rise, run, count, x, h, runOn, seed] of cases) {
      const sk = human.skeleton, ground = groundStairs({ rise, run, count, start: 1 });
      const route = planFootsteps({ skeleton: sk, targetPos: { x: 0, z: 1 + count * run + 1.55 }, seed, armSwing: false, ground });
      const line = makeLine(rise, run, count, x, h, runOn), rail = planHandrail({ skeleton: sk, route, points: line, seed });
      assert.ok(rail.holds.length > 0, `${label}: expected a handrail plan`);
      const k = rail.key, until = rail.holds.at(-1).until;
      const bone = n => sk.getBoneByName(n), at = n => bone(n).getWorldPosition(new Vector3());
      const bones = ['thumb', 'index', 'middle', 'ring', 'pinky'].map(f => [f + '_02_' + k, f + '_03_' + k]);
      let off = 0, sawFlex = false;
      for (let i = 0; i <= Math.ceil(route.duration * 60); i++) {
        const s = Math.min(route.duration, i / 60);
        evaluateLocomotionPose(sk, route, s);
        const r = evaluateHandrail(sk, rail, s);
        if (!r.weight) continue;
        const sh = at('upperarm_' + k), el = at('lowerarm_' + k), ha = at('hand_' + k);
        const u1 = el.clone().sub(sh).normalize(), u2 = ha.clone().sub(el).normalize();
        if (s > until) {
          off = Math.max(off, Math.atan2(-u1.z, -u1.y) * 180 / Math.PI);
          const geomFlex = Math.acos(Math.max(-1, Math.min(1, u1.dot(u2))));
          if (geomFlex > .18) {
            assert.ok(r.elbowFlex > .05, `${label}: elbowFlex was ${r.elbowFlex} during bent release at ${s.toFixed(2)} s`);
            sawFlex = true;
          }
        }
        for (const [a, b] of bones) for (const u of [0, .5, 1]) {
          const gap = fromRail(line, at(a).lerp(at(b), u));
          assert.ok(gap >= rail.radius - 1e-4, `${label}: ${b} enters rail by ${((rail.radius - gap) * 1000).toFixed(1)} mm at ${s.toFixed(2)} s`);
        }
      }
      assert.ok(off <= 52, `${label}: release upper arm went ${off.toFixed(1)} deg back`);
      assert.ok(sawFlex, `${label}: expected non-zero elbowFlex during release`);
    }
  });
}
