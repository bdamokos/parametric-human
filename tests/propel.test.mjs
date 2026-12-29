import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Quaternion, Raycaster, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman, parseGLB } from 'parametric-human/node';
import { carryRider, createIdleLife, evaluatePropel, fitRider, groundSlope, handPoint, MANUAL_RIM, planPropel, planRide, pushCycle, PUSH_DEFAULTS, RECOVERY, ridePose, samplePropelled } from 'parametric-human/solvers';
import { createAid, moveAid, readAid } from 'parametric-human/props/aids';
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
  for (const stretch of stretches) for (const reverse of [false, true]) for (const seed of [null, 3]) {
    const c = pushCycle(chair, stretch, { reverse, seed });
    for (const u of [0, 1]) {
      const o = c.sample(u);
      assert.equal(o.progress, reverse ? 1 - u : u);
      assert.equal(o.speed, 0);
      for (const { angle, lift, out, contact, grip } of [o.L, o.R]) assert.ok(Math.abs(angle) < 1e-12 && !lift && !out && contact && grip === PUSH_DEFAULTS.restGrip);
    }
  }
});

test('a hand that grips turns with its wheel, and only then does the wheel gain speed', () => {
  for (const stretch of stretches) for (const reverse of [false, true]) for (const seed of [null, 3]) {
    const { s } = run(stretch, { reverse, seed });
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
  for (const style of Object.keys(RECOVERY)) for (const stretch of stretches) for (const seed of [null, 1, 2]) {
    const { c, s, dt } = run(stretch, { style, seed });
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

// Catches a turn that happens between the grips, while both hands are off the
// rims, and hands that only nudge them.
test('a turn on the spot is made by the hands', () => {
  for (const dyaw of [Math.PI / 2, -Math.PI]) for (const seed of [null, 1, 2]) {
    const { c, s } = run(pivot(dyaw), { seed, limits: { back: -14 * degree, front: 34 * degree } }), way = side => Math.max(...s.map(x => x[side].angle)) - Math.min(...s.map(x => x[side].angle));
    let open = 0;
    for (let i = 1; i <= N; i++) if (!s[i].L.contact && !s[i].R.contact) open += s[i].progress - s[i - 1].progress;
    assert.ok(open < .2, `${Math.round(open * 100)} % of the turn with open hands`);
    assert.ok(way('L') > 34 * degree && way('R') > 34 * degree && c.pushes < 6);
    for (const { L, R } of s) for (const { angle, contact } of [L, R]) assert.ok(!contact || angle > -14.01 * degree && angle < 34.01 * degree, 'out of reach');
  }
});

// Catches strokes that are copies of each other.
test('a seed makes every stroke its own, and the same again', () => {
  const read = seed => { const c = pushCycle(chair, straight(8), { seed }), pushes = c.phases.filter(p => p.kind === 'push').slice(1); return { c, pushes, times: pushes.slice(1).map((p, i) => p.start - pushes[i].start) }; };
  const spread = list => Math.max(...list) - Math.min(...list), { c, pushes, times } = read(5);
  assert.ok(spread(read(null).pushes.map(p => p.wheelArc)) < 1e-9);
  assert.ok(spread(times) > .06 && spread(pushes.map(p => p.wheelArc)) > 5 * degree, 'strokes are alike');
  assert.ok(pushes.some(p => { const { L, R } = c.sample((p.start + p.duration / 2) / c.duration); return Math.abs(L.angle - R.angle) > degree; }), 'both hands are alike');
  assert.deepEqual(read(5).times, times);
  assert.notDeepEqual(read(6).times, times);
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

test('the first uphill reach leads into the steady lean over nine tenths of a second', () => {
  const p = plan({ ground: groundSlope({ pitch: 4.8, start: -3 }) });
  const full = p.steady(.9);
  assert.ok(full > 20 * degree);
  assert.equal(p.steady(0), 0);
  assert.ok(p.steady(.2) > 0);
  assert.ok(p.steady(.5) < .7 * full);
  assert.ok(p.steady(.8) > .9 * full);
  assert.ok(Math.abs(full - p.steady(1.2)) < degree);
});

// Catches a driver who stays bent forward while the chair stands before a turn,
// shoulders that keep still in it, and a figure that freezes at the end.
test('the trunk comes up before a turn, the shoulders turn with the hands, and life goes on after the end', () => {
  const p = plan({ route: [[0, 0], [0, 2], [2, 2]], ground: groundSlope({ pitch: 4, start: -3, length: 5 }) }), pivot = p.pieces.find(x => x.kind === 'pivot'), lean = t => evaluatePropel(human, p, t).lean;
  assert.ok(lean(pivot.start) < 8 * degree && lean(pivot.start - 1.5) > 15 * degree, `leans ${lean(pivot.start) / degree}° before the turn`);
  let most = 0;
  for (let t = pivot.start; t < pivot.end; t += .05) {
    const { quaternion } = evaluatePropel(human, p, t).thing, across = at(human.bones.upperarm_l).sub(at(human.bones.upperarm_r)).applyQuaternion(quaternion.clone().invert());
    most = Math.max(most, Math.abs(Math.atan2(across.z, across.x)));
  }
  assert.ok(most > 5 * degree, `the shoulders turn by ${most / degree}°`);
  const life = createIdleLife({ seed: 3, seekable: true }), head = [0, 1.3].map(t => { evaluatePropel(human, p, p.duration + t, { life }); return at(human.bones.head); });
  assert.ok(head[0].distanceTo(head[1]) > 1e-5, 'the figure freezes');
});

// Catches a driver who glides up a ramp as if with a motor, with one stroke like
// the other, and one who sits and waits before and after a turn.
test('a ramp takes speed between the strokes, only a long climb takes rests, and a turn follows without a wait', () => {
  const climb = z => plan({ route: [[0, 0], [0, z]], ground: groundSlope({ pitch: 4.8, start: -3, length: z + 5 }) }).pieces[0], { cycle } = climb(7), ways = cycle.phases.filter(p => p.kind === 'recovery').slice(0, -1);
  assert.ok(ways.every(({ speedIn, speedOut }) => speedOut < .8 * speedIn), 'the chair rolls on uphill');
  const arcs = cycle.phases.filter(p => p.kind === 'push').map(p => p.wheelArc);
  assert.ok(Math.max(...arcs) > 1.15 * Math.min(...arcs), 'every push is as long as the other');
  const rests = ({ cycle: { phases } }) => phases.flatMap(({ kind, duration }, i) => kind === 'settle' && i < phases.length - 4 ? [{ after: phases.slice(0, i).reduce((sum, p) => sum + p.duration, 0), duration }] : []);
  assert.deepEqual(rests({ cycle }), [], 'a rest on a short ramp');
  const [rest] = rests(climb(20));
  assert.ok(rest?.after > 18 && rest.after < 36 && rest.duration >= 2, `rests for ${rest?.duration} s after ${rest?.after} s`);
  const turning = plan({ route: [[0, 0], [0, 2], [2, 2]] });
  let still = 0, most = 0;
  for (let t = 1; t < turning.duration - 1.5; t += .02) {
    const [a, b] = [t, t + .02].map(x => samplePropelled(turning, x));
    still = a.position.distanceTo(b.position) + .27 * Math.abs(a.yaw - b.yaw) < 4e-4 ? still + .02 : 0;
    most = Math.max(most, still);
  }
  assert.ok(most < .85, `the chair stands for ${most.toFixed(2)} s at a turn`);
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

test('casters swing round to trail', () => {
  const p = plan({ route: [[0, 0], [0, 2.5], [2.5, 2.5]] }), end = samplePropelled(p, p.duration);
  assert.ok(Math.abs(end.wheels.caster_left.steer) < .05 && Math.abs(Math.abs(end.yaw) - Math.PI / 2) < 1e-9);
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

const folder = process.env.HUMAN_BASES;

test('a caller can lift one foot off the plate with an explicit knee pose', t => {
  const rider = assembleHuman(syntheticHuman());
  t.after(() => rider.dispose());
  const fit = fitRider(rider, chair, { hands: 'free' }), planted = at(rider.bones.foot_l);
  const ride = planRide({ motion: () => ({ along: 0, across: 0 }), duration: 1 });
  const entry = ridePose(fit, ride, 0);
  entry.joints.knee_l.flex -= 25;
  rider.setPose(entry);
  const lifted = at(rider.bones.foot_l);
  assert.ok(lifted.distanceTo(planted) > .05, 'the knee pose moves the foot');
  carryRider(rider, fit, entry, { position: new Vector3(), quaternion: new Quaternion() }, {});
  assert.ok(at(rider.bones.foot_l).distanceTo(lifted) < .001, 'the foot follows the explicit knee pose');
});

test('passive feet stay put in a transport chair with attendant grips and no handrims', t => {
  const rider = assembleHuman(syntheticHuman()), { model, rims, ...transport } = chair;
  t.after(() => rider.dispose());
  const fit = fitRider(rider, transport), foot = at(rider.bones.foot_l);
  const pose = { ...fit.pose, joints: { ...fit.pose.joints, pelvis: { lean: 12 } } };
  carryRider(rider, fit, pose, { position: new Vector3(), quaternion: new Quaternion() }, {});
  assert.ok(at(rider.bones.foot_l).distanceTo(foot) < .001);
  for (const id of ['scooter', 'pushchair']) {
    const { model, ...other } = readAid(id);
    assert.ok(!fitRider(rider, other).feet, id + ' is not a wheelchair');
  }
});

test('short lower legs keep both shoe soles on the footplates through a push', { skip: !folder }, async t => {
  const rider = assembleHuman(await loadHuman(join(folder, 'female_base.glb')), {
    stature: 'short', proportions: { shin: { length: .94 } }, wardrobe: ['chinos', 'court_sneaker'], level: 'live',
  });
  t.after(() => rider.dispose());
  const { model, ...customChair } = chair;
  const plan = planPropel({ rider, chair: customChair, route: [[0, 0], [0, 4]] }), p = new Vector3();
  assert.ok(!plan.fit.risers && !fitRider(rider, chair).risers, 'custom and standalone fits use the fixed plates');
  const life = createIdleLife({ seed: 2, seekable: true });
  for (const time of [0, 1, 2]) {
    const { thing } = evaluatePropel(rider, plan, time, { life }), back = thing.quaternion.clone().invert();
    for (const [side, [x, y, z]] of Object.entries(chair.contacts.feet)) {
      let gap = Infinity;
      for (const shoe of rider.lod[0].filter(mesh => mesh.material.name === 'Garment_feet')) {
        for (const index of shoe.geometry.index.array) {
          shoe.getVertexPosition(index, p).applyMatrix4(shoe.matrixWorld).sub(thing.position).applyQuaternion(back);
          if (Math.abs(x - p.x) < .065 && Math.abs(z - p.z) < .093) gap = Math.min(gap, p.y - y);
        }
      }
      assert.ok(Math.abs(gap) < .004, `${side} shoe is ${(1000 * gap).toFixed(1)} mm from the plate at ${time}s`);
    }
  }

  // Toe contact alone can hide a floating heel. Check the back and front
  // of each shoe against the actual meshes, including after a seek or reset.
  const fitted = planPropel({ rider, route: [[0, 0], [0, 4]] }), light = createAid('wheelchair'), models = [light];
  t.after(() => light.userData.dispose());
  const file = join(folder, 'aids', 'wheelchair.glb');
  if (existsSync(file)) models.push((await parseGLB(await readFile(file))).scene);
  const ray = new Raycaster(), shoes = rider.lod[0].filter(mesh => mesh.material.name === 'Garment_feet');
  const surface = (root, point) => {
    const start = point.clone().setY(.26).applyMatrix4(root.matrixWorld);
    ray.set(start, new Vector3(0, -1, 0).transformDirection(root.matrixWorld));
    return .26 - ray.intersectObject(root, true)[0]?.distance;
  };
  for (const time of [2, 0, 1, 2]) {
    const { thing } = evaluatePropel(rider, fitted, time, { life }), back = thing.quaternion.clone().invert();
    for (const root of models) {
      moveAid(root, thing);
      root.updateMatrixWorld(true);
    }
    for (const [side, [x, y, z]] of Object.entries(chair.contacts.feet)) {
      const heel = new Vector3(0, Infinity, 0), ball = heel.clone();
      for (const shoe of shoes) for (const index of shoe.geometry.index.array) {
        shoe.getVertexPosition(index, p).applyMatrix4(shoe.matrixWorld).sub(thing.position).applyQuaternion(back);
        const dz = p.z - z, under = dz < 0 ? heel : ball;
        if (Math.abs(x - p.x) < .042 && Math.abs(dz) > .035 && Math.abs(dz) < .068 && p.y < under.y) under.copy(p);
      }
      for (const root of models) for (const point of [heel, ball]) {
        const top = surface(root, point);
        assert.ok(top > y + .02 && Math.abs(point.y - top) < .003, `${side} ${point === heel ? 'heel' : 'ball'} at ${point.y}, support at ${top} at ${time}s`);
      }
    }
    for (const root of models) {
      moveAid(root, samplePropelled(plan, time));
      root.updateMatrixWorld(true);
      const rest = new Vector3(...chair.contacts.feet.left);
      assert.ok(Math.abs(surface(root, rest) - rest.y) < .001, 'the previous rider left a riser behind');
    }
  }
});

test('a fitted manual chair lets its rider catch behind the hub at a steady walking pace', { skip: !folder }, async () => {
  const rider = assembleHuman(await loadHuman(join(folder, 'female_base.glb')), { wardrobe: ['breton', 'chinos', 'court_sneaker'], level: 'crowd' });
  const fitted = { ...chair, wheels: { ...chair.wheels, fixed: { ...chair.wheels.fixed, x: .249, z: -.135 } }, rims: { ...chair.rims, x: .2845 },
    seat: { ...chair.seat, width: .4, arms: { ...chair.seat.arms, x: .234 } }, contacts: { ...chair.contacts, seat: [0, .45, 0], back: [0, .6, -.22] } };
  const p = planPropel({ rider, chair: fitted, route: [[0, 0], [0, 10]] }), [{ cycle }] = p.pieces;
  const pushes = cycle.phases.filter(phase => phase.kind === 'push');
  const t0 = pushes[2].start, t1 = pushes.at(-1).start;
  const speed = 10 * (cycle.sample(t1 / cycle.duration).progress - cycle.sample(t0 / cycle.duration).progress) / (t1 - t0);
  const bend = p.reach.elbow / degree;
  assert.ok(bend > 60 && bend < 80, `elbow bends ${bend.toFixed(1)}°`);
  const grasp = cycle.sample((t0 + .001) / cycle.duration).L.angle / degree;
  assert.ok(grasp >= -25 && grasp <= -15, `grasp begins at ${grasp.toFixed(1)}°`);
  assert.ok(speed > .9 && speed < 1.15, `steady speed ${speed.toFixed(2)} m/s`);
  for (let t = 0; t < p.duration; t += 1 / 60) {
    for (const { positionError } of Object.values(evaluatePropel(rider, p, t).hands)) {
      assert.ok(positionError < .002, `a hand is off by ${positionError} m at ${t.toFixed(2)} s`);
    }
  }
  const model = createAid(fitted, { level: 'crowd' }), wheels = ['left', 'right'].map(side => model.getObjectByName(`fixed_${side}`));
  const skin = [];
  rider.root.traverse(mesh => {
    if (!mesh.isSkinnedMesh) return;
    const { skinIndex, skinWeight } = mesh.geometry.attributes;
    if (!skinIndex || !skinWeight) return;
    const sides = mesh.skeleton.bones.map(b => /^(thumb|index|middle|ring|pinky|hand|lowerarm)_.*([lr])$/.exec(b.name)?.[2]);
    for (let i = 0; i < skinIndex.count; i++) {
      for (let j = 0; j < 4; j++) {
        const side = sides[skinIndex.getComponent(i, j)];
        if (side && skinWeight.getComponent(i, j) > .2) {
          skin.push([mesh, i, side === 'l' ? 0 : 1]);
          break;
        }
      }
    }
  });
  assert.ok(skin.length > 0);
  const vertex = new Vector3(), hubs = wheels.map(() => new Vector3()), width = .0185, radius = fitted.wheels.fixed.r - width;
  for (const recovery of cycle.phases.filter(phase => phase.kind === 'recovery')) {
    for (const fraction of [.1, .2, .4, .6, .8, .9]) {
      const { thing } = evaluatePropel(rider, p, recovery.start + fraction * recovery.duration);
      moveAid(model, thing);
      model.updateMatrixWorld(true);
      const inverse = thing.quaternion.clone().invert();
      wheels.forEach((wheel, i) => wheel.getWorldPosition(hubs[i]));
      let clearance = Infinity;
      // Conservative circular section through the tyre sidewall and crown.
      for (const [mesh, i, side] of skin) {
        mesh.getVertexPosition(i, vertex).applyMatrix4(mesh.matrixWorld).sub(hubs[side]).applyQuaternion(inverse);
        clearance = Math.min(clearance, Math.hypot(vertex.x, Math.hypot(vertex.y, vertex.z) - radius) - width);
      }
      assert.ok(clearance > .003, `the hand comes within ${(clearance * 1000).toFixed(1)} mm of the tyre during recovery`);
    }
  }
  model.userData.dispose();
  rider.dispose();
});

// Catches an elbow that snaps to the other side of the arm, which the hands on
// the rims do not show, a trunk that stays upright on a ramp, and one that keeps
// still on the level while the arms push.
test('real figures move without a snap and lean as far as it was measured', { skip: !folder }, async () => {
  const names = ['lowerarm', 'upperarm', 'hand', 'calf'].flatMap(n => [n + '_l', n + '_r']);
  // Gagnon 2015, table 4: least and most trunk flexion over a stroke.
  const measured = [[0, 13, 19], [4.8, 28, 46], [7.1, 39, 61]];
  for (const [family, heightScale, wardrobe] of [['female', 1, []], ['male', 1, ['oxford_shirt', 'pleated_trousers', 'derby']], ['male', .905, []]]) {
    const rider = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { heightScale, wardrobe, level: 'crowd' });
    for (const [pitch, least, most] of measured) {
      const p = planPropel({ rider, route: [[0, 0], [0, pitch ? 3 : 4.5]], ...pitch && { ground: groundSlope({ pitch, start: -3 }) } }), push = p.pieces[0].cycle.phases.filter(x => x.kind === 'push'), lean = [];
      let before = null, earlier = null;
      // A push with the ways back around it, and on one ramp also the end, where
      // the hands go back while the trunk comes upright.
      const times = [];
      for (let t = push[1].start; t <= push[3].start; t += 1 / 60) times.push(t);
      for (let t = push.at(-1).start; pitch === 4.8 && t <= p.duration; t += 1 / 60) times.push(t);
      for (const [i, t] of times.entries()) {
        if (t - times[i - 1] > .02) before = earlier = null;
        const { hands, thing, lean: now } = evaluatePropel(rider, p, t), back = thing.quaternion.clone().invert(), where = [family, heightScale, pitch + '°', t.toFixed(2)].join(' ');
        if (t >= push[2].start && t <= push[3].start) lean.push(now / degree);
        assert.ok(hands.left.positionError < .001 && hands.right.positionError < .001, where + ' lost the rim');
        const joints = names.map(n => at(rider.bones[n]).sub(thing.position).applyQuaternion(back));
        if (earlier) joints.forEach((v, j) => assert.ok(v.distanceTo(before[j]) < .045 && v.clone().add(earlier[j]).addScaledVector(before[j], -2).length() < .02, where + ' ' + names[j] + ' jumps'));
        earlier = before; before = joints;
      }
      const [low, high] = [Math.min(...lean), Math.max(...lean)], spare = (most - least) / 3 + 1;
      assert.ok(high - low > 7, `${family} ${heightScale} dips by ${(high - low).toFixed(1)}° on ${pitch}°`);
      assert.ok(Math.abs(low - least) < spare && Math.abs(high - most) < spare, `${family} ${heightScale} leans ${low.toFixed(0)} to ${high.toFixed(0)}° on ${pitch}°`);
    }
    rider.dispose();
  }
});

// Catches a short person in clothes who gets no chair to drive, because the arms
// miss the rims by a centimetre from an upright trunk.
test('short arms take the trunk further ahead to the rims', { skip: !folder }, async () => {
  const rider = assembleHuman(await loadHuman(join(folder, 'female_base.glb')), { build: 'soft', heightScale: .95, wardrobe: ['rib_turtleneck', 'chinos'], level: 'crowd' }), p = planPropel({ rider, route: [[0, 0], [0, 3]] });
  for (let t = 0; t < p.duration; t += .1) for (const { positionError } of Object.values(evaluatePropel(rider, p, t).hands)) assert.ok(positionError < .002, `a hand is off by ${positionError} m at ${t.toFixed(1)} s`);
  rider.dispose();
});
