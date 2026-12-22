import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createIdleLife, evaluatePropel, groundSlope, handPoint, MANUAL_RIM, planPropel, pushCycle, PUSH_DEFAULTS, RECOVERY, samplePropelled } from 'parametric-human/solvers';
import { readAid } from 'parametric-human/props/aids';
import { lowChair, syntheticHuman } from './support/synthetic.mjs';

const degree = Math.PI / 180, N = 6000, chair = readAid('wheelchair');
const straight = length => ({ kind: 'straight', signedLength: length, dyaw: 0 }), pivot = dyaw => ({ kind: 'pivot', signedLength: 0, dyaw });
const stretches = [.05, .3, .7, 2, 6, -.12, -1.5].map(straight).concat([.3, Math.PI / 2, -Math.PI].map(pivot));
// Rotation of a wheel over the stretch, forwards positive, worked out here from the way.
const spinOf = (s, side) => (s.signedLength - (side === 'L' ? 1 : -1) * MANUAL_RIM.wheelX * s.dyaw) / MANUAL_RIM.wheelRadius;
const run = (stretch, options) => {
  const c = pushCycle(chair, stretch, options);
  return { c, s: Array.from({ length: N + 1 }, (_, i) => c.sample(i / N)), dt: c.duration / N };
};

test('the rims of the chair are the ones the strokes are made for', () => {
  const { geometry } = pushCycle(chair, straight(1)), standard = pushCycle(null, straight(1)).geometry;
  assert.deepEqual(geometry, standard);
  assert.deepEqual(handPoint(geometry, 'R', 0), [-geometry.rimX, geometry.hubY + geometry.rimRadius, chair.wheels.fixed.z]);
  assert.ok(handPoint(geometry, 'L', Math.PI / 2)[2] > chair.wheels.fixed.z + .2, 'a positive angle is ahead of the hub');
  assert.throws(() => pushCycle(readAid('pram'), straight(1)), /has no `rims`/);
});

test('every stretch starts and ends with both hands on top of a stopped rim', () => {
  for (const stretch of stretches) for (const reverse of [false, true]) {
    const c = pushCycle(chair, stretch, { reverse });
    for (const u of [0, 1]) {
      const o = c.sample(u);
      assert.equal(o.progress, reverse ? 1 - u : u);
      assert.equal(o.speed, 0);
      for (const { angle, lift, out, contact, grip } of [o.L, o.R]) assert.ok(Math.abs(angle) < 1e-12 && !lift && !out && contact && grip === PUSH_DEFAULTS.restGrip);
    }
  }
});

test('a hand that grips turns with its wheel, and only then does the wheel gain speed', () => {
  for (const stretch of stretches) for (const reverse of [false, true]) {
    const { s } = run(stretch, { reverse });
    let slip = 0, gripped = 0;
    for (let i = 1; i <= N; i++) {
      const a = s[i - 1], b = s[i];
      for (const side of ['L', 'R']) {
        if (!(a[side].contact && b[side].contact)) continue;
        gripped++;
        slip = Math.max(slip, Math.abs(b[side].angle - a[side].angle - spinOf(stretch, side) * (b.progress - a.progress)) * MANUAL_RIM.rimRadius);
      }
      assert.ok((reverse ? -1 : 1) * (b.progress - a.progress) >= -1e-15);
      if (!a.L.contact && !b.L.contact) assert.ok(b.speed <= a.speed + 1e-12, 'a coasting chair slows down');
    }
    assert.ok(gripped > N / 4 && slip < 1e-9, JSON.stringify(stretch) + ' slips ' + slip);
  }
});

test('hands move smoothly, inside the reach of the arms, on all four ways back', () => {
  for (const style of Object.keys(RECOVERY)) for (const stretch of stretches) {
    const { c, s, dt } = run(stretch, { style });
    let fastest = 0, sharpest = 0, before = null;
    for (let i = 1; i <= N; i++) {
      const v = s[i].L.point.map((x, k) => (x - s[i - 1].L.point[k]) / dt);
      fastest = Math.max(fastest, Math.hypot(...v));
      if (before) sharpest = Math.max(sharpest, Math.hypot(...v.map((x, k) => x - before[k])) / dt);
      before = v;
      for (const { angle, contact } of [s[i].L, s[i].R]) {
        assert.ok(angle > -45 * degree && angle < 75 * degree);
        if (contact) assert.ok(angle >= PUSH_DEFAULTS.back - 1e-9 && angle <= PUSH_DEFAULTS.front + 1e-9);
      }
    }
    assert.ok(fastest < 3 && sharpest < 45, [style, JSON.stringify(stretch), fastest, sharpest].join(' '));
    assert.ok(c.peakSpeed <= PUSH_DEFAULTS.speed * 1.1 + 1e-9);
  }
});

test('the four ways back go where Boninger saw them: below the rim, along it, over it, and over then under', () => {
  const lifts = style => { const { s } = run(straight(5), { style }), all = s.filter(o => o.L.phase === 'recovery').map(o => o.L.lift); return [Math.min(...all), Math.max(...all)]; };
  const [below, along, over, both] = ['semicircular', 'arc', 'single-loop', 'double-loop'].map(lifts);
  assert.ok(below[0] < -.05 && below[1] <= 0);
  assert.ok(along[0] >= 0 && over[0] >= 0 && over[1] > along[1] + .03);
  assert.ok(both[0] < -.04 && both[1] > .06);
  assert.throws(() => pushCycle(chair, straight(1), { style: 'zigzag' }), /Unknown recovery/);
});

test('steady strokes have the cadence, contact and timing that were measured', () => {
  const c = pushCycle(chair, straight(8)), pushes = c.phases.filter(p => p.kind === 'push').slice(1), back = c.phases.filter(p => p.kind === 'recovery').slice(1, -1);
  assert.ok(c.cadence > .8 && c.cadence < 1.2);
  assert.ok(pushes.every(p => p.duration > .35 && p.duration < .75) && back.every(p => p.duration >= .45 && p.duration <= .6));
  const share = pushes[0].duration / (pushes[1].start - pushes[0].start);
  assert.ok(share > .4 && share < .6);
  const { c: short } = run(straight(3), { limits: { back: -15 * degree, front: 40 * degree } });
  assert.ok(Math.abs(short.window.contactArc - 55 * degree) < 1e-12 && short.pushes > pushCycle(chair, straight(3)).pushes);
});

const human = assembleHuman(syntheticHuman()), at = bone => bone.getWorldPosition(new Vector3());
human.setPose({});
const plan = options => planPropel({ rider: human, chair: lowChair, route: [[0, 0], [0, 5]], ...options });

test('both hands stay on the rims, straight on, round a corner, up and down', () => {
  for (const options of [{}, { route: [[0, 0], [0, 2], [2, 2]] }, { route: [[0, 0], [0, 2], [-2, 2]] }, { ground: groundSlope({ pitch: 4, start: -3 }) }, { ground: groundSlope({ pitch: -4, start: -3 }) },
    ...Object.keys(RECOVERY).map(recovery => ({ recovery }))]) {
    const p = plan(options), life = createIdleLife({ seed: 3, seekable: true });
    let before = null, earlier = null;
    for (let t = 0; t <= p.duration; t += 1 / 60) {
      const { hands, thing } = evaluatePropel(human, p, t, { life }), hand = at(human.bones.hand_l).sub(thing.position).applyQuaternion(thing.quaternion.clone().invert());
      for (const side of ['left', 'right']) assert.ok(hands[side].positionError < .003, JSON.stringify(options) + ' lost the rim at ' + t.toFixed(2) + ' by ' + hands[side].positionError);
      if (earlier) assert.ok(hand.clone().add(earlier).addScaledVector(before, -2).length() * 3600 < 60, 'the hand jumps at ' + t.toFixed(2));
      earlier = before; before = hand;
    }
    const end = samplePropelled(p, p.duration), [x, z] = (options.route ?? [[0, 5]]).at(-1);
    const axle = new Vector3(0, chair.wheels.fixed.r, chair.wheels.fixed.z).applyQuaternion(end.quaternion).add(end.position);
    assert.ok(Math.hypot(axle.x - x, axle.z - z) < 1e-6, 'arrives');
  }
});

test('a ramp takes more force, more lean, a slower pace and quicker strokes, and downhill the rims slide', () => {
  const level = plan(), up = plan({ ground: groundSlope({ pitch: 4, start: -3 }) }), down = plan({ ground: groundSlope({ pitch: -4, start: -3 }) });
  const most = (p, read) => { let m = -Infinity; for (let t = 0; t < p.duration; t += .05) m = Math.max(m, read(evaluatePropel(human, p, t))); return m; };
  assert.ok(most(up, r => r.force.left) > 1.3 * most(level, r => r.force.left));
  assert.ok(most(up, r => r.lean) > most(level, r => r.lean) + 5 * degree);
  const cadence = p => p.pieces[0].cycle.cadence;
  assert.ok(cadence(up) > cadence(level));
  const mid = evaluatePropel(human, down, down.duration / 2);
  assert.ok(mid.phase === 'slide' && mid.force.left < -20);
});

test('on a slope one hand always holds a rim, and the force in every hand is a number', () => {
  for (const pitch of [0, 4, -4]) {
    const p = plan(pitch ? { ground: groundSlope({ pitch, start: -3 }) } : {}), [{ cycle }] = p.pieces;
    for (let t = 0; t <= p.duration; t += 1 / 60) {
      const { L, R, speed } = cycle.sample(Math.min(1, t / cycle.duration)), { left, right } = evaluatePropel(human, p, t).force;
      assert.ok(Number.isFinite(left + right));
      if (pitch && speed < .01) assert.ok([L, R].some(h => h.contact || h.sliding), 'the chair is let go at ' + t.toFixed(2) + ' on ' + pitch + '°');
    }
  }
});

test('casters swing round to trail, and any time can be read in any order', () => {
  const p = plan({ route: [[0, 0], [0, 2.5], [2.5, 2.5]] }), end = samplePropelled(p, p.duration);
  assert.ok(Math.abs(end.wheels.caster_left.steer) < .05 && Math.abs(Math.abs(end.yaw) - Math.PI / 2) < 1e-9);
  const shot = t => { evaluatePropel(human, p, t); return [...at(human.bones.hand_r), ...at(human.bones.head)]; };
  const first = [1, 4, 7].map(shot);
  for (const [i, t] of [[2, 7], [0, 1], [1, 4]]) shot(t).forEach((v, k) => assert.ok(Math.abs(v - first[i][k]) < 1e-4));
});

test('mistakes are named', () => {
  assert.throws(() => planPropel({ rider: human, route: [[0, 0]] }), /two finite route points/);
  assert.throws(() => plan({ chair: 'pram' }), /has no `rims`/);
  assert.throws(() => plan({ speed: 9 }), /speed from/);
  assert.throws(() => pushCycle(chair), /segment/);
  const { wheels, rims, contacts } = chair, high = { ...contacts, seat: contacts.seat.map((v, i) => i === 1 ? v + .25 : v) };
  assert.throws(() => plan({ chair: { ...chair, contacts: high } }), /rims within reach.* \d+ cm short/);
  assert.throws(() => plan({ chair: { ...chair, wheels: { ...wheels, fixed: { ...wheels.fixed, r: .2 } }, rims: { ...rims, r: .17 } } }), /rims within reach/);
});

const folder = process.env.HUMAN_BASES, up = pitch => ({ ground: groundSlope({ pitch, start: -3 }) });
const outfits = [[], ['breton', 'jeans', 'derby'], ['oxford_shirt', 'pleated_trousers', 'derby']];

test('elbows, shoulders and knees move as smoothly as the hands, in any outfit', { skip: !folder }, async () => {
  for (const family of ['female', 'male']) {
    const base = await loadHuman(join(folder, family + '_base.glb'));
    for (const wardrobe of outfits) for (const heightScale of wardrobe.length ? [1] : [.905, 1, 1.09]) {
      const rider = assembleHuman(base, { heightScale, wardrobe, quality: 'low' }), names = ['lowerarm', 'upperarm', 'hand', 'calf'].flatMap(n => [n + '_l', n + '_r']);
      for (const options of [{}, up(4.8)]) {
        const p = planPropel({ rider, route: [[0, 0], [0, 3]], ...options });
        let before = null, earlier = null;
        for (let t = 0; t <= p.duration; t += 1 / 60) {
          const { hands, thing } = evaluatePropel(rider, p, t), back = thing.quaternion.clone().invert();
          assert.ok(hands.left.positionError < .001 && hands.right.positionError < .001);
          const now = names.map(n => at(rider.bones[n]).sub(thing.position).applyQuaternion(back));
          if (earlier) now.forEach((v, i) => {
            const where = [family, heightScale, wardrobe, names[i], t.toFixed(2)].join(' ');
            assert.ok(v.distanceTo(before[i]) < (/calf/.test(names[i]) ? .004 : .045), where + ' moves ' + v.distanceTo(before[i]));
            assert.ok(v.clone().add(earlier[i]).addScaledVector(before[i], -2).length() < .02, where + ' jumps');
          });
          earlier = before; before = now;
        }
      }
      rider.dispose();
    }
  }
});

test('the trunk leans as far as it was measured on the level and on ramps', { skip: !folder }, async () => {
  // Gagnon 2015, table 4: least and most trunk flexion over a stroke, met within a third of the range.
  for (const family of ['female', 'male']) {
    const rider = assembleHuman(await loadHuman(join(folder, family + '_base.glb')));
    for (const [pitch, least, most] of [[0, 13, 19], [4.8, 28, 46], [7.1, 39, 61]]) {
      const p = planPropel({ rider, route: [[0, 0], [0, 5]], ...pitch && up(pitch) }), push = p.pieces[0].cycle.phases.filter(x => x.kind === 'push'), lean = [];
      for (let t = push[2].start; t < push.at(-1).start; t += .05) lean.push(evaluatePropel(rider, p, t).lean / degree);
      const [low, high] = [Math.min(...lean), Math.max(...lean)], spare = (most - least) / 3 + 1;
      assert.ok(Math.abs(low - least) < spare && Math.abs(high - most) < spare, `${family} ${pitch}°: ${low.toFixed(0)} to ${high.toFixed(0)}`);
    }
    rider.dispose();
  }
});
