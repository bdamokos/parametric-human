import assert from 'node:assert/strict';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { join } from 'node:path';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { aids, readAid } from 'parametric-human/props/aids';
import {
  assessCorner, assessKerb, assessPush, carryRider, chestTarget, evaluateLocomotionPose, evaluatePush, evaluateRide, fitRider, groundSlope, planFootsteps, planKerb, planPush, rideAlong, rideHands, ridePose,
  samplePushedThing, solveHandChain, steadyCycle,
} from 'parametric-human/solvers';
import { soleGap } from './support/soles.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const base = syntheticHuman(), human = assembleHuman(base), { skeleton, bones } = human;
human.setPose({});
const at = (bone, to = new Vector3()) => bone.getWorldPosition(to), deg = 180 / Math.PI;
const straight = [[0, 0], [0, 6]], things = Object.keys(aids).filter(id => aids[id].handles);
const plan = (thing, options = {}) => planPush({ skeleton, thing, load: thing === 'wheelchair' ? 70 : undefined, route: straight, seed: 2, ...options });

function* frames(p, step = 1 / 12) {
  for (let t = 0; t < p.duration + .8; t += step) yield { t, r: evaluatePush(skeleton, p, t) };
}

test('hands stay on the handles and shoes off the frame on the level, on slopes and round corners', () => {
  const inward = (thing, p) => Math.min(...thing.solid.map(([a, b]) => Math.hypot(...p.toArray().map((v, i) => Math.max(a[i] - v, 0, v - b[i])))));
  const routes = [{}, { route: [[0, 0], [0, 3], [3, 3]] }, { route: [[0, 0], [0, 3], [-3, 3]] }, { ground: groundSlope({ pitch: 4.8, start: 1.5 }) },
    { ground: groundSlope({ pitch: -4.8, start: 1.5 }) }, { hands: 'right' }];
  for (const thing of things) for (const options of routes) {
    const p = plan(thing, options);
    for (const { t, r } of frames(p, 1 / 8)) {
      for (const side of p.holding) assert.ok(r.hands[side].positionError < .002, thing + ' lost at ' + t.toFixed(2) + ' by ' + r.hands[side].positionError + ' ' + JSON.stringify(options));
      const back = r.thing.quaternion.clone().invert();
      for (const s of ['l', 'r']) for (const b of [at(bones['ball_' + s]), at(bones['foot_' + s]), at(bones['ball_' + s]).lerp(at(bones['foot_' + s]), -.5)])
      {
        const gap = inward(p.thing, b.sub(r.thing.position).applyQuaternion(back));
        assert.ok(gap > .012, thing + ' kicked at ' + t.toFixed(2) + ', ' + gap.toFixed(4) + ' m ' + JSON.stringify(options));
      }
    }
  }
});

test('people lean in before the wheels move, and the load pulls at the arms when it stops', () => {
  const p = plan('wheelchair');
  let before = 0, moving = 0, least = 0, straightest = 180, resting;
  for (const { r } of frames(p)) {
    if (r.thing.distance < .005) before = Math.max(before, r.lean * deg);
    else moving = Math.max(moving, r.force.push);
    least = Math.min(least, r.lean * deg);
    straightest = Math.min(straightest, r.hands.left.elbowFlex * deg);
    resting = r;
  }
  assert.ok(before > 10, 'leaned only ' + before);
  assert.ok(moving > 50);
  assert.ok(least < before - 10 && straightest < 40, 'the arms stretch: ' + [least, straightest]);
  assert.ok(resting.thing.speed < .01 && Math.abs(resting.force.push) < 12);
});

test('the hands supply exactly what the motion of the thing takes', () => {
  for (const pitch of [0, 4]) {
    const p = plan('wheelchair', { ground: groundSlope({ pitch, start: 1 }) }), dt = 1 / 240, from = 2, to = 4.5;
    let impulse = 0;
    for (let t = from; t < to; t += dt) impulse += (p.read.force(t) - p.resist(p.read.position(t))) * dt;
    const gained = p.mass * (p.read.speed(to) - p.read.speed(from));
    assert.ok(Math.abs(impulse - gained) < 2.5, impulse + ' Ns for ' + gained);
  }
});

test('standing on a slope the hands hold what the wheels do not', () => {
  for (const pitch of [4.8, -4.8]) {
    const p = plan('wheelchair', { ground: groundSlope({ pitch, start: -3 }) }), least = p.mass * 9.81 * (Math.sin(Math.abs(pitch) / deg) - p.thing.wheels.rolling);
    for (const t of [0, p.duration + 1.4]) {
      const { push } = evaluatePush(skeleton, p, t).force;
      assert.ok(push * Math.sign(pitch) > .97 * least && Math.abs(push) < 1.4 * least, `${push} N for ${least} N on ${pitch}°`);
    }
  }
});

test('a heavier load or a ramp takes more push, more lean and a slower walk with shorter steps', () => {
  const cruise = options => {
    const p = plan('wheelchair', { variability: 0, ...options }), t = p.duration * .55, n = 60;
    let push = 0, lean = 0, speed = 0, elbow = 0;
    for (let i = 0; i < n; i++) { const r = evaluatePush(skeleton, p, t + i / 30); push += r.force.push / n; lean += r.lean * deg / n; speed += r.thing.speed / n; elbow += r.hands.left.elbowFlex * deg / n; }
    const steps = p.walk.steps.filter(s => s.land > t && s.land < t + 2);
    return { push, lean, speed, elbow, step: steps.reduce((a, s) => a + s.advance, 0) / steps.length };
  };
  const route = [[0, 0], [0, 9]], light = cruise({ route, load: 50 }), ramp = cruise({ route, load: 50, ground: groundSlope({ pitch: 4, start: 1 }) }),
    heavy = cruise({ route, load: 110, ground: groundSlope({ pitch: 4, start: 1 }) }), down = cruise({ route, load: 110, ground: groundSlope({ pitch: -4, start: 1 }) });
  assert.ok(light.push < ramp.push && ramp.push < heavy.push);
  assert.ok(light.lean < ramp.lean && ramp.lean < heavy.lean);
  assert.ok(light.speed > ramp.speed && ramp.speed > heavy.speed && ramp.step > heavy.step);
  assert.ok(down.push < -40 && down.lean < 5 && down.elbow < 35 && down.step < light.step, 'going down, straight arms and short steps hold the load back');
});

// Who pushes leans from the ankles and tips the pelvis forward with the trunk, by
// a few degrees. Runners behind a pushchair tipped it 2.8 degrees further than
// without one (O'Sullivan et al. 2016). It must neither tuck under nor stick out.
const tips = ({ skeleton, bones }, name, things) => {
  const { pelvis } = bones, bind = new Quaternion().setFromRotationMatrix(skeleton.boneInverses[skeleton.bones.indexOf(pelvis)].clone().invert()).invert();
  const mean = (pose, start, duration) => Array.from({ length: 30 }, (_, i) => {
    pose(start + duration * i / 30);
    const up = new Vector3(0, 1, 0).applyQuaternion(pelvis.getWorldQuaternion(new Quaternion()).multiply(bind));
    return Math.atan2(up.z, up.y) * deg / 30;
  }).reduce((a, b) => a + b);
  const free = planFootsteps({ skeleton, targetPos: { x: 0, z: 7 }, variability: 0 }), step = free.steps.length >> 1, land = free.steps[step].land;
  const own = mean(t => evaluateLocomotionPose(skeleton, free, t), land, free.steps[step + 2].land - land);
  for (const [thing, options, most] of [...things.map(thing => [thing, thing === 'wheelchair' ? { load: 75 } : {}, 4]), ['wheelchair', { load: 75, ground: groundSlope({ pitch: 4 }) }, 7.5]]) {
    const p = planPush({ skeleton, thing, route: [[0, 0], [0, 8]], variability: 0, ...options }), { start, duration } = steadyCycle(p), more = mean(t => evaluatePush(skeleton, p, t), start, duration) - own;
    assert.ok(more > .8 && more < most, `${name}: the pelvis tips ${more} degrees further forward with a ${thing}${options.ground ? ' uphill' : ''} than the ${own} of a free walk`);
  }
};
test('the pelvis tips a little further forward behind a load', () => tips(human, 'synthetic', ['pram', 'wheelchair']));

test('the fixed wheels never slip sideways and the casters swing round to trail', () => {
  const p = plan('wheelchair', { route: [[0, 0], [0, 3], [-3, 3]] }), { fixed } = p.thing.wheels;
  const axle = o => new Vector3(0, fixed.r, fixed.z).applyQuaternion(o.quaternion).add(o.position);
  let widest = 0;
  for (let t = .5; t < p.duration; t += .1) {
    const a = samplePushedThing(p, t), b = samplePushedThing(p, t + .02), move = axle(b).sub(axle(a));
    const across = new Vector3(1, 0, 0).applyQuaternion(a.quaternion.clone().slerp(b.quaternion, .5));
    assert.ok(Math.abs(move.dot(across)) < 2e-4, 'slipped at ' + t);
    widest = Math.max(widest, Math.abs(b.wheels.caster_right.steer));
  }
  const end = samplePushedThing(p, p.duration + 1);
  assert.ok(widest > .35 && Math.abs(end.wheels.caster_left.steer) < .03);
  assert.ok(Math.abs(Math.abs(end.yaw) - Math.PI / 2) < .01);
  assert.ok(Math.abs(end.wheels.fixed_left.spin) !== Math.abs(end.wheels.fixed_right.spin));
});

// One stride in the steady middle of a way: bend of the knee, clearance of the
// shoe in the middle of the swing, bend of the elbow and lean of the trunk.
const frail = { age: 80, speed: .7, strength: .8, balance: .6 };
function stride(person, plan, evaluate) {
  const { skeleton, bones } = person, { steps } = plan.walk ?? plan, m = steps.length >> 1, a = steps[m - 2], b = steps[m], from = new Vector3(), o = { knee: 0, gap: Infinity, elbow: 180, lean: 0 }, N = 60;
  for (let i = 0; i < N; i++) {
    const r = evaluate(skeleton, plan, a.land + (b.land - a.land) * i / N), foot = r.feet[a.side], neck = at(bones.neck_01).sub(at(bones.pelvis, from));
    o.knee = Math.max(o.knee, foot.kneeFlex * deg);
    if (foot.swing > .3 && foot.swing < .85) o.gap = Math.min(o.gap, soleGap(person, a.side, foot, { height: () => 0 }));
    if (r.hands) o.elbow = Math.min(o.elbow, r.hands.left.elbowFlex * deg);
    o.lean += Math.atan2(neck.z, neck.y) * deg / N;
  }
  const length = (steps[m - 1].advance + b.advance) / 2;
  return { ...o, length, speed: 2 * length / (b.land - a.land) };
}
const freely = (person, options) => stride(person, planFootsteps({ skeleton: person.skeleton, targetPos: { x: 0, z: 6 }, variability: 0, ...options }), evaluateLocomotionPose);
const behind = (person, options) => stride(person, planPush({ skeleton: person.skeleton, thing: 'rollator', route: straight, variability: 0, ...options }), evaluatePush);

// Healthy adults lost 4.7° of the range of their knees behind a rollator (Alkjær
// et al. 2006), older people on a slow walker 11.9° at the peak of swing, never
// below 39.5° (Elias et al. 2026), and the shoes cleared the floor as before
// (Schülein et al. 2017). People who need a rollator walk faster with it than
// without, the others a little slower (Joo et al. 2024). Catches a free walk with
// the hands on a frame, and a stiff knee that drags the toes.
test('the knee bends less behind a rollator, least in frail people, and the toes still clear the floor', () => {
  for (const speed of [.75, .9]) {
    const free = freely(human, { speed }), own = behind(human, { speed }), weak = behind(human, { speed, walker: frail });
    assert.ok(free.knee - own.knee > 2.5 && free.knee - own.knee < 8, `${own.knee}° behind a rollator, ${free.knee}° without at ${speed} m/s`);
    assert.ok(own.knee - weak.knee > 2 && free.knee - weak.knee < 14 && weak.knee > 39.5, `${weak.knee}° in frail people, ${own.knee}° in others`);
    // A step more or less on the way makes 2 cm.
    assert.ok(own.length < free.length + .02 && weak.length < own.length + .005 && weak.length < free.length - .02, `steps of ${[free, own, weak].map(x => x.length)} m`);
    for (const { gap } of [own, weak]) assert.ok(gap > .005 && gap > free.gap - .003, `the shoe clears the floor by ${gap} m, ${free.gap} m without`);
  }
  const alone = freely(human, { walker: frail }).speed, aided = behind(human, { walker: frail }).speed, fit = behind(human, { walker: { speed: 1.3 } }).speed;
  assert.ok(aided > alone + .03 && aided < alone + .2 && fit < 1.25, `frail ${alone} m/s alone and ${aided} with a rollator, others ${fit}`);
});

// Catches grips a little below the right height that nobody can hold, and people
// who reach them with locked arms or with a jerk of the back.
const stoops = (person, low) => {
  const { y } = planPush({ skeleton: person.skeleton, thing: 'rollator', route: straight }).thing.handles;
  const over = low.map(d => behind(person, { speed: .9, handleHeight: y - d })), told = over.map(o => o.lean.toFixed(1));
  for (let i = 1; i < over.length; i++) assert.ok(over[i].lean > over[i - 1].lean + 1 && over[i].lean < over[i - 1].lean + 10, 'leans of ' + told);
  for (const { elbow } of over) assert.ok(elbow > 8, `an elbow of ${elbow}°`);
  return over;
};
test('people stoop over a rollator as its grips go down', () => { stoops(human, [0, .01, .02, .03]); });

// Catches hands that open and close on the levers in the middle of a walk, and a
// thumb that lets go of the grip as the fingers brake.
test('people brake a rollator to stop it or hold it on a slope, with the thumbs round the grips', () => {
  const thumb = r => at(bones.thumb_03_l).sub(r.thing.position).applyQuaternion(r.thing.quaternion.clone().invert());
  for (const [options, wanted] of [[{ route: [[0, 0], [0, 3], [3, 3]] }, [.2, 0]], [{ ground: groundSlope({ pitch: -4.8, start: 1 }) }, [.2, .3]]]) {
    const p = plan('rollator', options), end = p.read.position(p.duration + 1), seen = { stop: 0, middle: 0 }, home = new Vector3();
    let off = 0, was = 0;
    for (const { t, r } of frames(p, 1 / 30)) {
      const s = r.thing.distance, when = s > 2.5 && s < end - 1.5 ? 'middle' : 'stop';
      seen[when] = Math.max(seen[when], r.squeeze);
      if (s < .8 && !options.ground || t < .2) assert.equal(r.squeeze, 0, 'brakes at ' + t.toFixed(2));
      assert.ok(Math.abs(r.squeeze - was) < .2, `the levers snap by ${r.squeeze - was} at ${t.toFixed(2)}`);
      was = r.squeeze;
      const now = thumb(r).sub(at(bones.hand_l).sub(r.thing.position).applyQuaternion(r.thing.quaternion.clone().invert()));
      if (!t) home.copy(now); else off = Math.max(off, Math.abs(now.length() - home.length()));
    }
    assert.ok(seen.stop > wanted[0] && (wanted[1] ? seen.middle > wanted[1] : !seen.middle), JSON.stringify(seen));
    assert.ok(off < .002, `the thumbs open by ${off} m`);
  }
});

test('nothing about the body jumps from one frame to the next', () => {
  const plans = [planKerb({ skeleton, thing: 'wheelchair', load: 70, kerb: { height: .1, distance: 2.5 }, seed: 3 }), planKerb({ skeleton, thing: 'pram', kerb: { height: .12, distance: 2.5 }, seed: 3 }),
    plan('wheelchair'), plan('rollator', { route: [[0, 0], [0, 3], [3, 3]] }), plan('rollator', { handleHeight: .8, walker: frail })], dt = 1 / 60;
  for (const p of plans) for (const name of ['pelvis', 'spine_03', 'head', 'hand_l']) {
    let a = null, b = null;
    for (let t = 0; t < p.duration + .5; t += dt) {
      evaluatePush(skeleton, p, t);
      const c = at(bones[name]);
      // 60 m/s² is a change of 1.7 cm in the step between two frames.
      if (a) assert.ok(c.clone().add(a).addScaledVector(b, -2).length() / dt ** 2 < 60, name + ' jumps at ' + t.toFixed(2) + ' behind a ' + p.thing.label);
      a = b; b = c;
    }
  }
});

test('up a kerb: a foot on the lever, casters clear of the edge, no wheel in the ground', () => {
  for (const [thing, height] of [['wheelchair', .06], ['wheelchair', .12], ['pram', .12]]) {
    const p = planKerb({ skeleton, thing, load: thing === 'wheelchair' ? 70 : undefined, kerb: { height, distance: 2.5 }, seed: 2 }), { lever, wheels: { fixed, casters } } = p.thing;
    let tipped = 0, press = Infinity;
    for (const { t, r } of frames(p, 1 / 15)) {
      for (const side of ['left', 'right']) assert.ok(r.hands[side].positionError < .003, thing + ' lost at ' + t.toFixed(2) + ' by ' + r.hands[side].positionError);
      const place = (x, y, z) => new Vector3(x, y, z).applyQuaternion(r.thing.quaternion).add(r.thing.position);
      for (const [x, z, radius] of [[fixed.x, fixed.z, fixed.r], [casters.x, casters.z - casters.trail, casters.r]]) {
        const hub = place(x, radius, z), high = p.ground(hub.x, hub.z);
        // Distance from the hub to the ground and to the edge of the kerb.
        const edge = Math.hypot(Math.max(0, 2.5 - hub.z), Math.max(0, hub.y - height)), rim = high ? hub.y - high : Math.min(hub.y, edge);
        assert.ok(rim > radius - .02, thing + ' wheel sank ' + (radius - rim).toFixed(3) + ' at ' + t.toFixed(2));
      }
      if (t > p.begin + 1 && t < p.begin + 1.7) press = Math.min(press, at(bones.ball_r).distanceTo(place(-lever.x, lever.y, lever.z)));
      tipped = Math.max(tipped, r.thing.pitch * deg);
    }
    assert.ok(tipped > p.need.tip - .5);
    assert.ok(thing === 'pram' ? !p.need.foot : press < .08, thing + ' foot off the lever by ' + press);
    assert.ok(Math.abs(samplePushedThing(p, p.duration + 1).position.y - height) < .002);
  }
});

test('a passenger sways with the start and the stop, and the head comes after', () => {
  const p = plan('wheelchair'), rider = assembleHuman(base), fit = fitRider(rider, p.thing), ride = rideAlong(p, { restless: 0 });
  const range = (read, from, to) => { let low = Infinity, high = -Infinity; for (let t = from; t < to; t += .05) { low = Math.min(low, read(t)); high = Math.max(high, read(t)); } return [low * deg, high * deg]; };
  const start = range(ride.nod, 0, 3), stop = range(ride.lean, 3, p.duration + 1);
  assert.ok(start[0] < -2 && range(ride.lean, 0, 3)[0] > -4, 'the backrest holds the trunk, the head goes on: ' + start);
  assert.ok(stop[1] > 3 && stop[1] < 16, 'the trunk goes on when the chair stops: ' + stop);
  const hip = object => { carryRider(rider, fit, ridePose(fit, ride, 3), object); return at(rider.bones.pelvis).sub(object.position).applyQuaternion(object.quaternion.clone().invert()); };
  const a = hip(samplePushedThing(p, 3)), b = hip({ ...samplePushedThing(p, 0), quaternion: new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -.3) });
  assert.ok(a.distanceTo(b) < 1e-6);
  rider.dispose();
});

test('a passenger takes hold and tucks the chin in before a kerb, and settles anew in between', () => {
  const p = planKerb({ skeleton, thing: 'wheelchair', load: 70, kerb: { height: .1, distance: 2.5 } }), rider = assembleHuman(base), fit = fitRider(rider, p.thing, { hands: 'lap' });
  const ride = rideAlong(p, { seed: 4 }), cue = p.brace[0], { arms } = p.thing.seat, held = t => Object.values(rideHands(fit, ride, t)).filter(h => Math.abs(h.position.y - arms.y) < .05 && Math.abs(Math.abs(h.position.x) - arms.x) < .03).length;
  assert.equal(held(cue - .6), 2);
  const bend = t => ridePose(fit, ride, t).joints.head.pitch + ridePose(fit, ride, t).joints.spine.lean;
  assert.ok(bend(cue - .4) > bend(cue - 1.8) + 5);
  let moved = 0, a = null, b = null;
  for (let t = 0; t < p.duration; t += 1 / 60) {
    const hands = evaluateRide(rider, fit, ride, t, { thing: samplePushedThing(p, t) });
    assert.ok(hands.left.positionError < .02 && hands.right.positionError < .02, 'out of reach at ' + t.toFixed(2));
    const c = rideHands(fit, ride, t).right.position;
    if (a) assert.ok(c.clone().add(a).addScaledVector(b, -2).length() * 3600 < 40, 'the hand jumps at ' + t.toFixed(2));
    if (b && c.distanceTo(b) > .002) moved++;
    a = b; b = c.clone();
  }
  assert.ok(moved > 60);
  rider.dispose();
});

test('a free hand can hold something else', () => {
  const p = plan('pushchair', { hands: 'right' }), r = evaluatePush(skeleton, p, 3), target = chestTarget(skeleton, 'left');
  const left = solveHandChain(skeleton, 'left', target, { spine: false });
  assert.deepEqual(p.holding, ['right']);
  assert.ok(left.positionError < .002 && r.hands.right.positionError < .002 && !r.hands.left);
});

test('margins report how close a slope, a kerb or a corner is to the limit', () => {
  const chair = { thing: 'wheelchair', load: 75 }, flat = assessPush(chair), limit = assessPush({ ...chair, slope: flat.steepest });
  assert.ok(flat.margins.push > .7 && Math.abs(limit.margins.push) < 1e-6);
  assert.ok(assessPush({ ...chair, load: 120 }).steepest < flat.steepest && assessPush({ ...chair, pusher: { strength: 1.3 } }).steepest > flat.steepest);
  assert.ok(assessPush({ ...chair, slope: 8 }).measured.able === 0 && flat.measured.able === flat.measured.of);
  assert.ok(assessPush({ ...chair, slope: 12 }).margins.frictionWet < 0);
  assert.ok(assessKerb({ ...chair, height: .12 }).lift > assessKerb({ thing: 'pushchair', load: 12, height: .12 }).lift);
  const clear = [.9, 1.2, 1.5].map(before => assessCorner({ thing: 'wheelchair', before }).clear);
  assert.ok(clear[0] < 0 && clear[1] > 0 && clear[2] > clear[1]);
});

test('a record of your own needs only sizes, masses, wheels and handles', () => {
  const trolley = { schema: 1, id: 'trolley', label: 'Trolley', mass: 20, size: [.6, 1.05, .95], wheels: { fixed: { x: .24, z: -.3, r: .06 }, casters: { x: .2, z: .3, r: .06, trail: .03 }, rolling: .02 },
    handles: { type: 'bar', x: .18, y: 1.02, z: -.5, radius: .015 }, extensions: { shop: { bags: 4 } }, solid: [[[-.25, .1, -.3], [.25, .3, .4]]] };
  assert.equal(plan(trolley, { handleHeight: .98 }).thing.extensions, trolley.extensions);
  const p = plan(trolley, { load: 25, route: [[0, 0], [0, 3], [3, 3]] });
  for (const { t, r } of frames(p, 1 / 4)) for (const side of p.holding) assert.ok(r.hands[side].positionError < .002, 'lost at ' + t);
  assert.ok(samplePushedThing(p, p.duration).distance > 5);
});

test('mistakes are named', () => {
  assert.throws(() => readAid('sledge'), /Unknown aid sledge/);
  const { wheelchair } = aids, wheels = { ...wheelchair.wheels, fixed: { x: .27, z: -.17, r: 0 } };
  assert.throws(() => readAid({ ...wheelchair, wheels }), /Manual wheelchair: wheels\.fixed\.r should be above 0, the radius in metres; it is 0/);
  const centimetres = JSON.parse(JSON.stringify(wheelchair, (key, v) => typeof v === 'number' && !['schema', 'mass'].includes(key) ? v * 100 : v));
  assert.throws(() => readAid(centimetres), /at most 3, in metres/);
  assert.throws(() => plan('wheelchair', { handleHeight: .55 }), /handles within reach: at 0\.55 m they are \d+ cm too low/);
  assert.throws(() => readAid({ ...wheelchair, wheels: undefined }), /wheels/);
  assert.throws(() => readAid({ ...wheelchair, schema: 2 }), /schema should be 1/);
  assert.throws(() => readAid({ ...wheelchair, contacts: {} }), /contacts\.seat is missing, and `seat` needs it/);
  assert.throws(() => plan('stick'), /Walking stick has no `handles`/);
  assert.throws(() => plan('pram', { load: -1 }), RangeError);
  assert.throws(() => plan('pram', { hands: 'none' }), RangeError);
  assert.throws(() => plan('pram', { route: [[0, 0], [0, 1], [1, 1]], turnRadius: 3 }), RangeError);
  assert.throws(() => planKerb({ skeleton, thing: 'rollator', kerb: { height: .1 } }), RangeError);
  assert.throws(() => planKerb({ skeleton, thing: 'pram', kerb: { height: .1, distance: .8 } }), RangeError);
  assert.throws(() => evaluatePush(skeleton, plan('pram'), NaN), TypeError);
});

const folder = process.env.HUMAN_BASES;

// Older women leant 7 to 12° over grips that fit, 3 to 5° further with poor
// balance (Choi et al. 2015). Catches people who hang over grips that fit.
test('people stay upright over rollator grips that fit, frail ones a little less, and stoop over low ones', { skip: !folder }, async () => {
  for (const sex of ['female', 'male']) {
    const person = assembleHuman(await loadHuman(join(folder, sex + '_base.glb')), { level: 'crowd' });
    person.setPose({});
    const free = freely(person, { speed: .9 }).lean, [fit, ...low] = stoops(person, [0, .02, .04, .06, .08]), weak = behind(person, { speed: .9, walker: frail });
    assert.ok(fit.lean - free < 4.5 && fit.elbow > 15, `${sex} leans ${fit.lean - free}° further than in a free walk, elbows ${fit.elbow}°`);
    assert.ok(weak.lean - fit.lean > 2 && weak.lean - fit.lean < 6, `frail people lean ${weak.lean - fit.lean}° further`);
    assert.ok(low.at(-1).lean - fit.lean > 10, `${low.at(-1).lean - fit.lean}° over low grips`);
    person.dispose();
  }
});

// Short arms and legs are the hard case: grips too high, a lever too far away,
// and arms that lock on the way down.
for (const sex of folder ? ['female', 'male'] : []) test(sex + ' hips tip a little further forward behind a load', async () => {
  const own = assembleHuman(await loadHuman(join(folder, sex + '_base.glb')), { level: 'live' });
  tips(own, sex, ['pram', 'wheelchair', 'rollator']);
  own.dispose();
});

test('a short person fits a rollator, a ramp and the tipping lever', { skip: !folder }, async () => {
  const person = assembleHuman(await loadHuman(join(folder, 'female_base.glb')), { heightScale: .905, level: 'crowd' }), { skeleton, bones } = person;
  person.setPose({});
  const middle = list => list.sort((a, b) => a - b)[list.length >> 1], walk = planPush({ skeleton, thing: 'rollator', route: [[0, 0], [0, 3]] }), bend = [], lean = [];
  for (let t = 0; t < walk.duration; t += .1) { const r = evaluatePush(skeleton, walk, t); bend.push(r.hands.left.elbowFlex * deg); lean.push(r.lean * deg); }
  assert.ok(middle(bend) > 20 && middle(bend) < 34 && middle(lean) < 10, `elbows ${middle(bend)}°, lean ${middle(lean)}°`);
  const down = planPush({ skeleton, thing: 'wheelchair', load: 72, route: [[0, 0], [0, 2]], ground: groundSlope({ pitch: -4.8, start: -3 }) });
  for (let t = 0; t < down.duration + 1; t += .1) { const { left, right } = evaluatePush(skeleton, down, t).hands; assert.ok(left.positionError < .001 && right.positionError < .001 && left.elbowFlex * deg > 4, 'downhill at ' + t); }
  const kerb = planKerb({ skeleton, thing: 'wheelchair', load: 72 }), { lever } = kerb.thing;
  for (let t = kerb.begin + 1; t < kerb.begin + 1.7; t += .05) {
    const { thing } = evaluatePush(skeleton, kerb, t), gap = at(bones.ball_r).distanceTo(new Vector3(-lever.x, lever.y, lever.z).applyQuaternion(thing.quaternion).add(thing.position));
    assert.ok(gap < .045, `foot ${gap} m from the lever`);
  }
  person.dispose();
});

test('a broad person in a jacket sits in front of the backrest, not in it', { skip: !folder }, async () => {
  const thing = readAid('wheelchair'), { back: [, height, depth], seat: [, low] } = thing.contacts, p = new Vector3();
  const person = assembleHuman(await loadHuman(join(folder, 'female_base.glb')), { level: 'crowd', morphs: { weight: 1, body_fat_soft: 1 }, proportions: { waist: { depth: 1.2 }, pelvis: { depth: 1.2 } }, wardrobe: ['field_jacket', 'jeans'] });
  person.setPose(fitRider(person, thing, { slouch: 1.2 }).pose);
  let through = 0;
  person.root.traverse(o => {
    for (let i = 0; /^Garment/.test(o.material?.name) && i < o.geometry.attributes.position.count; i++) {
      const { x, y, z } = o.getVertexPosition(i, p).applyMatrix4(o.matrixWorld);
      // The backrest leans 5 degrees.
      if (Math.abs(x) < .15 && y > low + .06 && y < low + .4) through = Math.max(through, depth + (height - y) * Math.tan(5 / deg) - z);
    }
  });
  assert.ok(through < .01, `${(through * 1000).toFixed()} mm into the backrest`);
  person.dispose();
});
