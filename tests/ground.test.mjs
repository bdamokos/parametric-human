import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import {
  assessRoute, evaluateLocomotionPose, footprintsAt, groundCobbles, groundHeightfield, groundSlope, groundStairs,
  measureLegLength, planFootsteps, pressFootprints, typicalWalker,
} from 'parametric-human/solvers';
import { loadHuman } from 'parametric-human/node';
import { plainSole, readGround, restSole } from '../src/solvers/ground.mjs';
import { rigFor } from '../src/solvers/locomotion-rig.mjs';
import { rollPoint } from '../src/shared/sole-profile.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const legLength = .82, deg = 180 / Math.PI;
const sole = plainSole(legLength);
const rest = (height, x = 0, z = 0, yaw = 0) => restSole(sole, readGround(height), x, z, yaw);

test('a sole rests on a plane, bridges stones and hangs over an edge', () => {
  for (const [pitch, roll] of [[8, 0], [-10, 0], [0, 7], [5, -4]]) {
    const plane = (x, z) => Math.tan(pitch / deg) * z + Math.tan(roll / deg) * x + .3;
    const r = rest(plane, .2, .4);
    assert.ok(Math.abs(r.height - plane(.2, .4)) < 1e-6 && r.support === 1);
    assert.ok(Math.abs(r.along - Math.tan(pitch / deg)) < 1e-6 && Math.abs(r.across - Math.tan(roll / deg)) < 1e-6);
  }
  // Turned across the slope, its pitch becomes a roll.
  const turned = rest((x, z) => .1 * z, 0, 0, Math.PI / 2);
  assert.ok(Math.abs(turned.along) < 1e-6 && Math.abs(turned.across - .1) < 1e-6);
  const edge = z => (_, at) => at < z ? .15 : 0;
  assert.ok(rest(edge(.3)).support === 1 && Math.abs(rest(edge(.3)).height - .15) < 1e-9);
  const over = rest(edge(.12));
  assert.ok(over.support > .5 && over.support < .9 && Math.abs(over.height - .15) < .005 && Math.abs(over.along) < .01);
  const stones = groundCobbles({ start: -1 }), on = rest(stones, .05, .3);
  for (const p of sole.points) if (p.y < 0) assert.ok(on.height + on.across * p.x + on.along * p.z - stones(.05 + p.x, .3 + p.z) > -.002);
});

test('ground comes as a callback, an object or a grid, and a poor one is refused', () => {
  const stairs = groundStairs({ rise: .17, run: .3, count: 3, start: 1 });
  assert.deepEqual([.99, 1, 1.31, 1.61, 9].map(z => +stairs(0, z).toFixed(2)), [0, .17, .34, .51, .51]);
  const field = groundHeightfield({ heights: [0, 0, .2, .2], columns: 2, rows: 2, width: 2, depth: 2 });
  assert.ok(Math.abs(field(0, 0) - .1) < 1e-9 && field(0, 5) === .2);
  const at = readGround({ height: () => ({ height: .1, friction: .3 }), sink: .02 }).at(0, 0);
  assert.deepEqual([at.height, at.friction, at.sink, at.normal[1]], [.1, .3, .02, 1]);
  for (const ground of [{}, { height: () => NaN }, { height: () => 0, friction: 0 }, { height: () => 0, sink: 1 }, { height: () => 0, normal: [0, -1, 0] }])
    assert.throws(() => planFootsteps({ legLength, targetPos: { x: 0, z: 3 }, ground }));
});

test('footholds fall whole on the treads and the stride adapts before them', () => {
  for (const rise of [.17, -.17]) {
    const plan = planFootsteps({ legLength, targetPos: { x: 0, z: 5 }, ground: groundStairs({ rise, run: .29, count: 5, start: 1.4 }) });
    for (const { to } of plan.steps) assert.ok(to.rest.support > .7 && Math.abs(to.rest.along) < .02, rise + ' at ' + to.position.z);
    const heights = plan.steps.map(s => Math.round(s.to.rest.height / rise));
    for (let i = 1; i < heights.length; i++) assert.ok(heights[i] - heights[i - 1] <= 1 && heights[i] >= heights[i - 1]);
    assert.ok(plan.steps.at(-1).to.position.z === 5);
  }
  // One tread at a time at any age, with the same beat on low and high risers.
  for (const age of [25, 80]) for (const rise of [.12, -.12, .19, -.19]) for (const start of [.8, 1.05]) {
    const plan = planFootsteps({ legLength, targetPos: { x: 0, z: 4 }, variability: 0, walker: { age }, ground: groundStairs({ rise, run: .27, count: 5, start }) });
    for (const step of plan.steps) assert.ok(Math.abs(step.rise) < 1.1 * Math.abs(rise) && Math.abs(step.to.rest.along) < .02 && step.slip === 0);
    const flight = plan.steps.filter(s => Math.abs(s.rise) > .1).slice(1, 4);
    if (age === 25) for (const { duration } of flight) assert.ok(Math.abs(duration - (rise > 0 ? .60 : .56)) < .03, rise + ' takes ' + duration);
  }
  // A stair somebody comes up with a stiff or weak left leg: the good foot
  // leads and the other joins it. Going down it is the other way round.
  const weaker = { side: 'left', strength: .4 };
  for (const [rise, leads] of [[.17, 'right'], [-.17, 'left']]) {
    const plan = planFootsteps({ legLength, targetPos: { x: 0, z: 4.2 }, variability: 0, walker: { weaker }, ground: groundStairs({ rise, run: .29, count: 4 }) });
    const changes = plan.steps.filter((s, i) => i && Math.abs(s.to.rest.height - s.support.rest.height) > .1);
    assert.equal(changes.length, 4);
    for (const step of changes) assert.equal(step.side, leads);
  }
});

// Shoes do not fit in the middle of a tread. A figure that insists hangs with
// its heels in the air.
test('a stop or a start on a tread moves to where both shoes fit, and says so', () => {
  for (const rise of [.17, -.17]) for (const share of [.1, .3, .5, .6, .9]) {
    const ground = groundStairs({ rise, run: .29, count: 6 }), z = 1 + .29 * (2 + share);
    const stop = planFootsteps({ legLength, targetPos: { x: 0, z }, ground }), start = planFootsteps({ legLength, startPos: { x: 0, z }, targetPos: { x: 0, z: 5 }, ground });
    for (const [feet, moved, at] of [[stop.steps.slice(-2).map(s => s.to), stop.moved.stop, stop.targetPos], [[start.steps[0].from, start.steps[0].support], start.moved.start, start.startPos]]) {
      for (const { rest } of feet) assert.ok(rest.support > .6 && Math.abs(rest.along) < .02, `${rest.support} of the sole rests ${share} along the tread`);
      assert.ok(Math.abs(moved) <= .18 && Math.abs(at.z - z - moved) < 1e-9, 'moved ' + moved);
    }
  }
  assert.deepEqual(planFootsteps({ legLength, targetPos: { x: 0, z: 3 }, ground: () => 0 }).moved, { start: 0, stop: 0 });
});

test('odd routes and grounds hold up', () => {
  const human = assembleHuman(syntheticHuman()), { skeleton } = human;
  // Nowhere to go, on a raised floor: stand still on it.
  for (const height of [0, 1]) {
    const plan = planFootsteps({ skeleton, targetPos: { x: 0, z: 0 }, ground: () => height });
    const { pelvis, feet } = evaluateLocomotionPose(skeleton, plan, 0);
    assert.ok(pelvis.y > height + .5 && feet.left.planted);
    assert.equal(assessRoute(skeleton, plan).clearance, null);
  }
  // A frame does not depend on the frames asked for before it.
  const stairs = () => planFootsteps({ skeleton, targetPos: { x: 0, z: 4 }, ground: groundStairs() });
  for (const step of stairs().steps.slice(1, 7)) {
    const plan = stairs(), time = (step.lift + step.land) / 2, ankle = () => evaluateLocomotionPose(skeleton, plan, time).feet[step.side].ankle.clone();
    assert.ok(ankle().distanceTo(ankle()) < 1e-9);
  }
  // Sharp turns at a waypoint: the feet take turns and land clear of each other.
  for (const route of [
    { targetPos: { x: 1.7, z: 2.6 }, waypoints: [{ x: -.5, z: 1.3 }, { x: .2, z: 0 }] },
    { targetPos: { x: 2.4, z: .8 }, waypoints: [{ x: -1.8, z: -.8 }], startYaw: 1.4 },
    { targetPos: { x: -1, z: 1.6 }, waypoints: [{ x: 1.5, z: -1.5 }] },
  ]) for (const ground of [undefined, () => 0]) {
    const walk = planFootsteps({ legLength, variability: 0, ground, ...route }).steps.filter(s => s.kind === 'walk');
    walk.forEach((s, i) => assert.ok((!i || s.side !== walk[i - 1].side) && s.to.position.distanceTo(s.support.position) > .09));
  }
  // The walk ends on its mark, whatever the stones there.
  for (let seed = 0; seed < 6; seed++) {
    const { feet, targetPos } = planFootsteps({ legLength, targetPos: { x: 0, z: 3 }, ground: groundCobbles({ seed, start: .5 }) });
    assert.ok(Math.abs(targetPos.x) < 1e-9 && Math.abs(feet.left.position.x + feet.right.position.x) < 1e-9);
  }
  class Wet { grip = .1; height() { return 0; } friction() { return this.grip; } sink() { return .05; } }
  const { steps } = planFootsteps({ legLength, targetPos: { x: 0, z: 3 }, ground: new Wet() });
  assert.ok(steps[1].slip > .5 && steps[1].sink === .05);
  assert.throws(() => typicalWalker({ weaker: { side: 'left', knee: NaN } }), RangeError);
});

test('ice asks for shorter steps, a flatter foot and longer on both, only where it lies', () => {
  const targetPos = { x: 0, z: 9 }, options = { legLength, targetPos, variability: 0 };
  const icy = planFootsteps({ ...options, ground: { height: () => 0, friction: (x, z) => z > 4.5 ? .1 : .8 } });
  const dry = planFootsteps({ ...options, ground: () => 0 });
  const mean = (plan, key, on) => {
    const list = plan.steps.filter((s, i) => i && s.kind === 'walk' && i < plan.steps.length - 2 && (s.to.position.z > 5.3) === on && Math.abs(s.to.position.z - 4.5) > .8);
    return list.reduce((sum, s) => sum + key(s), 0) / list.length;
  };
  const both = s => (s.duration - (s.land - s.lift)) / s.duration;
  assert.ok(Math.abs(mean(icy, s => s.advance, false) / mean(dry, s => s.advance, false) - 1) < .05);
  assert.ok(mean(icy, s => s.advance, true) < .8 * mean(dry, s => s.advance, true));
  assert.ok(mean(icy, s => s.strike, true) < .5 * mean(dry, s => s.strike, true));
  assert.ok(mean(icy, both, true) > mean(dry, both, true) + .05);
  // A steep surface under coarse heights costs grip as well.
  const tilted = planFootsteps({ ...options, ground: { height: () => 0, friction: .4, normal: [0, 1, -.3] } });
  assert.ok(tilted.steps[4].slip > .5 && dry.steps[4].slip === 0);
});

test('soft ground gives way under the weight and keeps the prints', () => {
  const human = assembleHuman(syntheticHuman()), { skeleton } = human;
  const plan = planFootsteps({ skeleton, targetPos: { x: 0, z: 3 }, ground: { height: () => 0, sink: .05 }, variability: 0 });
  const step = plan.steps[2], sunk = t => evaluateLocomotionPose(skeleton, plan, t).feet[step.side].sunk;
  assert.ok(sunk(step.land + .002) < .005 && sunk(step.end + .3 * step.duration) > .045);
  assert.equal(footprintsAt(plan, 0).length, 2);
  assert.equal(footprintsAt(plan, plan.duration).length, 2 + plan.steps.length);
  const { x, z } = step.to.position, points = Float32Array.from([x, 0, z, x, 0, z + 1.3]);
  assert.ok(pressFootprints(plan, step.end + .2, points)[1] < -.03 && points[1] === 0);
  assert.equal(pressFootprints(plan, step.start, points)[1], 0);
  human.dispose();
});

test('on a stair the trunk comes over the leg that carries it, also when the other foot only joins', () => {
  const { skeleton } = assembleHuman(syntheticHuman()), at = n => skeleton.getBoneByName(n).getWorldPosition(new Vector3());
  for (const [rise, walker] of [[.17], [-.17, { weaker: { side: 'left', strength: .4 } }]]) {
    const plan = planFootsteps({ skeleton, targetPos: { x: 0, z: 3.5 }, walker, ground: groundStairs({ rise, run: .29, count: 4, start: 1 }) });
    // Steps from one tread to the next.
    for (const { side, lift, land, to } of plan.steps.filter(({ to }) => to.position.z > 1.2 && to.position.z < 1.9)) {
      evaluateLocomotionPose(skeleton, plan, (lift + land) / 2);
      const up = at('upperarm_l').add(at('upperarm_r')).sub(at('thigh_l')).sub(at('thigh_r')), over = Math.atan2(up.x, up.y) * deg * (side === 'left' ? -1 : 1);
      assert.ok(over > .8 && over < 5, `the trunk leans ${over} degrees over the other leg above ${to.position.z}`);
    }
  }
});

test('the trunk eases into a flight, nods on each tread and settles on the landing', t => {
  const human = assembleHuman(syntheticHuman()), { skeleton } = human;
  t.after(() => human.dispose());
  const chest = skeleton.getBoneByName('spine_03'), rest = chest.getWorldQuaternion(new Quaternion()).invert();
  const at = side => skeleton.getBoneByName('thigh_' + side[0]).getWorldPosition(new Vector3());
  for (const rise of [.178, -.178]) {
    const ground = groundStairs({ rise, run: .28, count: 8, start: 1 });
    const sample = seed => {
      const route = planFootsteps({ skeleton, targetPos: { x: 0, z: 5 }, ground, seed, armSwing: false });
      const pitch = time => {
        evaluateLocomotionPose(skeleton, route, time);
        const up = new Vector3(0, 1, 0).applyQuaternion(chest.getWorldQuaternion(new Quaternion()).multiply(rest));
        return Math.atan2(up.z, up.y) * deg;
      };
      const flight = route.steps.filter(s => Math.abs(s.ledge) > .1);
      const mid = flight.slice(2, 6).map((s, i) => {
        const values = Array.from({ length: 10 }, (_, n) => pitch(s.land + (flight[i + 3].land - s.land) * n / 10));
        pitch(s.land);
        const hip = at(s.side), other = at(s.side === 'left' ? 'right' : 'left');
        const list = Math.asin((hip.y - other.y) / hip.distanceTo(other)) * deg;
        assert.ok(list * Math.sign(rise) > 2.5 && Math.abs(list) < 8, `hip on the new tread tilts by ${list}°`);
        return { mean: values.reduce((a, b) => a + b) / values.length, nod: Math.max(...values) - Math.min(...values) };
      });
      assert.ok(Math.abs(pitch(route.duration)) < .1);
      return { mid, first: pitch(flight[0].land) };
    };
    const { mid, first } = sample(1), other = sample(2);
    const mean = mid.reduce((sum, step) => sum + step.mean, 0) / mid.length;
    assert.ok(rise > 0 ? mean > 5 && mean < 15 && first < mean - 3 : mean < -1 && mean > -9 && first > mean, `pitch ${first}° to ${mean}°`);
    assert.ok(mid.some(s => s.nod > 1.5), 'the trunk froze over the moving hips');
    assert.ok(mid.some((s, i) => Math.abs(s.mean - other.mid[i].mean) > .5), 'every walker has the same lean');
  }
});

const bases = process.env.HUMAN_BASES && ['female', 'male'].map(name => join(process.env.HUMAN_BASES, name + '_base.glb'));
test('the foot that starts up a stair neither kicks back behind the body nor shoots off the ground', { skip: !bases?.every(existsSync) && 'set HUMAN_BASES to the folder with the GLB files' }, async t => {
  for (const [file, climbs] of [[bases[0], [[.17, .29, 4, 2], [.17, .29, 4, 6], [.18, .28, 3.65, 1]]], [bases[1], [[.18, .28, 3.95, 1], [.17, .29, 4, 0]]]]) {
    const human = assembleHuman(await loadHuman(file), { wardrobe: ['oxford_shoes'] });
    t.after(() => human.dispose());
    const { skeleton } = human, at = n => skeleton.getBoneByName(n).getWorldPosition(new Vector3());
    for (const [rise, run, z, seed] of climbs) {
      const plan = planFootsteps({ skeleton, targetPos: { x: 0, z }, seed, armSwing: false, ground: groundStairs({ rise, run, count: 5, start: 1 }) });
      const { side: [k], lift, land } = plan.steps.find(({ to }) => to.position.z > 1), knees = [], D = 1 / 60;
      let shins = 0, off = 0;
      for (let s = lift - 3 * D; s < land + 3 * D; s += D) {
        evaluateLocomotionPose(skeleton, plan, s);
        const knee = at('calf_' + k), shin = knee.clone().sub(at('foot_' + k));
        shins = Math.max(shins, Math.atan2(shin.z, shin.y) * deg);
        knees.push(knee);
        // How far the knee is from where it would be, had it gone on evenly.
        if (knees.length > 2) off = Math.max(off, 1000 * knee.clone().add(knees.at(-3)).addScaledVector(knees.at(-2), -2).length());
      }
      const climb = `${rise} x ${run} m, z ${z}, seed ${seed}`;
      assert.ok(shins < 68, `the shin swings ${shins} degrees back: ${climb}`);
      assert.ok(off < 25, `the knee jumps ${off} mm out of its way: ${climb}`);
    }
  }
});

test('someone who brings both feet on to every tread does not go down like clockwork', () => {
  const route = variability => planFootsteps({ legLength, targetPos: { x: 0, z: 4 }, seed: 2, variability, walker: { age: 80, weaker: { side: 'left', strength: .4 } }, ground: groundStairs({ rise: -.17, run: .29, count: 5, start: 1 }) });
  const spread = ({ steps }) => {
    const down = steps.filter(({ side, to }) => side === 'left' && to.position.z > 1.2 && to.position.z < 2.4), times = down.slice(1).map((step, i) => step.lift - down[i].lift);
    return (Math.max(...times) - Math.min(...times)) / Math.min(...times);
  };
  assert.ok(spread(route(0)) < .02, 'even steps differ by ' + spread(route(0)));
  assert.ok(spread(route(1)) > .05 && spread(route(1)) < .5, 'steps differ by ' + spread(route(1)));
});

test('a route report grows with the climb, names what is high and leaves the figure alone', () => {
  const human = assembleHuman(syntheticHuman()), { skeleton, bones } = human;
  const report = (rise, walker) => assessRoute(skeleton, planFootsteps({ skeleton, targetPos: { x: 0, z: 4 }, variability: 0, walker, ground: groundStairs({ rise, run: .3, count: 4 }) }));
  const before = bones.thigh_l.quaternion.clone();
  const low = report(.14), high = report(.2), frail = report(.2, { strength: .8 });
  assert.ok(before.equals(bones.thigh_l.quaternion));
  // The step onto the first tread also depends on the pace before it.
  const inside = r => r.steps.filter(s => s.rise > .1)[1].kneeMoment;
  assert.ok(inside(high) > 1.2 * inside(low) && high.kneeMoment > low.kneeMoment && frail.effort > high.effort);
  assert.ok(frail.high.some(h => h.margin === 'effort' && h.reason && h.value > h.reference));
  // In the middle of a flight the knee works as hard as on force plates.
  for (const [rise, run, moment] of [[.111, .299, .85], [.184, .264, 1.18], [-.11, .297, 1.13], [-.182, .261, 1.32]]) {
    const { steps } = assessRoute(skeleton, planFootsteps({ skeleton, targetPos: { x: 0, z: 5 }, variability: 0, ground: groundStairs({ rise, run, count: 6 }) }));
    const flight = steps.filter(s => Math.abs(s.rise) > .1).slice(1, 5), mean = flight.reduce((sum, s) => sum + s.kneeMoment, 0) / 4;
    assert.ok(Math.abs(mean - moment) < .4, rise + ' asks for ' + mean);
  }
  for (const step of low.steps) assert.ok(step.support > .7 && step.kneeFlex > 0 && step.duration > 0);
  human.dispose();
});

test('age fills in what is not given and a spread is seeded', () => {
  const young = typicalWalker({ age: 25 }), old = typicalWalker({ age: 82 });
  for (const key of ['speed', 'strength', 'ankle', 'knee', 'balance']) assert.ok(old[key] < young[key], key);
  assert.equal(typicalWalker({ age: 82, strength: 2.1 }).strength, 2.1);
  const a = typicalWalker({ age: 60, spread: 1, seed: 4 });
  assert.deepEqual(a, typicalWalker({ age: 60, spread: 1, seed: 4 }));
  assert.notEqual(a.speed, typicalWalker({ age: 60, spread: 1, seed: 5 }).speed);
});

// Contact as it shows: the lowest drawn point of each shoe against the ground.
const grounds = {
  up: groundStairs({ rise: .17, run: .29, count: 4 }), down: groundStairs({ rise: -.17, run: .29, count: 4 }),
  kerb: groundStairs({ rise: .13, count: 1, start: 1.6 }), ramp: groundSlope({ pitch: 8, start: .6 }),
  side: groundSlope({ roll: 8, start: .6 }), cobbles: groundCobbles({ start: .5 }),
};
const folder = process.env.HUMAN_BASES;
const figures = [['female', { wardrobe: ['a_line_skirt', 'evening_pump'], heightScale: .92 }], ['male', { wardrobe: ['chinos', 'derby'] }]];
for (const [family, recipe] of figures) {
  const file = folder && join(folder, family + '_base.glb');
  if (!file || !existsSync(file)) continue;
  // The coarse shoes of a crowd have other soles.
  for (const [level, names] of [['live', Object.keys(grounds)], ['crowd', ['up', 'down']]]) test(family + ' feet neither hover nor sink on uneven ground, and swing clear of it: ' + level, async t => {
    const human = assembleHuman(await loadHuman(file), { level, ...recipe }), { skeleton } = human;
    t.after(() => human.dispose());
    const shoes = human.lod[0].find(m => m.material.name === 'Garment_feet');
    const { position, skinIndex } = shoes.geometry.attributes, sides = { left: [], right: [] }, p = new Vector3();
    human.setPose({});
    const floor = [];
    for (let i = 0; i < position.count; i++) {
      shoes.getVertexPosition(i, p).applyMatrix4(shoes.matrixWorld);
      if (p.y < .05) floor.push(i);
    }
    for (const i of floor) sides[skeleton.bones[skinIndex.getX(i)].name.endsWith('_l') ? 'left' : 'right'].push(i);
    for (const name of names) {
      const height = grounds[name], plan = planFootsteps({ skeleton, targetPos: { x: 0, z: 3.4 }, ground: height, seed: 3 });
      let last = null, speed = null;
      for (let time = 0; time <= plan.duration; time += 1 / 30) {
        const pose = evaluateLocomotionPose(skeleton, plan, time);
        human.root.updateMatrixWorld(true);
        for (const side of ['left', 'right']) {
          const foot = pose.feet[side];
          let low = Infinity;
          for (const i of sides[side]) {
            shoes.getVertexPosition(i, p).applyMatrix4(shoes.matrixWorld);
            const gap = p.y - height(p.x, p.z);
            // Beside a riser the ground towers over the sole.
            if (gap > -.04) low = Math.min(low, gap);
          }
          const label = name + ' ' + side + ' at ' + time.toFixed(2) + ': ' + (1000 * low).toFixed(2) + ' mm';
          // Nobody sees 1.5 mm of air under a shoe. One frame on the cobbles has 1.02.
          if (foot.planted) assert.ok(low > -.002 && low < .0015, label);
          else if (foot.swing > .25 && foot.swing < .75) assert.ok(low > .006, label);
          assert.ok(foot.kneeFlex * deg > .5 && foot.kneeFlex * deg < 115, label);
        }
        const now = pose.pelvis.clone(), v = last && now.clone().sub(last).multiplyScalar(30);
        if (speed) assert.ok(v.distanceTo(speed) * 30 < 14, name + ' hips jolt at ' + time);
        speed = v;
        last = now;
      }
      // The same moment again, from nowhere.
      const middle = evaluateLocomotionPose(skeleton, plan, plan.duration / 2).pelvis.clone();
      evaluateLocomotionPose(skeleton, plan, .3);
      assert.ok(evaluateLocomotionPose(skeleton, plan, plan.duration / 2).pelvis.distanceTo(middle) < 1e-12);
    }
    assert.ok(measureLegLength(skeleton) > .6);
  });
  test(family + ' knees never snap beside a riser, on a tread or in snow', async t => {
    const human = assembleHuman(await loadHuman(file), { level: 'crowd', wardrobe: [] }), { skeleton } = human;
    t.after(() => human.dispose());
    const at = name => skeleton.getBoneByName(name).getWorldPosition(new Vector3()), treads = rise => groundStairs({ rise, run: .29, count: 5, start: 1 }), end = { x: 0, z: 3.4 };
    // Metres a knee may land from where its last two frames were taking it.
    for (const [name, most, options] of [
      ['a start before a riser', .03, { startPos: { x: 0, z: .85 }, targetPos: end, ground: treads(.17) }],
      ['a start on a tread', .03, { startPos: { x: 0, z: 1 + 1.5 * .29 }, targetPos: end, ground: treads(.17) }],
      ['a stop on a tread going down', .03, { targetPos: { x: 0, z: 1 + 2.24 * .29 }, ground: treads(-.17) }],
      ['snow', .04, { targetPos: { x: 0, z: 2.4 }, ground: { height: () => 0, sink: .08 } }],
    ]) for (const seed of [0, 1]) {
      const route = planFootsteps({ skeleton, seed, ...options }), past = [];
      for (let i = 0; i <= route.duration * 60; i++) {
        evaluateLocomotionPose(skeleton, route, i / 60);
        const now = ['calf_l', 'calf_r'].map(at);
        if (past.length === 2) now.forEach((p, k) => {
          const off = p.clone().add(past[0][k]).addScaledVector(past[1][k], -2).length();
          assert.ok(off < most, `${name}, seed ${seed}: a knee snaps by ${(1000 * off).toFixed(0)} mm at ${(i / 60).toFixed(2)}`);
        });
        past.push(now);
        if (past.length > 2) past.shift();
      }
    }
  });
}

if (bases?.every(existsSync)) {
  const maxStepJump = (skeleton, route, joints = ['calf_l', 'calf_r', 'foot_l', 'foot_r']) => {
    const at = name => skeleton.getBoneByName(name).getWorldPosition(new Vector3()), past = [];
    let worst = 0, which = '', when = 0;
    for (let i = 0; i <= Math.ceil(route.duration * 60); i++) {
      const t = Math.min(route.duration, i / 60);
      evaluateLocomotionPose(skeleton, route, t);
      const now = joints.map(at);
      if (past.length === 2) for (let j = 0; j < now.length; j++) {
        const mm = 1000 * now[j].clone().add(past[0][j]).addScaledVector(past[1][j], -2).length();
        if (mm > worst) { worst = mm; which = joints[j]; when = t; }
      }
      past.push(now);
      if (past.length > 2) past.shift();
    }
    return { worst, which, when };
  };

  test('stops on a tread going down keep heels clear and joints smooth across stairs and seeds', async t => {
    const man = assembleHuman(await loadHuman(bases[1]), { wardrobe: ['oxford_shoes'] });
    t.after(() => man.dispose());
    // Sweep treads 1..4 and seven landing places across three stair geometries,
    // rotating seeds, plus the exact worst cases.
    const shares = [0, .15, .30, .45, .60, .75, .90];
    let idx = 0;
    for (const [rise, run] of [[-.15, .30], [-.17, .29], [-.20, .26]]) {
      const ground = groundStairs({ rise, run, count: 6, start: 1 });
      for (const tread of [1, 2, 3, 4]) for (const share of shares) {
        const seed = idx++ % 4, z = 1 + (tread + share) * run;
        const route = planFootsteps({ skeleton: man.skeleton, seed, armSwing: false, targetPos: { x: 0, z }, ground });
        const { worst, which, when } = maxStepJump(man.skeleton, route);
        assert.ok(worst < 25, `man ${rise}x${run} z=${z.toFixed(4)} s${seed}: ${which} jumps ${worst.toFixed(1)} mm at ${when.toFixed(2)} s`);
      }
    }
    for (const [rise, run, z, seed] of [[-.15, .30, 1.42, 4], [-.17, .29, 1.4205, 1], [-.20, .26, 2.118, 2]]) {
      const route = planFootsteps({ skeleton: man.skeleton, seed, armSwing: false, targetPos: { x: 0, z }, ground: groundStairs({ rise, run, count: 6, start: 1 }) });
      const { worst, which, when } = maxStepJump(man.skeleton, route);
      assert.ok(worst < 25, `man repro ${rise}x${run} z=${z} s${seed}: ${which} jumps ${worst.toFixed(1)} mm at ${when.toFixed(2)} s`);
    }
  });

  test('steep, shallow and weaker-leg stair walks stay smooth', async t => {
    const woman = assembleHuman(await loadHuman(bases[0]), { wardrobe: ['oxford_shoes'] });
    t.after(() => woman.dispose());
    for (const [rise, run, z, seed, walker] of [
      [-.18, .28, 1 + 3.1 * .28, 4],
      [.20, .25, 3.8, 1], [-.20, .25, 3.8, 2],
      [.10, .35, 4.3, 1], [-.10, .35, 4.3, 0],
      [.20, .25, 3.8, 0, { age: 72, strength: .9, weaker: { side: 'left', strength: .6 } }],
    ]) {
      const route = planFootsteps({ skeleton: woman.skeleton, seed, walker, armSwing: false, targetPos: { x: 0, z }, ground: groundStairs({ rise, run, count: 6, start: 1 }) });
      const { worst, which, when } = maxStepJump(woman.skeleton, route);
      assert.ok(worst < 25, `woman ${rise}x${run} z=${z.toFixed(3)} s${seed}: ${which} jumps ${worst.toFixed(1)} mm at ${when.toFixed(2)} s`);
    }
  });

  test('pumps climbing ordinary stairs roll smoothly off tread edges across seeds', async t => {
    const woman = assembleHuman(await loadHuman(bases[0]), { wardrobe: ['evening_pump'] });
    t.after(() => woman.dispose());
    for (const [rise, run] of [[.15, .30], [.17, .29], [.20, .26]]) {
      const ground = groundStairs({ rise, run, count: 5, start: 1 });
      for (const z of [3.65, 4.0]) for (const seed of [0, 1, 2, 3, 7]) {
        const route = planFootsteps({ skeleton: woman.skeleton, seed, armSwing: false, targetPos: { x: 0, z }, ground });
        const { worst, which, when } = maxStepJump(woman.skeleton, route);
        assert.ok(worst < 25, `pump ${rise}x${run} z=${z} s${seed}: ${which} jumps ${worst.toFixed(1)} mm at ${when.toFixed(2)} s`);
      }
    }
  });
}

test('running strike and shoe roll retain ground contact through both transitions', async t => {
  for (const [i, family] of ['female', 'male'].entries()) await t.test(family, async () => {
    const human = assembleHuman(bases?.every(existsSync) ? await loadHuman(bases[i]) : syntheticHuman({ family }), { wardrobe: ['runner'] });
    try {
      const { skeleton } = human, rig = rigFor(skeleton), L = rig.legLength;
      const speed = 3.5 * Math.sqrt(L / .82), height = .17;
      const options = { skeleton, gait: 'auto', targetPos: { x: 8, z: 15 }, speed, ground: () => height };
      const pose = (plan, t) => evaluateLocomotionPose(skeleton, plan, t);
      for (const [strike, expected] of [['heel', 'heel'], ['midfoot', 'flat'], ['forefoot', 'ball'], [undefined, 'flat']]) {
        const plan = planFootsteps({ ...options, strike });
        const step = plan.steps[plan.steps.length >> 1];
        const on = pose(plan, step.land).feet[step.side];
        assert.equal(on.patch, expected);
        assert.ok(on.planted && Math.abs(on.clearance) < 1e-10);
        assert.equal(pose(plan, step.land - .0001).feet[step.side].planted, false);
        assert.ok(pose(plan, step.takeoff).feet[step.side].planted);
        assert.equal(pose(plan, step.takeoff + .0001).feet[step.side].planted, false);
      }
      const plan = planFootsteps({ ...options, strike: 'heel' });
      const held = {};
      const worldPoint = (foot, solePoint) => {
        const [x, y, z] = rollPoint(solePoint, foot.pitch, foot.toeBend);
        return new Vector3(x, y, z).applyAxisAngle(new Vector3(0, 1, 0), -foot.yaw).add(foot.ankle);
      };
      for (let frame = 0; frame / 60 < plan.duration; frame++) {
        const time = frame / 60, p = pose(plan, time);
        for (const f of Object.values(p.feet)) {
          const leg = rig[f.side], h = held[f.side];
          if (f.planted && h?.patch === 'flat' && f.patch === 'flat' && h.plant === f.plant) assert.ok(f.ankle.distanceTo(h.ankle) < 1e-8);
          held[f.side] = f;
          if (!leg.sole) continue;
          let lowest, at;
          for (const q of leg.under.points) {
            const point = worldPoint(f, q);
            if (!at || point.y < at.y) { lowest = q; at = point; }
          }
          assert.ok(at.y > height - .001, 'shoe sank through the floor at ' + time);
          if (!f.planted) continue;
          const next = pose(plan, time + .001).feet[f.side];
          if (!next.planted || next.plant !== f.plant) continue;
          const diff = worldPoint(next, lowest).sub(at);
          assert.ok(Math.hypot(diff.x, diff.z) < .0015, 'contact slid at ' + time);
          assert.ok(at.y < height + .014, 'shoe lost the floor at ' + time);
        }
      }
      assert.throws(() => planFootsteps({ ...options, ground: groundSlope({ pitch: 8 }) }), /level ground/);
    } finally { human.dispose(); }
  });
});
