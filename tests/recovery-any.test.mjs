import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { groundSlope, groundStairs, planFootsteps, planPassenger, vehicleMotion } from 'parametric-human/solvers';
import { carriedLoad } from 'parametric-human/solvers/carrying';
import { readObstacles } from 'parametric-human/solvers/obstacles';
import { evaluateBalanceRecovery, planBalanceRecovery } from 'parametric-human/solvers/recovery';
import { capture } from '../src/solvers/capture.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const human = assembleHuman(syntheticHuman()), { skeleton } = human, sides = ['left', 'right'], degree = Math.PI / 180;
const walk = options => planFootsteps({ skeleton, targetPos: { x: 0, z: 9 }, seed: 3, ...options }), level = walk();
const at = name => human.bones[name].getWorldPosition(new Vector3());
const shove = (angle, size, more) => ({ type: 'push', force: { x: size * Math.sin(angle * degree), z: size * Math.cos(angle * degree) }, ...more });
// The least distance of a line from another one.
const apart = (a, b, c, d) => { let least = Infinity; const v = d.clone().sub(c); for (let i = 0; i <= 6; i++) { const p = a.clone().lerp(b, i / 6), u = Math.min(1, Math.max(0, p.clone().sub(c).dot(v) / v.lengthSq())); least = Math.min(least, p.distanceTo(c.clone().addScaledVector(v, u))); } return least; };

// Everything that nobody could do, over the whole of a fright. The faults it has caught: a foot that raced round the other one at 26 m/s,
// or a metre too far and back; hips that sank to half their height for a landing beyond the reach of the leg; a hand on its way
// back from a rail, and an elbow over it, that went half a metre in one frame.
function humanly(plan, said, { fast = 13, ground = () => 0 } = {}) {
  const names = ['pelvis', 'head', ...['l', 'r'].flatMap(s => ['lowerarm_', 'hand_', 'thigh_', 'calf_', 'foot_', 'ball_'].map(n => n + s))], step = 1 / 60, slips = plan.events.filter(e => e.type === 'slip').map(e => e.side), until = Math.min(plan.duration, Math.max(...plan.events.map(e => e.at)) + 2.4);
  let last, kept;
  for (let t = plan.from - .05; t < until; t += step) {
    const { planted, feet } = evaluateBalanceRecovery(skeleton, plan, t); human.root.updateMatrixWorld(true);
    const now = Object.fromEntries(names.map(name => [name, at(name)])), when = `${said}, ${(t - plan.from).toFixed(2)} s after it began: `;
    if (!kept && t > plan.from + .7) kept = [t, now];
    if (last) for (const name of names) { const speed = now[name].distanceTo(last[name]) / step; assert.ok(speed < (/pelvis|head|thigh/.test(name) ? 6 : fast), `${when}${name} at ${speed.toFixed(1)} m/s`); }
    const floor = Math.min(...sides.map(side => ground(now['foot_' + side[0]])));
    assert.ok(now.pelvis.y - floor > .52 * plan.legLength, `${when}hips at ${(now.pelvis.y - floor).toFixed(2)}`);
    assert.ok(apart(now.calf_l, now.foot_l, now.calf_r, now.foot_r) > .04, when + 'a shin in the other one');
    assert.ok(apart(now.lowerarm_l, now.hand_l, now.lowerarm_r, now.hand_r) > .05, when + 'an arm in the other one');
    now.flat = {};
    for (const side of sides) {
      const ball = now['ball_' + side[0]], reach = now['thigh_' + side[0]].distanceTo(now['foot_' + side[0]]) - now['thigh_' + side[0]].distanceTo(now['calf_' + side[0]]) - now['calf_' + side[0]].distanceTo(now['foot_' + side[0]]);
      assert.ok(ball.y - ground(ball) > -.03, `${when}the ${side} foot is ${(ground(ball) - ball.y).toFixed(3)} in the floor`);
      assert.ok(reach < .004, `${when}the ${side} foot is ${reach.toFixed(3)} beyond its leg`);
      now.flat[side] = planted[side] && Math.abs(feet[side].pitch) < .01;
      if (now.flat[side] && last?.flat[side] && !slips.includes(side)) assert.ok(Math.hypot(ball.x - last['ball_' + side[0]].x, ball.z - last['ball_' + side[0]].z) < .012, `${when}the ${side} foot slides`);
    }
    last = now;
  }
  // Read again after the end, the same moment looks the same.
  evaluateBalanceRecovery(skeleton, plan, kept[0]); human.root.updateMatrixWorld(true);
  for (const name of names) assert.ok(at(name).distanceTo(kept[1][name]) < 1e-7, `${said}: ${name} is elsewhere when it is read again`);
}

// The fault: a severe shove threw the walker down in every direction but straight ahead, or dragged one leg through the other.
test('a severe shove from any side is caught, by feet that go where feet can go', () => {
  for (let angle = 0; angle < 360; angle += 45) for (const [k, moment] of [2.05, 2.31, 2.57, 2.83].entries()) {
    const size = angle % 180 ? 200 : 300, plan = planBalanceRecovery({ skeleton, route: level, events: [shove(angle, size, { at: moment })] }), said = `${size} N at ${angle} degrees at ${moment} s`;
    assert.ok(Math.hypot(plan.end.x, plan.end.z) < 2.5, `${said} ends ${JSON.stringify(plan.end)} away`);
    if (k % 2 === (angle / 45) % 2) humanly(plan, said);
  }
});

// The fault: a search that saves people from leans no young adult got up from, or gives up on ones that all of them did.
test('one step saves somebody who is let go from about the leans that people recover from', () => {
  // Telonio and others 2005: the greatest lean, seconds until the leg moves, and how the ankles hold the body at first.
  for (const [name, dir, lean, react, edge] of [['ahead', [1, 0], 30.9, .153, .15], ['to the side', [0, 1], 23.1, .215, .12], ['back', [-1, 0], 16.4, .206, .05]]) {
    const w = Math.sqrt(9.81), saves = angle => {
      const x = Math.sin(angle * degree), d = dir.map(k => k * (edge + (x - edge) * Math.exp(w * react)));
      return !capture({ w, leg: .849, d, c: dir.map(k => k * x), feet: { left: [0, 0], right: [0, 0] }, depth: 1, sides: () => sides, beats: (k, side) => ({ base: [0, side === 'left' ? .18 : -.18], way: [0, 0], air: .24, both: 0, run: [0, 0] }), room: { ahead: .15, across: .05 } }).falls;
    };
    let most = 0;
    for (let angle = 4; angle < 50; angle += .5) if (saves(angle)) most = angle;
    assert.ok(most > .65 * lean && most < 1.1 * lean, `${name} one step saves from ${most} degrees, people from ${lean}`);
  }
});

const random = seed => { let a = seed; return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; };
test('frights drawn at random, on stairs, slopes and kerbs, beside walls and rails, look like something people do', () => {
  let caught = 0, all = 0;
  for (const kind of ['level', 'stairs', 'kerb', 'slope', 'wall', 'rail', 'run']) for (let seed = 1; seed <= 3; seed++) {
    const draw = random(100 * seed + kind.length), between = (a, b) => a + (b - a) * draw(), events = [], options = {}, more = {};
    let moment = between(1.7, 2.8), ground;
    if (kind === 'stairs') ground = groundStairs({ rise: seed % 2 ? .16 : -.16, run: .29, count: 9, start: between(1.3, 2.1) });
    if (kind === 'slope') ground = groundSlope({ pitch: seed % 2 ? 7 : -7 });
    if (kind === 'kerb') { const x = between(.25, .5), side = seed % 2 ? 1 : -1; ground = p => side * p > x ? -.13 : 0; }
    if (kind === 'wall' || kind === 'rail') { const x = (seed % 2 ? 1 : -1) * between(.5, 1); more.obstacles = readObstacles([{ from: { x, z: -3 }, to: { x, z: 12 }, rail: kind === 'rail' }]); }
    if (kind === 'run') { Object.assign(options, { gait: 'auto', speed: 3.1, targetPos: { x: 0, z: 22 } }); moment += 1.6; }
    for (let k = 0; k < 1 + seed % 2; k++, moment += between(.4, 1.2)) events.push({ ...[{ type: 'trip' }, { type: 'slip' }, shove(between(0, 360), between(80, 220)), shove(between(0, 360), between(80, 220))][Math.floor(4 * draw())], at: moment });
    const said = `${kind} ${seed}, ${JSON.stringify(events)}`, route = walk({ ...options, ...ground && { ground } });
    all++;
    let plan;
    try { plan = planBalanceRecovery({ skeleton, route, events, ...more }); } catch (error) { if (!error.fall) throw error; continue; }
    caught++; humanly(plan, said, { fast: kind === 'run' ? 15 : 13, ground: ground ? p => route.ground.height(p.x, p.z) : undefined });
  }
  assert.ok(caught > .8 * all, `only ${caught} of ${all} are caught`);
});

// The faults: a heavy pack changed nothing, and arms that hold something were thrown up.
test('a pack changes how the body takes a shove, and arms that hold something keep it', () => {
  const event = shove(180, 200, { at: 2.3 }), far = route => { const plan = planBalanceRecovery({ skeleton, route, person: { mass: 70 }, events: [event] }); let most = 0; for (let t = 2.3; t < 4.5; t += .05) most = Math.max(most, Math.abs(plan.read.turnZ(t))); humanly(plan, 'with a load'); return most; };
  const [light, pack] = [walk(), walk({ carrying: { share: .3, behind: -.22 } })].map(far);
  assert.ok(Math.abs(pack - light) > .005, `the trunk turns by ${light} without and ${pack} with a pack`);
  // A load with its gait weighs as much as the bare one. The fault: it counted as nothing.
  const boxed = walk({ carrying: carriedLoad({ as: 'box', share: .2 }) }), [box, bare, none] = [boxed, { ...boxed, carrying: { share: .2, above: .1, behind: -.18 } }, { ...boxed, carrying: undefined }].map(far);
  assert.equal(box, bare);
  assert.ok(Math.abs(box - none) > .003, `the trunk turns by ${none} without the weight of the box and ${box} with it`);
  const route = walk({ armSwing: { left: false, right: true } }), plan = planBalanceRecovery({ skeleton, route, events: [event] }), bends = side => { let least = 9, most = 0; for (let t = 2.3; t < 3.3; t += .05) { evaluateBalanceRecovery(skeleton, plan, t); human.root.updateMatrixWorld(true); const s = side[0], bend = at('lowerarm_' + s).sub(at('upperarm_' + s)).angleTo(at('hand_' + s).sub(at('lowerarm_' + s))); least = Math.min(least, bend); most = Math.max(most, bend); } return most - least; };
  assert.ok(bends('left') < .05 && bends('right') > .2, `the elbows move by ${bends('left')} and ${bends('right')}`);
});

// The fault: jolt after jolt, the foot that has just landed goes up again at once while the other one stands.
test('jolted again and again in a tram people take one foot after the other', () => {
  const rises = x => { const u = Math.min(1, Math.max(0, x)); return u * u * (3 - 2 * u); };
  let steps = 0, twice = 0;
  for (const yaw of [0, 90, 180]) {
    const ride = vehicleMotion('tram', { legs: [{ speed: 8, seconds: 12 }], seed: 1, speed: 8 });
    const motion = { ...ride, at: t => { const a = ride.at(t); let push = 0; for (const from of [2, 3.2]) push += 2.4 * (rises((t - from) / .15) - rises((t - from - .5) / .15)); a.x += push * Math.sin(yaw * degree); a.z += push * Math.cos(yaw * degree); return a; } };
    const plan = planPassenger({ human, motion, hold: 'strap', seed: 1 }), all = (plan.balance?.steps ?? plan.steps ?? []).filter(s => !s.back);
    steps += all.length;
    all.forEach((s, i) => { const before = all[i - 1]; if (before?.side === s.side && s.lift - before.land < 1) twice++; });
  }
  assert.ok(steps > 0 && twice === 0, `${twice} of ${steps} steps with the same foot again`);
});
