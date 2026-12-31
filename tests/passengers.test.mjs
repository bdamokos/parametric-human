import { join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Box3, Quaternion, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { evaluatePassenger, planPassenger, standHold, vehicleMotion, vehicles } from 'parametric-human/solvers';
import { aids, createAid, moveAid } from 'parametric-human/props/aids';
import { createHold, moveHold } from 'parametric-human/props/holds';
import { createPhone } from 'parametric-human/props/phones';
import { createPhoneInteraction } from 'parametric-human/solvers/phone-interaction';
import { posing, smooth as even } from './support/continuity.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const at = b => b.getWorldPosition(new Vector3()), smooth = x => { const u = Math.min(1, Math.max(0, x)); return u * u * (3 - 2 * u); };
// The floor speeds up at `size` m/s² from 1 s to 4 s, ahead or to the left.
const push = (size, way = 'z', duration = 8) => ({ duration, at: t => ({ x: 0, y: 0, z: 0, [way]: size * (smooth((t - 1) / .6) - smooth((t - 4) / .6)) }) });
// Towards `turn` degrees to the left of ahead for so many seconds: a jolt, or a push that lasts.
const slanted = (size, turn, seconds) => { const up = seconds > 1 ? .4 : .15; return { duration: seconds + 6.6, at: t => { const a = size * (smooth((t - 1) / up) - smooth((t - 1 - seconds) / up)); return { x: a * Math.sin(turn * Math.PI / 180), z: a * Math.cos(turn * Math.PI / 180) }; } }; };
const human = assembleHuman(syntheticHuman()), holds = ['pole', 'rail', 'strap'];
// A strap that hangs 3 cm higher than one for this person: a hard brake tears the hand off it.
const highStrap = () => { const { at: [x, y, z], ...hold } = standHold(human, 'strap'); return { ...hold, at: [x, y + .03, z] }; };

test('a ride gets to its speeds and comes to a stop', () => {
  for (const kind of Object.keys(vehicles)) {
    const ride = vehicleMotion(kind, { shake: null, waves: null });
    let speed = 0, top = 0, dt = .01;
    for (let t = 0; t < ride.duration; t += dt) {
      speed += ride.at(t).z * dt; top = Math.max(top, speed);
      assert.ok(Math.abs(speed - ride.speed(t)) < .1, `${kind} at ${t} s`);
    }
    assert.ok(Math.abs(top - vehicles[kind].speed) < .2, kind + ' reaches ' + top);
    assert.ok(Math.abs(speed) < .1, kind + ' ends at ' + speed);
  }
  const bend = vehicleMotion('tram', { shake: null, legs: [{ speed: 10, seconds: 8, radius: 100 }] });
  assert.ok(Math.abs(bend.at(7).x - 1) < .02, 'a bend to the left pushes the floor to the left');
  assert.throws(() => vehicleMotion('sledge'), /bus, tram, metro, train, ferry/);
});

test('people face to the left with a yaw of 90 and lean to their right in degrees, and a wrong name is told', () => {
  const plan = planPassenger({ human, motion: push(.8), place: { yaw: 90 } }), { lean } = evaluatePassenger(human, plan, 3.4);
  assert.ok(at(human.bones.foot_l).z < at(human.bones.foot_r).z, 'the left foot is on the side of the rear');
  assert.ok(-lean.x > .2 && Math.abs(lean.z) < .01, 'leans ' + JSON.stringify(lean));
  assert.throws(() => planPassenger({ human, motion: push(1), holds: 'pole' }), /Unknown option for a passenger holds\. Expected human, motion, hold,/);
  assert.throws(() => planPassenger({ human, motion: push(1), place: { angle: 90 } }), /place angle/);
  assert.throws(() => evaluatePassenger(human, plan, 1, { poses: {} }), /pose, life, vehicle/);
  assert.throws(() => vehicleMotion('bus', { leg: [] }), /legs, seed/);
  assert.throws(() => standHold(human, 'rail', { heigth: 1.9 }), /height/);
  assert.throws(() => createHold(plan.hold, { color: '#fff' }), /colors/);
});

test('the body leans into a push, takes a hold for more, and steps before it falls', () => {
  const plan = (size, hold, way) => planPassenger({ human, motion: push(size, way), hold });
  for (const way of ['x', 'z']) {
    const calm = plan(.5, null, way), s = calm.balance.sample(2.6);
    assert.equal(calm.steps.length, 0);
    assert.ok(s[way] > .01, 'leans ' + s[way]);
    assert.ok(plan(1.8, null, way).steps.length > 0);
    // The hand pulls the way that the floor goes, and saves a step.
    const held = plan(1.2, 'pole', way);
    assert.ok(held.balance.sample(2.6).forces[0][way] > 25, 'pulls ' + held.balance.sample(2.6).forces[0][way]);
    assert.equal(held.steps.length, 0);
  }
  assert.throws(() => plan(5, null), /throws a person over without a hold.*falls in a vehicle are not covered: ask less of the floor, or give a `hold`/);
  assert.throws(() => planPassenger({ human, motion: push(1), hold: standHold(human, 'strap', { height: 2.6 }) }), /within reach/);
});

// Catches a person without a hold who sways on the edge of the shoes and steps
// again and again in a push that lasts, stays bent after the step, crosses the
// feet or closes them while the floor pushes, or falls over in an ordinary ride.
test('one step is enough for a push that lasts, and people without a hold stand through ordinary rides', () => {
  for (const size of [-1.8, -1.4, 1.4, 1.8]) {
    const plan = planPassenger({ human, motion: { duration: 7, at: t => ({ z: size * Math.min(1, Math.max(0, 2 * t - 2)) }) }, hold: null }), { steps } = plan;
    assert.equal(steps.length, 1, steps.length + ' steps at ' + size);
    // The body leans from its new place, against the way it stepped.
    const { lean } = evaluatePassenger(human, plan, 5);
    assert.ok(lean.z * Math.sign(size) > 0 && Math.abs(lean.z) < 12, `leans ${lean.z}° at ${size}`);
  }
  const wide = ({ left, right }) => Math.hypot(left.x - right.x, left.z - right.z);
  let narrowed = 0;
  for (const kind of ['bus', 'tram', 'metro']) for (let seed = 0; seed < 24; seed++) {
    const motion = vehicleMotion(kind, { seed }), { steps, balance } = planPassenger({ human, motion, hold: null, place: { yaw: [0, -60, 90][seed % 3] } });
    for (const { lift, land, back } of steps) {
      const feet = balance.feet(land), { x, z } = motion.at((lift + land) / 2), what = `${kind} ${seed}, step at ${lift.toFixed(1)} s: `;
      assert.ok(feet.left.x - feet.right.x > .1, what + 'the feet cross');
      assert.ok(wide(feet) < .75, what + `the feet are ${wide(feet)} m apart`);
      if (!back && Math.hypot(x, z) > .5 && wide(feet) < wide(balance.feet(lift)) - .03) narrowed++;
    }
  }
  assert.ok(narrowed < 4, narrowed + ' steps bring the feet together while the floor still pushes');
  // A push that ends while the foot is in the air.
  for (const size of [-2, 2]) for (const seconds of [.3, .6, 1]) for (const way of ['x', 'z']) planPassenger({ human, motion: { duration: 6, at: t => ({ [way]: size * (smooth((t - 1) / .4) - smooth((t - 1 - seconds) / .4)) }) }, hold: null });
});

test('the hand stays on its hold, the soles on the floor, and nothing jumps', () => {
  for (const type of holds) for (const motion of [push(1, 'z', 6), push(-2.4, 'z', 6), vehicleMotion('bus', { legs: [{ speed: 9, seconds: 3 }, { speed: 9, seconds: 4, radius: 90 }] })]) {
    const plan = planPassenger({ human, motion, hold: type }), before = [];
    assert.equal(plan.steps.length > 0, motion.at(2).z < -2, 'steps only for a hard brake');
    let miss = 0, slide = 0, sharpest = 0, bent = 0, last;
    for (let i = 0; i <= motion.duration * 60; i++) {
      const o = evaluatePassenger(human, plan, i / 60);
      const d = at(human.bones.hand_r).distanceTo(o.hold.point);
      miss = Math.max(miss, o.hands.right.positionError);
      bent = Math.max(bent, Math.abs(o.hands.right.wristDeviation) * 180 / Math.PI);
      assert.ok(d > .05 && d < .13, `${type}: the palm is ${d} m from the hold`);
      const feet = ['l', 'r'].map(s => at(human.bones['foot_' + s]));
      for (const [k, side] of ['left', 'right'].entries()) if (o.planted[side] && last?.[k].planted) slide = Math.max(slide, feet[k].distanceTo(last[k].at));
      last = feet.map((p, k) => ({ at: p, planted: o.planted[['left', 'right'][k]] }));
      const points = ['head', 'pelvis', 'lowerarm_r', 'calf_l', 'calf_r'].map(b => at(human.bones[b]));
      if (before.length === 2) points.forEach((p, k) => { sharpest = Math.max(sharpest, p.clone().add(before[0][k]).addScaledVector(before[1][k], -2).length() * 3600); });
      before.splice(0, before.length - 1); before.push(points);
    }
    assert.ok(miss < .002, `${type} is missed by ${miss}`);
    if (!plan.steps.length) assert.ok(bent < 30, `${type}: the wrist bends ${bent}° sideways`);
    assert.ok(slide < .001, `${type}: a foot slides by ${slide}`);
    assert.ok(sharpest < 75, `${type}: a joint jerks at ${sharpest} m/s²`);
  }
});

// Catches a knee that flicks for a frame as a foot lands at the end of a stretched leg, or steps
// again before its heel has settled.
test('steps that catch the body and lead back to the hold go without jumps', () => {
  for (const [size, seconds, hold] of [[-4.2, .6, highStrap()], [-3.6, 2.4, highStrap()], [-3, 1, null]]) {
    const plan = planPassenger({ human, motion: slanted(size, 0, seconds), hold });
    even(`${size} m/s² for ${seconds} s`, posing(human)(t => evaluatePassenger(human, plan, t)), { from: 1, to: seconds + 6, step: 1 / 30, fastest: 9, jump: 1e-3 });
  }
});

// Catches a body that hangs backwards when a hard brake ends, and steps on a bus
// that has long stood still.
// Catches a foot that lifts before the weight is on the other one, or that lands where the
// arm does not reach: the person stands in a lunge for long, or stumbles again seconds after the jolt.
test('feet close soon after a jolt, and then the person stands', () => {
  for (const [size, turn, hold] of [[2.2, 180, null], [3.8, 150, 'strap'], [3, 180, 'strap'], [3.6, 180, 'pole']]) {
    const { steps, balance } = planPassenger({ human, motion: slanted(size, turn, .5), hold }), caught = steps.findLast(s => !s.back), closed = steps[steps.indexOf(caught) + 1], what = `${hold}, ${size} m/s² at ${turn}°: `;
    assert.ok(caught.lift < 2.95, `${what}a catch ${caught.lift - 1.65} s after the jolt`);
    assert.ok(closed?.back && closed.lift - caught.land < 1.7, `${what}the feet close ${closed?.lift - caught.land} s after the catch`);
    for (let t = steps.at(-1).land; t < balance.duration; t += .05) {
      const { left, right } = balance.feet(t), { x, z } = balance.sample(t), off = Math.hypot(balance.start[0] + x - (left.x + right.x) / 2, balance.start[1] + z - (left.z + right.z) / 2 - .06);
      assert.ok(hold === 'pole' || off < .12, `${what}the body goes ${off} m past the feet at ${t} s`);
    }
  }
});

test('who caught a brake catches the stop too, and then stands', () => {
  for (const [braking, yaw, seed] of [[1.2, 0, 4], [1.4, 62, 4], [2, 20, 1]]) {
    const motion = vehicleMotion('bus', { seed, braking, legs: [{ speed: 5, seconds: 6 }, { speed: 0, seconds: 8 }] }), { steps, balance } = planPassenger({ human, motion, hold: null, place: { yaw } });
    let stop = 6, back = 0;
    while (motion.speed(stop) > .02) stop += .02;
    for (let t = 0; t < 14; t += .02) back = Math.max(back, -balance.sample(t).lean.z * 180 / Math.PI);
    assert.ok(back < 18, `leans ${back}° back at ${braking} m/s²`);
    assert.ok(steps.length > 0 && steps.every(s => s.back || s.lift < stop + 1), `a catch ${steps.at(-1).lift - stop} s after the stop`);
  }
});

// Catches a hand that lets go and jumps back when the body goes far to one side,
// with a step or without.
test('pushed hard from the side the hand stays on its hold and the elbow follows evenly, or the ride is refused', () => {
  let ridden = 0;
  for (const hold of holds) for (const hand of ['left', 'right']) for (const size of [2.1, -2.1, 2.4, -2.4]) {
    let plan;
    try { plan = planPassenger({ human, motion: push(size, 'x', 3), hold, hand }); } catch (error) { assert.match(error.message, /tears the hand off its hold|even with a hold/); continue; }
    ridden++;
    let last;
    for (let i = 90; i <= 170; i++) {
      const { positionError, elbow } = evaluatePassenger(human, plan, i / 60).hands[hand], what = `${hold}, ${hand} hand, ${size} m/s² at ${(i / 60).toFixed(2)} s: `;
      assert.ok(positionError < .002, what + `off by ${positionError}`);
      if (last) assert.ok(elbow.distanceTo(last) < .06, what + `the elbow jumps by ${elbow.distanceTo(last)}`);
      last = elbow.clone();
    }
  }
  // Below 21 people no longer grip harder where their arm would come off.
  assert.ok(ridden > 20, `only ${ridden} of 24 rides`);
});

// Catches a rider who stands the same in a push as in a quiet vehicle: the arm on
// the strap stays bent and the knees stiff.
test('in a push from the side the arm on a strap straightens and the knees give', () => {
  const plan = planPassenger({ human, motion: push(1.4, 'x'), hold: 'strap' }), { upperarm_r, lowerarm_r, hand_r, pelvis } = human.bones;
  // Once the push is steady the knees straighten again, and the arm bends a little with them.
  const [quiet, pushed, steady] = [0, 1.6, 3.2].map(t => {
    evaluatePassenger(human, plan, t);
    const elbow = at(lowerarm_r);
    return { bend: 180 - at(upperarm_r).sub(elbow).angleTo(at(hand_r).sub(elbow)) * 180 / Math.PI, height: at(pelvis).y };
  });
  assert.ok(pushed.bend < quiet.bend - 8, `the elbow bends ${pushed.bend}°, and ${quiet.bend}° at rest`);
  assert.ok(pushed.height < quiet.height - .012, `the pelvis goes down by ${quiet.height - pushed.height} m`);
  assert.ok(steady.height > quiet.height - .4 * (quiet.height - pushed.height), `the pelvis stays down by ${quiet.height - steady.height} m`);
});

// Catches an elbow that snaps from one side of the arm to the other within a frame
// or two while the hand stays where it is.
test('on every hold the elbow goes evenly through hard pushes from all sides, read in any order', () => {
  const { lowerarm_r, upperarm_r, hand_r } = human.bones;
  for (const hold of holds) for (const [size, turn] of [[2.4, 90], [2.4, 180], [2.8, 45], [2.8, 270], [3.2, 0], [3.2, 135]]) {
    const plan = planPassenger({ human, motion: slanted(size, turn, 2.4), hold }), what = `${hold}, ${size} m/s² at ${turn}°, `, joints = [];
    for (let i = 0; i <= 330; i++) { evaluatePassenger(human, plan, i / 60); joints.push([lowerarm_r, upperarm_r, hand_r].map(at)); }
    joints.forEach(([elbow, ...ends], i) => {
      if (i < 2) return;
      const [last, before] = [joints[i - 1], joints[i - 2]], own = elbow.distanceTo(last[0]) - Math.max(...ends.map((p, k) => p.distanceTo(last[k + 1])));
      assert.ok(own < .025, what + `the elbow goes ${own} m further than the arm at ${i / 60} s`);
      const jerk = elbow.clone().addScaledVector(last[0], -2).add(before[0]).length();
      assert.ok(jerk < .014, what + `the elbow jumps by ${jerk} m at ${i / 60} s`);
    });
    for (const i of [250, 100, 160]) { evaluatePassenger(human, plan, i / 60); assert.ok(at(lowerarm_r).distanceTo(joints[i][0]) < 1e-9, what + 'another elbow when read again'); }
  }
});

// Catches a rider who is refused, frozen on the hold, or stays without it after a jolt
// that people get through with a step or two.
test('a hard jolt is lived through with a step, and a hand that is torn off takes hold again', () => {
  for (const hold of [...holds, null]) for (const turn of [0, 90, 180, 315]) {
    const { steps } = planPassenger({ human, motion: slanted(4, turn, .35), hold });
    assert.ok(steps.filter(s => !s.back).length < 4, `${steps.length} steps on ${hold} at ${turn}°`);
  }
  const motion = slanted(-3.6, 0, 2.4), plan = planPassenger({ human, motion, hold: highStrap() }), [{ lift, reach, hold }] = plan.releases;
  assert.ok(lift > 1 && lift < 2 && reach > 3.4 && hold - reach >= .5 && hold - reach <= .8 && hold < 9, `off at ${lift} s, back from ${reach} to ${hold} s`);
  const { head, hand_r, middle_03_r, thigh_l, calf_l, foot_l, thigh_r, calf_r, foot_r } = human.bones, bent = joints => { const [a, b, c] = joints.map(at); return 180 - a.sub(b).angleTo(c.sub(b)) * 180 / Math.PI; };
  let low = Infinity, tall, knees = 0, last, open = 0;
  for (let i = 0; i <= motion.duration * 60; i++) {
    const t = i / 60, o = evaluatePassenger(human, plan, t), held = !(t > lift && t < hold), palm = at(hand_r);
    assert.equal(o.hold.held, held);
    assert.equal(o.hands.right.held, held);
    if (held) assert.ok(o.hands.right.positionError < .002 && palm.distanceTo(o.hold.point) < .13, `the hand is off its hold at ${t} s`);
    else open = Math.max(open, palm.distanceTo(at(middle_03_r)));
    if (last) assert.ok(palm.distanceTo(last) < .12, `the hand jumps by ${palm.distanceTo(last)} m at ${t} s`);
    last = palm;
    tall ??= at(head).y; low = Math.min(low, at(head).y);
    if (t > 1.4 && t < 2.2) knees = Math.max(knees, bent([thigh_l, calf_l, foot_l]), bent([thigh_r, calf_r, foot_r]));
  }
  evaluatePassenger(human, plan, 0);
  assert.ok(open > at(hand_r).distanceTo(at(middle_03_r)) + .01, 'the fingers stay closed');
  assert.ok(low < tall - .08 && knees > 50, `the head goes down by ${tall - low} m, and a knee bends ${knees}°`);
  assert.throws(() => planPassenger({ human, motion, hold: highStrap(), letGo: false }), /tears the hand off its hold|even with a hold/);
});

// Catches a rider who crouches, leans or lifts a foot before a jolt that nobody could know of.
test('nobody gets ready for a sudden jolt, and the feet answer it after a quarter of a second', () => {
  for (const hold of ['pole', 'strap', null]) for (const seed of [0, 1]) {
    const jolt = slanted(3.5, 150, .4), bones = ['pelvis', 'head', 'hand_l', 'foot_l', 'foot_r'].map(name => human.bones[name]);
    const [calm, hit] = [{ duration: jolt.duration, at: () => ({ x: 0, z: 0 }) }, jolt].map(motion => planPassenger({ human, motion, hold, seed }));
    for (const t of [.2, .5, .8, .95, 1.02]) {
      const [before, now] = [calm, hit].map(plan => { evaluatePassenger(human, plan, t); return bones.map(at); }), far = Math.max(...now.map((p, i) => p.distanceTo(before[i])));
      assert.ok(far < .004, `${hold}: moves by ${far} m at ${t} s, before the jolt at 1 s`);
    }
    const first = Math.min(...hit.steps.map(s => s.lift));
    assert.ok(first > 1.2 && first < 1.7, `${hold}: a foot comes up ${first - 1} s after the jolt`);
  }
});

// Catches a rider with a pole in the hand who trips about with one small step after the other.
test('with a hand on a pole a jolt takes a step at most now and then, and no foot goes up and down on the spot', () => {
  let taken = 0;
  for (const turn of [0, 45, 90, 135, 180, 225, 270, 315]) {
    const { steps } = planPassenger({ human, motion: slanted(2.5, turn, .5), hold: 'pole' }), caught = steps.filter(s => !s.back);
    taken += caught.length;
    for (const { side, from, to, lift } of caught) assert.ok(Math.hypot(to.x - from.x, to.z - from.z) > .08, `the ${side} foot steps ${Math.hypot(to.x - from.x, to.z - from.z)} m at ${lift} s`);
  }
  assert.ok(taken < 5, taken + ' steps in eight jolts');
});

// Catches a rider whose face runs into the hand that holds the pole, and a foot that taps down and
// goes back at once.
test('thrown at a pole people keep the face clear of the hand, and a foot that catches them stands', () => {
  const { head, hand_r, middle_01_r, thumb_02_r } = human.bones, catches = [];
  for (const size of [-3.5, -4]) for (const turn of [-20, -10, 0, 20]) {
    const plan = planPassenger({ human, motion: slanted(size, turn, .45), hold: 'pole' }), { steps } = plan;
    for (let t = 1; t < 3; t += 1 / 30) {
      const { hold: { held } } = evaluatePassenger(human, plan, t), far = Math.min(...[hand_r, middle_01_r, thumb_02_r].map(b => at(b).distanceTo(at(head))));
      assert.ok(held && far > .2, `the head comes within ${far} m of the hand at ${t} s, ${size} m/s² at ${turn}°`);
    }
    for (const { side, land, back } of steps) if (!back) catches.push((steps.find(s => s.side === side && s.lift >= land)?.lift ?? Infinity) - land);
  }
  assert.ok(catches.length && Math.min(...catches) >= .35, `a foot stands for ${Math.min(...catches)} s`);
});

// Catches a lunge down to the floor, a shin that folds over a flat shoe, and feet that stay apart.
test('in a hard jolt the hips stay up, and the heel comes up before the ankle bends too far', () => {
  const { thigh_l, thigh_r } = human.bones, up = () => Math.min(at(thigh_l).y, at(thigh_r).y);
  human.setPose({ surfaceY: 0 }); human.root.position.set(0, 0, 0); human.root.quaternion.identity(); human.root.updateMatrixWorld(true);
  const tall = up();
  for (const hold of ['pole', 'strap', null]) for (const turn of [0, 60, 180, 300]) {
    const motion = slanted(3.5, turn, .5), plan = planPassenger({ human, motion, hold });
    let low = tall, most = 0;
    for (let t = .8; t < 4; t += 1 / 60) {
      evaluatePassenger(human, plan, t);
      low = Math.min(low, up());
      // A shin that stands upright over a flat foot makes 64 degrees with it, and an ankle bends by about 30.
      for (const s of ['l', 'r']) { const [knee, ankle, ball] = ['calf_', 'foot_', 'ball_'].map(name => at(human.bones[name + s])); most = Math.max(most, ankle.clone().sub(knee).angleTo(ball.sub(ankle)) * 180 / Math.PI); }
    }
    assert.ok(low > .7 * tall, `${hold} at ${turn}°: the hips go down to ${low} of ${tall} m`);
    assert.ok(most < 101, `${hold} at ${turn}°: an ankle bends to ${most}°`);
    // Nobody waits astride for the next jolt.
    const [now, first] = [6, 0].map(t => { evaluatePassenger(human, plan, t); return at(human.bones.foot_l).sub(at(human.bones.foot_r)); });
    assert.ok(now.distanceTo(first) < .26, `${hold} at ${turn}°: the feet stay ${now.distanceTo(first)} m further apart`);
  }
});

// Catches a hand that finds its hold again behind the person's back.
test('the head turns to the hold before the hand goes back to it', () => {
  const plan = planPassenger({ human, motion: slanted(-3.6, 0, 2.4), hold: highStrap() }), [{ reach, hold }] = plan.releases, { head } = human.bones, turned = () => head.getWorldQuaternion(new Quaternion());
  human.setPose({ surfaceY: 0 }); human.root.quaternion.identity(); human.root.updateMatrixWorld(true);
  const rest = turned().invert(), off = t => { const { hold: { point } } = evaluatePassenger(human, plan, t); return new Vector3(0, 0, 1).applyQuaternion(turned().multiply(rest)).angleTo(point.clone().sub(at(head))) * 180 / Math.PI; };
  const before = off(reach - .7), then = [reach, (reach + hold) / 2, hold].map(off);
  assert.ok(before > 45 && then.every(x => x < 32), `the hold is ${before}° off the face, and then ${then.map(Math.round)}°`);
});

// Catches an arm that swings down from its strap and up again stretched out like a gate, and somebody who
// lifts the foot in front while the body still hangs ahead of the other one's toes, with nothing to hold on to,
// or walks back to the hold bent forward over the toes, where everybody would topple.
test('an arm without its hold bends on the way, and the body comes back before the last step does', () => {
  const plan = planPassenger({ human, motion: slanted(-3.6, 0, 2.4), hold: highStrap() }), [{ lift, reach, hold }] = plan.releases, { bones } = human;
  const elbow = t => { evaluatePassenger(human, plan, t); const [a, b, c] = ['upperarm_r', 'lowerarm_r', 'hand_r'].map(name => at(bones[name])); return b.clone().sub(a).angleTo(c.sub(b)) * 180 / Math.PI; };
  const most = (from, to) => Math.max(...Array.from({ length: 13 }, (_, i) => elbow(from + (to - from) * i / 12))), [down, up] = [most(lift, lift + .75), most(reach, hold)];
  assert.ok(down > 75 && up > 75, `the elbow bends ${down}° on the way down and ${up}° on the way up`);
  const last = plan.steps.filter(s => s.lift < reach).at(-1), { feet } = (evaluatePassenger(human, plan, last.lift), { feet: at(bones['ball_' + (last.side === 'left' ? 'r' : 'l')]) }), past = at(bones.pelvis).z - feet.z;
  assert.ok(last.back && past < .06, `the hips are ${past} m past the toes that stay`);
  const walk = plan.steps.filter(s => s.back && s.lift < reach);
  for (let t = walk[0].lift; t < last.land; t += .05) {
    evaluatePassenger(human, plan, t);
    const [hips, neck, ...toes] = ['pelvis', 'neck_01', 'ball_l', 'ball_r'].map(name => at(bones[name]).z), front = Math.max(...toes);
    assert.ok(hips < front + .03 && neck < front + .06, `the hips are ${hips - front} m and the neck ${neck - front} m past the toes in front at ${t} s`);
  }
});

// Catches a rail at the height of the crown: in a brake the head goes through it.
test('the head passes below a rail', () => {
  human.setPose({});
  const crown = human.bones.head.worldToLocal(at(human.bones.head).setY(new Box3().setFromObject(human.root, true).max.y));
  for (const size of [-3.5, 3.5, -1.2]) {
    const plan = planPassenger({ human, motion: slanted(size, 0, .6), hold: 'rail' });
    for (let t = 0; t < 6; t += .05) {
      evaluatePassenger(human, plan, t);
      const room = plan.hold.at[1] - plan.hold.radius - human.bones.head.localToWorld(crown.clone()).y;
      assert.ok(room > .03, `${room} m between the head and the rail at ${t} s`);
    }
  }
});

// Catches a phone that stays where it was in a jolt while the reader's face comes down on it.
test('a phone goes along with the reader in a jolt', { skip: !process.env.HUMAN_BASES && 'set HUMAN_BASES to the folder with the GLB files' }, async () => {
  const reader = assembleHuman(await loadHuman(join(process.env.HUMAN_BASES, 'female_base.glb')), { level: 'live' }), phone = createPhone('smartphone');
  const plan = planPassenger({ human: reader, motion: slanted(-3.5, 0, .6), hold: 'strap', seed: 2 });
  let now = 0;
  const reading = createPhoneInteraction({ ...reader, setPose: pose => evaluatePassenger(reader, plan, now, { pose }) }, phone, { hand: 'left', mode: 'scroll', freeHand: 'busy' }), { head, neck_01: neck, upperarm_l: arm, lowerarm_l: fore } = reader.bones;
  let near, elbow = -Infinity;
  for (now = .5; now < 3.5; now += .05) {
    const { centre } = reading.sample(now), nose = at(head).lerp(at(neck), -.6), far = nose.distanceTo(centre);
    near = Math.min(near ?? far, far); elbow = Math.max(elbow, at(fore).y - at(arm).y);
    if (now < .6) assert.ok(far > .2, `${far} m between face and phone at rest`);
  }
  assert.ok(near > .3, `the phone comes to ${near} m from the face`);
  assert.ok(elbow < -.1, `the elbow goes up to ${elbow} m from the shoulder`);
  reader.dispose(); phone.dispose();
});

// Catches a rider who stands like a statue as long as no push comes, and one whom a
// brake finds with stiff knees.
test('in a steady vehicle people keep moving a little over planted feet, and get ready for a brake', () => {
  const bus = vehicleMotion('bus', { legs: [{ speed: 8, seconds: 30 }] }), steady = { duration: 12, at: t => bus.at(t + 12) };
  const { head, pelvis, hand_l, foot_l, foot_r } = human.bones, moving = { head: .09, pelvis: .09, hand_l: .6 };
  // A free hand comes up now and then.
  for (const hold of ['strap', null]) {
    const plan = planPassenger({ human, motion: steady, hold, seed: 2 }), paths = { head: [], pelvis: [], hand_l: [], foot_l: [], foot_r: [] };
    for (let i = 0; i <= 720; i++) { evaluatePassenger(human, plan, i / 60); for (const name in paths) paths[name].push(at(human.bones[name])); }
    for (const name in moving) for (let from = 0; from < 720; from += 120) {
      const part = paths[name].slice(from, from + 120), far = Math.max(...part.map(p => p.distanceTo(part[0])));
      assert.ok(far > .003 && far < moving[name], `the ${name} moves ${far} m from ${from / 60} s on`);
    }
    for (const foot of ['foot_l', 'foot_r']) assert.ok(Math.max(...paths[foot].map(p => p.distanceTo(paths[foot][0]))) < 1e-6, 'a planted foot moves');
  }
  const early = [0, 1, 2, 3].map(seed => {
    const plan = planPassenger({ human, motion: { duration: 5, at: t => ({ z: -2 * smooth((t - 2) / .5) }) }, hold: 'pole', seed }), height = t => { evaluatePassenger(human, plan, t); return at(pelvis).y; }, tall = height(1);
    assert.ok(tall - height(2.05) > .006 && tall - height(2.05) < .04, `the hips go down by ${tall - height(2.05)} m before the brake`);
    let t = 1.2; while (tall - height(t) < .004) t += 1 / 60;
    return t;
  });
  assert.ok(Math.max(...early) - Math.min(...early) > .04, 'all get ready at the same moment: ' + early);
});

// Catches a rider without a hold who waits for seconds with the weight between the legs.
test('people without a hold keep correcting their balance with hips, shoulders and knees', () => {
  const { head, pelvis, thigh_l, calf_l, foot_l, thigh_r, calf_r, foot_r } = human.bones, bent = joints => { const [a, b, c] = joints.map(at); return 180 - a.sub(b).angleTo(c.sub(b)) * 180 / Math.PI; };
  const spread = list => { const middle = list.reduce((sum, x) => sum + x, 0) / list.length; return Math.sqrt(list.reduce((sum, x) => sum + (x - middle) ** 2, 0) / list.length); };
  for (const seed of [1, 2, 3]) {
    const plan = planPassenger({ human, motion: { duration: 16, at: () => ({ x: 0, z: 0 }) }, hold: null, seed }), hips = [], bow = [], knees = [];
    assert.equal(plan.steps.length, 0);
    for (let i = 0; i <= 320; i++) {
      evaluatePassenger(human, plan, i / 20);
      const [top, low] = [head, pelvis].map(at);
      hips.push(low.x); bow.push(top.x - low.x); knees.push(bent([thigh_l, calf_l, foot_l]) - bent([thigh_r, calf_r, foot_r]));
    }
    // Any six seconds see the weight go over.
    for (let from = 0; from <= 200; from += 20) {
      const part = list => list.slice(from, from + 120);
      assert.ok(spread(part(hips)) > .01 && spread(part(bow)) > .008, `from ${from / 20} s the hips move ${spread(part(hips))} m and the head over them ${spread(part(bow))} m`);
      assert.ok(Math.max(...part(knees)) - Math.min(...part(knees)) > 20, `the knees change by ${Math.max(...part(knees)) - Math.min(...part(knees))}° from ${from / 20} s`);
    }
  }
});

test('knees straighten again on a pole during a steady push', () => {
  const plan = planPassenger({ human, motion: { ...push(1.3), at: t => ({ x: 1.3 * smooth((t - 1) / .6) }) }, hold: 'pole' });
  const early = Math.min(...Array.from({ length: 60 }, (_, i) => plan.low(1 + i / 60)));
  assert.ok(plan.low(5) > early + .005, 'the knees stay bent throughout the push');
});

test('a seated rider’s head follows a sustained lean after the trunk', () => {
  const plan = planPassenger({ human, seat: 'power_chair', board: true, motion: push(1.1, 'x') });
  const { head, neck_01 } = human.bones, angle = b => b.getWorldQuaternion(new Quaternion());
  evaluatePassenger(human, plan, 0);
  const [rest, upright] = [angle(head), angle(neck_01.parent)];
  const measure = t => {
    evaluatePassenger(human, plan, t);
    return [angle(head).angleTo(rest), angle(neck_01.parent).angleTo(upright)];
  };
  const [headEarly, trunkEarly] = measure(1.25), [headLate, trunkLate] = measure(2.4);
  assert.ok(trunkEarly > 0 && headLate > .01 && trunkLate > .02);
  assert.ok(headEarly < trunkEarly && headLate / trunkLate > headEarly / trunkEarly, `${headEarly}/${trunkEarly} at onset, ${headLate}/${trunkLate} under steady load`);
});

// Catches a row of people who sway in step, a trunk that goes with the hips like a
// plank, and a body that glides to rest without swinging past it.
test('people sway each in their own way, the trunk after the hips, and once past the middle', () => {
  const { pelvis, head } = human.bones, trunk = human.bones.neck_01.parent, turned = b => b.getWorldQuaternion(new Quaternion());
  const rides = [0, 1, 2].map(seed => {
    const plan = planPassenger({ human, motion: push(1.2), hold: 'pole', seed }), tilt = [[], []], heads = [];
    let rest;
    for (let i = 0; i <= 480; i++) {
      evaluatePassenger(human, plan, i / 60);
      // Ahead only: the hips also drop from side to side.
      const now = [pelvis, trunk].map(turned);
      rest ??= now.map(q => q.clone().invert());
      now.forEach((q, k) => tilt[k].push(Math.abs(new Vector3(0, 1, 0).applyQuaternion(q.multiply(rest[k])).z)));
      heads.push(at(head).z);
    }
    // Both set off before the push has got to the body, to be ready for it.
    const [hips, chest] = tilt.map(list => { const most = Math.max(...list.slice(48, 84)); return list.findIndex((x, i) => i > 48 && x > most / 2) / 60; });
    assert.ok(chest - hips > .04 && chest - hips < .25, `the trunk follows ${chest - hips} s after the hips`);
    const way = Array.from({ length: 480 }, (_, i) => plan.balance.sample(i / 60).z), there = Math.max(...way), past = -Math.min(...way.slice(240));
    assert.ok(past > .05 * there && past < .35 * there, `${past} m past the middle after ${there} m`);
    assert.ok(Math.abs(way.at(-1)) < .01, `still ${way.at(-1)} m off at the end`);
    return heads;
  });
  for (const [a, b] of [[0, 1], [0, 2], [1, 2]]) {
    const apart = Math.max(...rides[a].map((z, i) => Math.abs(z - rides[b][i])));
    assert.ok(apart > .01, `two heads stay within ${apart} m of each other`);
  }
});

// Catches a hold that wanders off before a hard push: it stays where the person or `standHold` put it.
test('a rail stays in its place through a hard push, and the hand on it', () => {
  const options = { human, motion: push(-2.4, 'x', 3), hand: 'left' }, fixed = standHold(human, 'rail', { hand: options.hand });
  for (const hold of ['rail', fixed]) {
    const plan = planPassenger({ ...options, hold });
    assert.deepEqual(plan.hold.at, fixed.at);
    assert.deepEqual(plan.releases, []);
    for (let t = 0; t < 3; t += 1 / 30) assert.ok(evaluatePassenger(human, plan, t).hands.left.positionError < .002);
  }
});

// Catches a person who stands astride for as long as a push lasts.
test('after a wide step one foot comes closer while an even push lasts', () => {
  for (const size of [1.2, -1.2]) {
    const motion = { duration: 7, at: t => ({ x: t < 1.6 ? 2 * Math.sign(size) * smooth((t - 1) / .2) : 2 * Math.sign(size) + (size - 2 * Math.sign(size)) * smooth((t - 1.6) / .4) }) };
    const { balance } = planPassenger({ human, motion, hold: null }), wide = t => { const { left, right } = balance.feet(t); return Math.hypot(left.x - right.x, left.z - right.z); };
    // How soon depends on how far off the foot landed.
    const widest = Math.max(...Array.from({ length: 40 }, (_, i) => wide(1 + i / 20)));
    assert.ok(widest > .52 && wide(6) < .5, `${widest} m apart, then ${wide(6)} m`);
    if (size > 0) {
      const long = planPassenger({ human, motion: { ...motion, duration: 12 }, hold: null }).balance;
      const { left, right } = long.feet(10), end = Math.hypot(left.x - right.x, left.z - right.z), back = long.steps.filter(step => step.back).length;
      assert.ok(end < .4 && end <= wide(6) && back > 0 && back < 3, `${end} m apart after ${back} steps inwards`);
    }
  }
});

test('a hold through the body or behind it is refused, and so are numbers that are none', () => {
  const plan = options => () => planPassenger({ human, motion: push(1), ...options }), pole = (...at) => ({ hold: standHold(human, 'pole', { at }) });
  assert.throws(plan(pole(-.1, 1.2, .1)), /goes through the body/);
  assert.throws(plan(pole(-.3, 1.2, -.3)), /is behind it/);
  assert.doesNotThrow(plan(pole(-.3, 1.2, .3)));
  assert.throws(plan(pole(.15, 1.2, .35)), /takes the right arm through the chest/);
  assert.throws(plan({ hold: { type: 'pole' } }), /a place `at`/);
  assert.throws(plan({ person: { weight: 70 } }), /part of a person weight\. Expected mass, strength/);
  assert.throws(plan({ person: { mass: '70' } }), /number for the mass of a person/);
  assert.throws(plan({ motion: { duration: 3, at: () => {} } }), /numbers from the motion at 0/);
  assert.throws(plan({ place: { yaw: 'left' } }), /number for the yaw of a place/);
  assert.throws(plan({ stance: { width: NaN } }), /number for the width of a stance/);
  assert.throws(plan({ motion: { duration: 3, at: () => ({ x: NaN }) } }), /numbers from the motion at 0/);
});

test('with a pram, a rollator or a seat on wheels the hands stay on, and nothing jumps', () => {
  const motion = vehicleMotion('bus', { legs: [{ speed: 7, seconds: 7 }, { speed: 7, seconds: 3, radius: 60 }, { speed: 0, seconds: 6 }] }), back = { board: true, place: { yaw: 180 } };
  for (const [who, options] of Object.entries({ pram: { thing: 'pram', hold: 'pole' }, rollator: { thing: 'rollator' }, wheelchair: { seat: 'wheelchair', hold: 'rail', hand: 'left', ...back }, scooter: { seat: 'scooter', hold: 'pole' } })) {
    const plan = planPassenger({ human, motion, ...options }), before = [], seated = !!options.seat, held = options.hold ? [plan.hold.hand] : [];
    let miss = 0, sharpest = 0;
    for (let i = 0; i <= motion.duration * 60; i++) {
      const o = evaluatePassenger(human, plan, i / 60);
      for (const side of seated ? held : ['left', 'right']) miss = Math.max(miss, o.hands[side].positionError);
      const points = ['head', 'pelvis', 'lowerarm_l', 'lowerarm_r', 'calf_l'].map(b => at(human.bones[b]));
      if (before.length === 2) points.forEach((p, k) => { sharpest = Math.max(sharpest, p.clone().add(before[0][k]).addScaledVector(before[1][k], -2).length() * 3600); });
      before.splice(0, before.length - 1); before.push(points);
    }
    assert.ok(miss < .002, `${who}: a hand is off by ${miss}`);
    assert.ok(sharpest < 75, `${who}: a joint jerks at ${sharpest} m/s²`);
  }
});

test('the parked pram lets its carrycot rock separately from the handle and wheels', () => {
  const plan = planPassenger({ human, motion: push(1.2), thing: 'pram' });
  const model = createAid(plan.thing, { level: 'crowd' }), cot = model.getObjectByName('cot'), wheel = model.getObjectByName('fixed_left');
  const rest = wheel.quaternion.clone();
  const peak = evaluatePassenger(human, plan, 2);
  moveAid(model, peak.thing);
  const swing = cot.quaternion.angleTo(new Quaternion()) * 180 / Math.PI;
  assert.ok(swing > 0.6 && swing < 2, `the carrycot rocks by ${swing.toFixed(2)}°`);
  assert.equal(wheel.quaternion.angleTo(rest), 0);
  for (const { positionError } of Object.values(peak.hands)) assert.ok(positionError < .002);
  moveAid(model, evaluatePassenger(human, plan, 0).thing);
  assert.equal(cot.quaternion.angleTo(new Quaternion()), 0);
  model.userData.dispose();
});

test('what stands with its brakes on slides and tips where its weight says', () => {
  const ride = (size, yaw, board) => planPassenger({ human, motion: push(size), seat: 'wheelchair', board, person: { mass: 70 }, place: { yaw } });
  // 87 kg, 0.64 m above the floor and 0.14 m ahead of the axle: 2.1 m/s².
  assert.ok(Math.abs(ride(1, 0).margins.tip - (1 - 1 / 2.1)) < .02, 'margin ' + ride(1, 0).margins.tip);
  assert.throws(() => ride(2.3, 0), /tips over/);
  // Facing the rear the board behind holds it when the vehicle brakes.
  assert.ok(ride(-2.3, 180, true).margins.tip > .3);
  assert.throws(() => planPassenger({ human, motion: push(1), seat: 'wheelchair', hold: 'strap' }), /does not reach a strap/);
});

test('a strap hangs in the hand, in a vehicle that stands anywhere', () => {
  const plan = planPassenger({ human, motion: push(-2.4), hold: 'strap', hand: 'left', place: { x: 1, z: -2, yaw: 40 } });
  const strap = createHold(plan.hold), o = evaluatePassenger(human, plan, 2);
  moveHold(strap, o.hold);
  strap.updateMatrixWorld(true);
  // The bar of the strap is in the hand.
  const bar = strap.getObjectByName('strap').localToWorld(new Vector3(0, -plan.hold.length, 0));
  assert.ok(bar.distanceTo(o.hold.point) < 1e-6);
  strap.userData.dispose();
});

// A diagonal jolt used to move the elbow 10 cm in one frame even
// though the hand never let go. A firmer initial grip keeps this ride.
if (process.env.HUMAN_BASES) test('a tall rider can keep a strap through a diagonal jolt without an elbow jump', async t => {
  const rider = assembleHuman(await loadHuman(join(process.env.HUMAN_BASES, 'male_base.glb')), { level: 'crowd', heightScale: 1.1 });
  t.after(() => rider.dispose());
  const motion = { duration: 4.3, at(seconds) {
    const force = 2.6 * (smooth((seconds - 1) / .2) - smooth((seconds - 1.5) / .2)) / Math.SQRT2;
    return { x: -force, z: force };
  } };
  const plan = planPassenger({ human: rider, motion, hold: 'strap', hand: 'right' });
  let last;
  for (let i = 60; i <= 150; i++) {
    const { elbow, positionError } = evaluatePassenger(rider, plan, i / 60).hands.right;
    assert.ok(positionError < .002);
    if (last) assert.ok(elbow.distanceTo(last) < .06, `elbow jump at frame ${i}`);
    last = elbow.clone();
  }
});

if (process.env.HUMAN_BASES) test('on a dressed person a hand rests on top of a coat and behind a joystick, and shoes step on the floor', async () => {
  const rider = assembleHuman(await loadHuman(join(process.env.HUMAN_BASES, 'male_base.glb')), { level: 'live', wardrobe: ['oxford_shirt', 'chinos', 'peacoat', 'derby'] }), { bones, skeleton } = rider, p = new Vector3();
  evaluatePassenger(rider, planPassenger({ human: rider, motion: push(0), seat: 'power_chair', hands: { left: 'lap', right: 'armrests' } }), 0);
  rider.root.updateMatrixWorld(true);
  const hand = at(bones.middle_01_l), arm = skeleton.bones.map(b => /^(clavicle|upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_/.test(b.name));
  rider.root.traverse(mesh => {
    if (!mesh.isSkinnedMesh || !mesh.visible) return;
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
    for (let i = 0; i < position.count; i++) {
      if ([0, 1, 2, 3].some(j => arm[skinIndex.getComponent(i, j)] && skinWeight.getComponent(i, j) > .1)) continue;
      mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
      if (Math.hypot(p.x - hand.x, p.z - hand.z) < .02) assert.ok(p.y < hand.y, `the clothes lie ${p.y - hand.y} m over the hand`);
    }
  });
  assert.ok(at(bones.middle_03_r).z < aids.power_chair.joystick.at[2] - .01, 'the fingers reach ' + at(bones.middle_03_r).z);
  // The lowest part of the shoes, while a foot is in the air.
  const soles = [];
  rider.setPose({});
  rider.root.updateMatrixWorld(true);
  rider.root.traverse(mesh => { if (mesh.isSkinnedMesh && mesh.visible) for (let i = 0; i < mesh.geometry.attributes.position.count; i++) if (mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).y < .03) soles.push([mesh, i]); });
  const plan = planPassenger({ human: rider, motion: push(-2.8), hold: 'pole' });
  assert.ok(plan.steps.length > 1);
  for (const { lift, land } of plan.steps) for (let t = lift; t < land; t += 1 / 60) {
    evaluatePassenger(rider, plan, t);
    rider.root.updateMatrixWorld(true);
    const low = Math.min(...soles.map(([mesh, i]) => mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).y));
    assert.ok(low > -.001, `a shoe is ${low} m in the floor at ${t} s`);
  }
  rider.dispose();
});
