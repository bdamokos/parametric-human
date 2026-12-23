import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { Line3, Quaternion, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { bodyCapsules, checkDriver, evaluateDrive, findWay, fitDriver, planDrive, poseDriver, readVehicle, sampleDrive, samplePath } from 'parametric-human/solvers';
import { createAid, moveAid, readAid } from 'parametric-human/props/aids';
import { handSkin, patch, patchPoint, poseSkin } from '../src/solvers/hand-contact.mjs';

const { PI } = Math, degree = PI / 180, wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
// A straight corridor along z with walls at x = ±half, for a box from z0 to z1
// about the middle of the driven wheels.
const corridor = (half, z0, z1, wide) => (x, z, yaw, margin) => [[-wide, z0], [wide, z0], [wide, z1], [-wide, z1]].every(([a, b]) => Math.abs(x + a * Math.cos(yaw) - b * Math.sin(yaw)) < half - margin);
const slope = (x, z) => .3 * Math.min(1, Math.max(0, (z - 1) / 3.6));
const drives = {
  'a power chair through two tight bends': { vehicle: 'power_chair', route: [[0, 0], [0, 1.7], [-1.35, 1.7], [-1.35, 3.6]] },
  'a scooter that turns round in three goes': { vehicle: 'scooter', start: { x: .5, z: 0, yaw: 0 }, goal: { x: -.5, z: 0, yaw: PI }, free: corridor(1.3, -.27, .98, .33) },
  'up a ramp and a stop on top': { vehicle: 'power_chair', route: [[0, 0], { x: 0, z: 5.4, wait: 1 }, { x: 0, z: 7 }], ground: slope },
  'a three-wheeler in a corridor': { vehicle: 'scooter_3w', start: { x: .4, z: 0, yaw: 0 }, goal: { x: -.4, z: 0, yaw: PI }, free: corridor(1, -.27, .8, .27) },
};
const plans = Object.fromEntries(Object.entries(drives).map(([name, options]) => [name, planDrive(options)]));

test('a drive arrives where it was asked to and touches nothing on the way', () => {
  for (const [name, plan] of Object.entries(plans)) {
    const { route, goal, free } = drives[name], to = goal ?? { x: route.at(-1).x ?? route.at(-1)[0], z: route.at(-1).z ?? route.at(-1)[1] }, end = sampleDrive(plan, plan.duration);
    assert.ok(Math.hypot(end.axle.x - to.x, end.axle.z - to.z) < 1e-3, name);
    if (goal) assert.ok(Math.abs(wrap(end.yaw - goal.yaw)) < 1e-3, name);
    assert.ok(Math.abs(end.speed) < 1e-9 && end.phase === 'resting');
    if (free) for (let t = 0; t < plan.duration; t += .02) { const { axle, yaw } = sampleDrive(plan, t); assert.ok(free(axle.x, axle.z, yaw, 0), `${name} touches the wall at ${t.toFixed(2)}`); }
  }
  assert.ok(plans['a scooter that turns round in three goes'].reversals >= 2);
  // Facing elsewhere before and after, a chair turns on the spot and a scooter cannot.
  const spot = { startYaw: PI / 2, finalYaw: -PI / 2, route: [[0, 0], [0, 2]] }, plan = planDrive({ vehicle: 'power_chair', ...spot }), { axle, yaw } = sampleDrive(plan, plan.duration);
  assert.ok(Math.hypot(axle.x, axle.z - 2) < 1e-3 && Math.abs(yaw + PI / 2) < 1e-3 && plan.motion.marks.filter(m => m.kind === 'pivot').length === 2);
  assert.throws(() => planDrive({ vehicle: 'scooter', ...spot }), /cannot turn on the spot/);
});

test('speed is continuous and stays within the motor, with no wheel sliding sideways', () => {
  for (const [name, plan] of Object.entries(plans)) {
    const { wheels, drive } = plan.aid, h = 1e-3, ends = [['fixed', wheels.fixed], ['caster', wheels.casters], ['rear', wheels.rear], ['steered', wheels.steered]].filter(([, w]) => w)
      .flatMap(([part, w]) => (w.x ? [['_left', 1], ['_right', -1]] : [['', 0]]).map(([side, k]) => ({ part: part + side, x: k * w.x, z: w.z - wheels.fixed.z, trail: w.trail ?? 0, r: w.r })));
    // Where a tyre meets a level floor.
    const tyre = (s, { part, x, z, trail }) => {
      const steer = s.wheels[part].steer ?? 0, a = x + trail * Math.sin(steer), b = z - trail * Math.cos(steer), c = Math.cos(s.yaw), d = Math.sin(s.yaw);
      return [s.axle.x + a * c - b * d, s.axle.z + a * d + b * c];
    };
    let before = sampleDrive(plan, 0);
    for (let t = .01; t < plan.duration; t += .01) {
      const now = sampleDrive(plan, t);
      assert.ok(Math.abs(now.speed - before.speed) <= .01 * 1.02 * Math.max(drive.acceleration, drive.braking) + 1e-9, name + ' jumps at ' + t);
      before = now;
      if (plan.ground || Math.abs(now.speed) + Math.abs(now.turning) < .02) continue;
      const [a, b] = [t - h, t + h].map(u => sampleDrive(plan, u));
      for (const wheel of ends) {
        const p = tyre(a, wheel), q = tyre(b, wheel), v = [(q[0] - p[0]) / (2 * h), (q[1] - p[1]) / (2 * h)], heading = now.yaw + (now.wheels[wheel.part].steer ?? 0), size = Math.hypot(...v);
        const across = v[0] * Math.cos(heading) + v[1] * Math.sin(heading), ahead = v[1] * Math.cos(heading) - v[0] * Math.sin(heading), rolled = (b.wheels[wheel.part].spin - a.wheels[wheel.part].spin) / (2 * h) * wheel.r;
        // A caster that swings round is on its way, and may scrub a little.
        assert.ok(Math.abs(across) < .004 + .03 * size, `${name}: ${wheel.part} slides at ${across.toFixed(3)} m/s, t = ${t.toFixed(2)}`);
        assert.ok(Math.abs(ahead - rolled) < .004 + .03 * size, `${name}: ${wheel.part} spins at t = ${t.toFixed(2)}`);
      }
    }
  }
});

test('every wheel stands on its own floor on ramps, kerbs and cross slopes', () => {
  const kerb = (x, z) => z > 1.5 ? .05 : 0, sharp = (x, z) => Math.min(.3, Math.max(0, (z - 1) / 12)), across = (x, z) => .04 * Math.sin(1.7 * z) * Math.sin(2 * x + z);
  for (const [vehicle, ground] of [['power_chair', sharp], ['power_chair', kerb], ['power_chair', across], ['scooter', kerb], ['scooter', across], ['scooter_3w', sharp]]) {
    const plan = planDrive({ vehicle, ground, route: [[0, 0], [0, 2.2], [1.2, 3.4]] }), root = createAid(vehicle), hub = new Vector3(), axis = new Vector3();
    const hubs = Object.keys(plan.rolls).map(name => ({ name, r: plan.aid.wheels[{ caster: 'casters' }[name.split('_')[0]] ?? name.split('_')[0]].r }));
    for (let t = plan.moving.from; t < plan.moving.to; t += .04) {
      moveAid(root, sampleDrive(plan, t));
      for (const { name, r } of hubs) {
        const wheel = root.getObjectByName(name);
        wheel.updateWorldMatrix(true, false);
        hub.setFromMatrixPosition(wheel.matrixWorld);
        axis.setFromMatrixColumn(wheel.matrixWorld, 0);
        // The nearest that the rim comes to the floor, below zero inside it.
        const ahead = new Vector3(-axis.z, 0, axis.x).normalize(), up = ahead.clone().cross(axis).normalize();
        if (up.y < 0) up.negate();
        let gap = Infinity;
        for (let a = -1.5; a <= 1.5; a += .01) { const p = hub.clone().addScaledVector(ahead, r * Math.sin(a)).addScaledVector(up, -r * Math.cos(a)); gap = Math.min(gap, p.y - ground(p.x, p.z)); }
        assert.ok(Math.abs(gap) < .002, `${vehicle}: ${name} is ${(gap * 1e3).toFixed(1)} mm off the floor at ${t.toFixed(2)}`);
      }
    }
    root.userData.dispose();
  }
});

test('at the end the head goes down once at most, and everyone takes their own time', () => {
  const times = [];
  for (let seed = 0; seed < 12; seed++) {
    const plan = planDrive({ ...drives['a scooter that turns round in three goes'], seed }), { look, moving, duration, holds } = plan, dips = [];
    let low = Infinity, high = -Infinity, down = false;
    for (let t = moving.to - 2; t < duration; t += .05) {
      const p = look.pitch(t) / degree;
      if (!down) { low = Math.min(low, p); if (p > low + 4) { down = true; high = p; } } else { high = Math.max(high, p); if (p < high - 4) { down = false; dips.push(t); low = p; } }
    }
    assert.ok(dips.length <= 1, `seed ${seed}: dips end at ${dips.map(t => t.toFixed(1))}`);
    times.push(holds[0].from, duration - holds[0].to);
  }
  for (const list of [0, 1].map(k => times.filter((_, i) => i % 2 === k))) assert.ok(Math.max(...list) - Math.min(...list) > .3);
});

test('the hand always moves before the vehicle', () => {
  for (const [name, plan] of Object.entries(plans)) {
    const push = t => { const { control } = sampleDrive(plan, t); return plan.aid.joystick ? Math.hypot(control.forward, control.right) : Math.abs(control.lever); };
    const moving = t => { const s = sampleDrive(plan, t); return Math.abs(s.speed) + Math.abs(s.turning) > 1e-4; };
    let starts = 0;
    for (let t = .01; t < plan.duration; t += .01) {
      if (!moving(t) || moving(t - .01)) continue;
      starts++;
      assert.ok(push(t - .05) > .01, `${name} starts by itself at ${t.toFixed(2)}`);
      assert.ok(Math.max(sampleDrive(plan, t).held.left, sampleDrive(plan, t).held.right) === 1, 'nobody holds the control');
    }
    assert.equal(starts, name.startsWith('a power') ? 1 : name.startsWith('up') ? 2 : plan.reversals + 1, name);
    // The spring brings the control back when it is let go.
    assert.ok(push(plan.duration) < 1e-9 && push(0) < 1e-9);
  }
});

test('any moment can be asked for in any order', () => {
  const plan = plans['a power chair through two tight bends'], times = Array.from({ length: 40 }, (_, i) => plan.duration * ((i * 17) % 40) / 40), text = t => JSON.stringify(sampleDrive(plan, t));
  const first = times.map(text), again = JSON.stringify(sampleDrive(planDrive(drives['a power chair through two tight bends']), times[7]));
  times.toReversed().forEach((t, i) => assert.equal(text(t), first[times.length - 1 - i]));
  assert.equal(again, first[7]);
});

// Medians of ten expert drivers in their own chairs: Sorrento et al. 2011.
test('a standard turn takes about as long, and as few stick movements, as experts need', () => {
  const bend = planDrive({ vehicle: 'power_chair', route: [[0, 0], [0, 1.5], [-1.5, 1.5]] }), spin = planDrive({ vehicle: 'power_chair', start: { x: 0, z: 0, yaw: 0 }, goal: { x: 0, z: 0, yaw: PI } });
  const back = planDrive({ vehicle: 'power_chair', route: [[0, 0], { x: 0, z: -5, reverse: true }] });
  // A movement lasts from when the stick leaves the middle until it is back.
  const moves = plan => { let n = 0, out = false; for (let t = 0; t < plan.duration; t += .01) { const { forward, right } = sampleDrive(plan, t).control, now = Math.hypot(forward, right) > .05; if (now && !out) n++; out = now; } return n; };
  const time = plan => plan.moving.to - plan.moving.from;
  assert.ok(time(bend) > 3 && time(bend) < 6 && moves(bend) <= 2, `bend ${time(bend)}`);
  assert.ok(time(spin) > 3.5 && time(spin) < 7 && moves(spin) <= 2, `turn ${time(spin)}`);
  assert.ok(time(back) > 8 && time(back) < 14 && moves(back) <= 2, `back ${time(back)}`);
});

test('a bend next to a short straight is not crept through, and keeps its radius while the speed changes', () => {
  for (const vehicle of ['power_chair', 'scooter']) for (const route of [[[0, 0], [0, .65], [-2, .65]], [[0, 0], [0, 2], [-.65, 2]]]) {
    const plan = planDrive({ vehicle, route, turnRadius: .59 }), k = plan.motion.marks.findIndex(m => m.kind === 'arc'), bend = plan.motion.marks[k], piece = plan.motion.pieces[k], radius = Math.abs(piece.length / piece.turn);
    assert.ok(plan.duration < 10, `${vehicle} takes ${plan.duration.toFixed(1)} s`);
    for (let t = bend.from + 1; t < bend.to - 1; t += .05) { const { speed, turning } = sampleDrive(plan, t), as = speed / Math.abs(turning) / radius; assert.ok(Math.abs(as - 1) < .02, `${vehicle} bends at ${as.toFixed(2)} of its radius at ${t.toFixed(2)}`); }
  }
});

test('the way can be read by distance', () => {
  const plan = plans['a scooter that turns round in three goes'], { length } = samplePath(plan, 0), radius = plan.vehicle.base / Math.tan(plan.aid.tiller.turn * degree);
  let turned = 0, before = samplePath(plan, 0), changes = 0;
  for (let d = .01; d <= length; d += .01) {
    const now = samplePath(plan, d), ds = Math.hypot(now.x - before.x, now.z - before.z);
    assert.ok((now.direction !== before.direction || Math.abs(ds - .01) < .0015) && Math.abs(now.curvature) <= 1.001 / radius);
    turned += .01 * now.direction * now.curvature;
    if (now.direction !== before.direction) changes++;
    before = now;
  }
  assert.equal(changes, plan.reversals);
  assert.ok(Math.abs(turned - PI) < .03, `turned ${turned}`);
});

test('close to a wall the small corrections stay off it', () => {
  const free = corridor(.34, -.6, .6, .3), options = { vehicle: 'power_chair', start: { x: 0, z: 0, yaw: 0 }, goal: { x: 0, z: 9, yaw: 0 }, steadiness: 4 };
  const wide = planDrive(options), narrow = planDrive({ ...options, free }), away = plan => { let most = 0; for (let t = 0; t < plan.duration; t += .02) most = Math.max(most, Math.abs(sampleDrive(plan, t).axle.x)); return most; };
  assert.ok(away(wide) > .03 && away(narrow) > .002 && narrow.motion.sway.length === wide.motion.sway.length);
  for (let t = 0; t < narrow.duration; t += .02) { const { axle, yaw } = sampleDrive(narrow, t); assert.ok(free(axle.x, axle.z, yaw, 0)); }
});

test('a way that cannot be driven says why', () => {
  const start = { x: 0, z: 0, yaw: 0 }, wall = (x, z, yaw, margin) => z + 1 + margin < 3 || 'the wall';
  const fails = (options, reason) => { try { planDrive(options); } catch (error) { assert.equal(error.reason, reason, error.message); return error; } assert.fail('expected ' + reason); };
  const blocked = fails({ vehicle: 'power_chair', start, goal: { x: 0, z: 4, yaw: 0 }, free: wall }, 'goal');
  assert.equal(blocked.hit, 'the wall');
  // A thin wall across the way, between two places that are free.
  const thin = (x, z, yaw, margin) => Math.abs(z - 2) > .62 + margin || 'the gate';
  const stuck = fails({ vehicle: 'power_chair', start, goal: { x: 0, z: 4, yaw: 0 }, free: (x, z, yaw, margin) => Math.abs(x) + margin < .4 && z - margin > -.4 ? thin(x, z, yaw, margin) : 'the side', search: { calls: 1e6 } }, 'blocked');
  assert.ok(stuck.nearest.z > .8 && stuck.nearest.z < 1.4 && stuck.nearest.pieces.length && stuck.hit === 'the gate', JSON.stringify(stuck.nearest));
  fails({ vehicle: 'power_chair', route: [[0, 0], [0, 4]], free: thin }, 'blocked');
  assert.throws(() => planDrive({ vehicle: 'scooter', route: [[0, 0], [0, 1], [.5, 1]] }), /Not enough room to turn/);
  assert.throws(() => planDrive({ vehicle: 'wheelchair', route: [[0, 0], [0, 1]] }), /has no `drive`/);
  assert.throws(() => planDrive({ vehicle: 'power_chair', hands: { right: 'none' }, route: [[0, 0], [0, 2]] }), /side: 'left'/);
  assert.throws(() => planDrive({ vehicle: 'scooter', hands: { left: 'push', right: 'push' }, route: [[0, 0], [0, 2]] }), /at least one hand/);
});

test('of several goals the nearer one is taken, unless it costs too much', () => {
  const start = { x: 0, z: 0, yaw: 0 }, near = { x: 0, z: 2, yaw: 0 }, far = { x: 0, z: 4, yaw: 0 };
  assert.equal(planDrive({ vehicle: 'scooter', start, goal: [far, near] }).goal, near);
  const shy = { ...near, penalty: 5 };
  assert.equal(planDrive({ vehicle: 'scooter', start, goal: [far, shy] }).goal, far);
});

test('the rims of a wheelchair can take a way that was found', () => {
  const start = { x: 0, z: 0, yaw: 0 }, goal = { x: 1.5, z: 3, yaw: 0 }, post = (x, z, yaw, margin) => Math.hypot(x - .7, z - 1.5) > .75 + margin || 'the post';
  const { points, pieces } = findWay({ start, goals: [goal], radius: 0, pivots: true, reverse: false, sweep: .9, free: post });
  assert.ok(pieces.length > 3 && pieces.every(p => !p.length || !p.turn));
  assert.ok(Math.hypot(points.at(-1).x - goal.x, points.at(-1).z - goal.z) < 1e-6);
  for (let i = 1; i < points.length; i++) for (let u = 0; u <= 1; u += .05) assert.ok(Math.hypot(points[i - 1].x + u * (points[i].x - points[i - 1].x) - .7, points[i - 1].z + u * (points[i].z - points[i - 1].z) - 1.5) > .74);
});

test('your own record drives as well', () => {
  const chair = readAid('power_chair'), own = { ...chair, id: 'mine', label: 'My chair', wheels: { fixed: { x: .25, z: -.3, r: .16 }, casters: { x: .22, z: .2, r: .1, trail: .05 } }, joystick: { at: [.27, .74, .3], height: .06, radius: .02, tilt: 18 }, drive: { speed: 1.2, acceleration: .5, braking: .7, turning: 60 } };
  const plan = planDrive({ vehicle: own, route: [[0, 0], [0, 2], [2, 2]] });
  assert.equal(plan.roles.left.role, 'drives');
  for (let t = 0; t < plan.duration; t += .05) { const s = sampleDrive(plan, t); assert.ok(s.speed <= 1.2 && Math.abs(s.turning) <= 60 * degree + 1e-9 && !('rear_left' in s.wheels)); }
});

const folder = process.env.HUMAN_BASES, bases = folder ? (await readdir(folder)).filter(file => file.endsWith('_base.glb')) : [];
// Every drive with two bodies, each body with two drives.
const [chair, turn, ramp, three] = Object.keys(plans), tall = { build: 'soft', stature: 'tall', morphs: { height_delta: 1 } }, short = { build: 'lean', stature: 'short', morphs: { height_delta: -1 } };
const pairs = { female_base: [[{}, [chair, three]], [tall, [turn, ramp]], [short, [turn, three]]], male_base: [[{}, [ramp]], [tall, [chair]], [short, [turn]]] };

// The skin of the posed figure against the control of the light model.
const models = {}, model = (aid, name) => { const root = createAid(aid); root.updateMatrixWorld(true); return { root, rest: root.getObjectByName(name).matrixWorld.clone().invert() }; };
function gaps(human, plan, state) {
  const { joystick, tiller } = plan.aid, out = {}, name = joystick ? 'joystick' : 'tiller', { root, rest } = models[plan.aid.id + plan.aid.joystick?.at[0]] ??= model(plan.aid, name);
  moveAid(root, state);
  root.updateMatrixWorld(true);
  // Where a point of the control is now, given where it is on a vehicle at rest.
  const place = p => p.applyMatrix4(rest).applyMatrix4(root.getObjectByName(name).matrixWorld);
  for (const side of ['left', 'right']) {
    const free = state.hands[side].held < 1;
    if (free && !state.hands[side].held) continue;
    const skin = handSkin(human.skeleton, side), { hand } = skin.model;
    poseSkin(skin, skin.model.measure());
    const spot = name => patchPoint(skin, patch(skin, name)).applyMatrix4(hand.matrixWorld), about = ({ axis, angle }, p) => p.applyAxisAngle(new Vector3(...axis), angle);
    if (joystick) {
      const knob = place(new Vector3(0, joystick.height - joystick.radius, 0).add(new Vector3(...joystick.at)));
      if (free) {
        // On the way nothing goes into the knob or its stem.
        const foot = place(new Vector3(...joystick.at)), line = new Line3(foot, knob), p = new Vector3(), near = new Vector3();
        let least = Infinity;
        for (let i = 0; i < skin.count; i++) { p.fromArray(skin.posed, 3 * i).applyMatrix4(hand.matrixWorld); least = Math.min(least, p.distanceTo(knob) - joystick.radius, line.closestPointToPoint(p, true, near).distanceTo(p) - .7 * joystick.radius); }
        out[side] = Math.max(0, -least);
        continue;
      }
      out[side] = Math.max(...({ pinch: ['thumb.pad', 'index.pad'], finger: ['index.pad'], palm: ['palm'] })[plan.roles[side].grip].map(name => Math.abs(spot(name).distanceTo(knob) - joystick.radius)));
    } else {
      const k = side === 'left' ? 1 : -1, { grips, lever } = tiller;
      const [a, b] = [-.06, .06].map(d => place(new Vector3(k * grips.x, grips.y, grips.z + d))), along = b.clone().sub(a), size = along.lengthSq(), p = new Vector3();
      let least = Infinity;
      for (let i = 0; i < skin.count; i++) { p.fromArray(skin.posed, 3 * i).applyMatrix4(hand.matrixWorld).sub(a); least = Math.min(least, p.addScaledVector(along, -Math.min(1, Math.max(0, p.dot(along) / size))).length() - grips.radius); }
      if (free) { out[side] = Math.max(0, -least); continue; }
      const pivot = new Vector3(k * lever.at[0], lever.at[1], lever.at[2]), pad = about(state.parts.lever_left, new Vector3(k * lever.pad[0], lever.pad[1], lever.pad[2])).add(pivot), aside = about(state.parts.lever_left, new Vector3(.008, 0, 0));
      const [c, d] = [-1, 1].map(end => place(pad.clone().addScaledVector(aside, end))), line = d.clone().sub(c), tip = spot('thumb.pad').sub(c);
      out[side] = Math.max(Math.abs(least), Math.abs(tip.addScaledVector(line, -Math.min(1, Math.max(0, tip.dot(line) / line.lengthSq()))).length() - .007));
    }
  }
  return out;
}

for (const file of bases) test(`hands stay on the control at the extremes of build, ${file}`, { skip: !folder && 'set HUMAN_BASES' }, async t => {
  for (const [identity, names] of pairs[file.replace('.glb', '')] ?? []) await t.test(JSON.stringify(identity), async () => {
    const human = assembleHuman(await loadHuman(join(folder, file)), identity);
    for (const name of names) {
      const plan = plans[name], driver = fitDriver(human, plan);
      assert.deepEqual(checkDriver(human, driver, plan, { step: .5 }), [], name);
      // Closely while the hands come and go.
      const times = [], { from, to } = plan.holds[0];
      for (let time = .1; time < plan.duration; time += time > from - 1.4 && time < from || time > to && time < to + 1.4 ? .12 : .6) times.push(time);
      let worst = 0, when = 0;
      for (const time of times) for (const gap of Object.values(gaps(human, plan, evaluateDrive(human, driver, plan, time)))) if (gap > worst) { worst = gap; when = time; }
      assert.ok(worst < .002, `${name}: ${(worst * 1e3).toFixed(1)} mm at ${when}`);
      // The hands do not jump, and a second look at a moment gives the same.
      const wrist = u => { evaluateDrive(human, driver, plan, u); return ['l', 'r'].map(s => human.bones['hand_' + s].getWorldPosition(new Vector3())); }, dt = 1 / 30;
      let last = null, fastest = 0;
      for (let time = .5; time < 4; time += dt) { const now = wrist(time); if (last) now.forEach((p, i) => { fastest = Math.max(fastest, p.distanceTo(last[i]) / dt); }); last = now; }
      assert.ok(fastest < 3, `${name}: a hand at ${fastest.toFixed(1)} m/s`);
      const one = wrist(3.21); wrist(9); wrist(3.21).forEach((p, i) => assert.ok(p.distanceTo(one[i]) < 1e-6));
    }
    human.dispose();
  });
});

test('three ways to hold the stick, either side, one hand on a tiller, a still and a switch', { skip: !folder && 'set HUMAN_BASES' }, async () => {
  const human = assembleHuman(await loadHuman(join(folder, bases[0])));
  for (const grip of ['finger', 'pinch', 'palm']) for (const side of ['left', 'right']) {
    const plan = planDrive({ vehicle: 'power_chair', side, grip, route: [[0, 0], [0, 1.5], [1.5, 1.5]] }), driver = fitDriver(human, plan);
    for (let time = 2; time < plan.duration; time += .4) for (const gap of Object.values(gaps(human, plan, evaluateDrive(human, driver, plan, time)))) assert.ok(gap < .002, `${grip} ${side} ${gap}`);
  }
  const alone = planDrive({ vehicle: 'scooter', hands: { right: 'none' }, route: [[0, 0], [0, 2.5]] }), driver = fitDriver(human, alone);
  assert.deepEqual([alone.roles.left.role, alone.roles.right.role], ['drives', 'rests']);
  assert.deepEqual(checkDriver(human, driver, alone, { step: .5 }), []);
  assert.equal(evaluateDrive(human, driver, alone, 3).hands.right.held, 0);
  // As tight as it goes: a hand that cannot follow the bar to its stop leaves it in time.
  const lock = planDrive({ vehicle: 'scooter', turnRadius: readVehicle('scooter').tightest, route: [[0, 0], [0, 2], [2, 2]] }), both = fitDriver(human, lock), wrists = () => ['l', 'r'].map(s => human.bones['hand_' + s].getWorldPosition(new Vector3()));
  const left = { left: 0, right: 0 };
  let last = null, fastest = 0;
  assert.deepEqual(checkDriver(human, both, lock, { step: .5 }), []);
  for (let time = lock.moving.from; time < lock.moving.to; time += 1 / 30) {
    const state = evaluateDrive(human, both, lock, time), now = wrists();
    if (last) now.forEach((p, i) => { fastest = Math.max(fastest, p.distanceTo(last[i]) * 30); });
    last = now;
    for (const side in left) { left[side] += state.hands[side].held < 1; assert.ok(state.hands[side].held < 1 || state.hands[side].orientationError < 2 * degree, `the ${side} wrist is bent too far`); }
  }
  assert.ok(Math.max(left.left, left.right) > 0 && Math.min(left.left, left.right) === 0 && fastest < 3, JSON.stringify({ left, fastest }));
  // No route at all: the bar at 30 degrees and the lever pushed ahead.
  const still = poseDriver(human, driver, { control: { tiller: 30 * degree, lever: 1 } });
  assert.ok(still.hands.left.held === 1 && still.hands.left.reached);
  // Capsules hold all of the skin, whatever the pose.
  const capsules = bodyCapsules(human).map(({ a, b, radius }) => ({ line: new Line3(new Vector3(...a), new Vector3(...b)), radius })), point = new Vector3(), near = new Vector3();
  human.root.traverse(mesh => {
    if (!mesh.isSkinnedMesh || mesh.material.name !== 'Human_skin') return;
    for (let i = 0; i < mesh.geometry.attributes.position.count; i += 23) { mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld); assert.ok(Math.min(...capsules.map(({ line, radius }) => line.closestPointToPoint(point, true, near).distanceTo(point) - radius)) < .012); }
  });
  // The armrests go to the height of this forearm, and take the stick along.
  const climb = plans[ramp], rider = fitDriver(human, climb), { bones } = human, up = new Vector3(0, 1, 0), turn = new Quaternion();
  const see = time => {
    const state = evaluateDrive(human, rider, climb, time), { position, armrests, quaternion, pitch } = state;
    return { pitch: pitch / degree, elbow: bones.lowerarm_r.getWorldPosition(new Vector3()).y - position.y - climb.aid.seat.arms.y - armrests, hand: new Quaternion().copy(quaternion).invert().multiply(bones.hand_r.getWorldQuaternion(turn)), lean: Math.asin(up.clone().applyQuaternion(bones.spine_03.getWorldQuaternion(turn)).z) / degree };
  };
  const level = see(climb.moving.from - .3), start = climb.moving.from - .12, steep = see([...Array(60)].map((_, i) => i * .15).find(t => sampleDrive(climb, t).pitch > 4.5 * degree) + 1.2);
  assert.ok(Math.abs(level.elbow - .045 * rider.scale) < .012, `the forearm is ${((level.elbow - .045 * rider.scale) * 100).toFixed(1)} cm off the armrest`);
  // The hand leans on the stick before the stick gives.
  assert.ok(Math.abs(sampleDrive(climb, start - .02).control.forward) < .01 && see(start - .02).hand.angleTo(level.hand) > 2 * degree);
  // On a slope the trunk stays nearer the upright than the seat.
  assert.ok(Math.abs(steep.lean - level.lean) < .5 * steep.pitch, `${level.lean} ${steep.lean}`);
  // A switch beside a counter, pressed with the free hand.
  const visit = planDrive({ vehicle: 'power_chair', route: [[0, 0], { x: 0, z: 2, press: { side: 'left', point: [.35, 1, 2.45], normal: [0, 0, -1] } }] }), seated = fitDriver(human, visit);
  let nearest = Infinity;
  for (let time = visit.moving.to; time < visit.duration; time += .05) { evaluateDrive(human, seated, visit, time); const skin = handSkin(human.skeleton, 'left'); poseSkin(skin, skin.model.measure()); nearest = Math.min(nearest, patchPoint(skin, patch(skin, 'index.tip')).applyMatrix4(skin.model.hand.matrixWorld).distanceTo(new Vector3(.35, 1, 2.45))); }
  assert.ok(nearest < .002, `${(nearest * 1e3).toFixed(1)} mm from the switch`);
  human.dispose();
});
