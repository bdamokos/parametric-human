// People in the plans of queues and corridors who ride, push or lean on something.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { personClips } from 'parametric-human/crowd';
import { travelPack, trolleyCase } from 'parametric-human/props/luggage';
import { closestPair, createMeetingActor, createRiderActor, describeRider, describeWalker, measureOutline, planPassing, planQueue, thingAt } from 'parametric-human/solvers';
import { append, createTrack, planOnward, trackAt, turnAt } from '../src/solvers/track.mjs';
import { swayAt } from '../src/solvers/waiting.mjs';
import { lowChair, syntheticHuman } from './support/synthetic.mjs';

const HZ = 30, human = assembleHuman(syntheticHuman());
after(() => human.dispose());
const stand = () => human.setPose({ surfaceY: 0, root: { x: 0, z: 0, yaw: 0 } });
const walker = person => (stand(), describeWalker(human, measureOutline(human), person));
// The middle finger's knuckle in the frame of a thing.
const knuckle = (side, { position, quaternion }) => human.bones[`middle_01_${side[0]}`].getWorldPosition(new Vector3()).sub(position).applyQuaternion(quaternion.clone().invert());
const sides = [['left', 1], ['right', -1]];

const plan = planPassing({ people: [walker({ pushes: 'pram', seed: 3 }), describeRider(human, lowChair, { from: 'end', enter: .3, seed: 4 }), walker({ pushes: 'wheelchair', rider: true, enter: 3, seed: 5 }), walker({ pulls: trolleyCase, from: 'end', enter: 4, seed: 6 })],
  path: [{ x: 0, z: 0 }, { x: 0, z: 6 }], width: 1.8, duration: 12 }), [pram, driver, pair, traveller] = plan.people;
const line = planQueue({ people: [walker({ seed: 1 }), walker({ uses: 'stick', hand: 'left', seed: 2 }), describeRider(human, lowChair, { seed: 3 })], path: [{ x: 0, z: 0 }, { x: 0, z: -4 }], exit: [{ x: -1.2, z: .2 }, { x: -4, z: -2 }], service: 3, duration: 14 });

test('what people ride and push rolls on its wheels, at any second in any order', () => {
  assert.ok(closestPair(plan).gap > .02);
  for (const track of [...plan.people, line.people[2]]) {
    const { wheels: { fixed } } = track.person.aid, from = Math.max(0, track.from), times = Array.from({ length: Math.floor((Math.min(track.until, 14) - from) * HZ) }, (_, i) => from + i / HZ);
    const kept = times.map(t => thingAt(track, t));
    for (const i of [90, 7, 41]) assert.deepEqual(thingAt(track, times[i]), kept[i]);
    const hub = ({ position, quaternion }, k) => new Vector3(k * fixed.x, fixed.r, fixed.z).applyQuaternion(quaternion).add(position);
    for (let i = 1; i < kept.length; i++) for (const [side, k] of sides) {
      const [a, b] = [kept[i - 1], kept[i]], way = hub(b, k).sub(hub(a, k)).dot(new Vector3(-Math.sin(b.yaw), 0, Math.cos(b.yaw))), name = 'fixed_' + side;
      assert.ok(Math.abs((b.wheels[name].spin - a.wheels[name].spin) * fixed.r - way) < 1e-3, `the ${side} wheel slips by ${way} m at ${times[i].toFixed(2)} s`);
      if (b.wheels['caster_' + side]) assert.ok(Math.abs(b.wheels['caster_' + side].steer) < .9, 'casters trail');
    }
  }
});

test('people with things can be drawn before they come and after they have gone', () => {
  const hiker = planQueue({ people: [walker({ carries: travelPack, hand: 'right', seed: 3 })], path: [{ x: 0, z: 0 }, { x: 0, z: -4 }], exit: [{ x: -1.2, z: .2 }, { x: -4, z: -2 }], service: 4, duration: 30 }).people[0];
  const { people: [mother] } = planPassing({ people: [walker({ pushes: 'pram', enter: 2, seed: 3 })], path: [{ x: 0, z: 0 }, { x: 0, z: 4 }], duration: 9 });
  for (const track of [pram, driver, pair, traveller, mother, hiker]) for (const act of [createMeetingActor(human, track, { people: plan.people }), ...track === pair ? [createRiderActor(human, track)] : []]) {
    const hips = t => (act(t), human.bones.pelvis.getWorldPosition(new Vector3()));
    if (track.from > -Infinity) assert.ok(hips(track.from - 3).distanceTo(hips(track.from)) < .01, 'they wait where they come in');
    assert.ok(hips(track.until + 3).distanceTo(hips(track.until)) < .01, 'they stay where they went');
  }
});

test('hands stay on the handles and turn with the rims', () => {
  for (const track of [pram, pair]) {
    const act = createMeetingActor(human, track, { people: plan.people }), held = {};
    for (let t = track.from; t < track.from + 5; t += 1 / HZ) {
      const { thing } = act(t);
      for (const [side] of sides) {
        // Along the handle, and away from its middle. The hand may turn round it.
        const { x, y, z } = knuckle(side, thing), { handles: h } = track.person.aid, now = h.type === 'bar' ? [x, Math.hypot(y - h.y, z - h.z)] : [z, Math.hypot(Math.abs(x) - h.x, y - h.y)];
        const slid = now.map((v, i) => Math.abs(v - (held[side] ??= now)[i]));
        assert.ok(Math.max(...slid) < .004, `the ${side} hand slides on the handle by ${slid.map(v => v.toFixed(3))} m at ${t.toFixed(2)} s`);
      }
    }
  }
  const pull = createMeetingActor(human, traveller), { pull: { length, z } } = trolleyCase;
  for (let t = traveller.from; t < traveller.from + 4; t += .1) {
    const apart = knuckle('right', pull(t).thing).distanceTo(new Vector3(0, length, z));
    assert.ok(apart < .05, `the hand is ${apart.toFixed(3)} m from the handle of the case at ${t.toFixed(1)} s`);
  }
  const act = createMeetingActor(human, driver), { fixed } = driver.person.aid.wheels, last = {};
  const strokes = [];
  for (let t = driver.from; t < driver.from + 5; t += 1 / HZ) {
    const { thing } = act(t);
    for (const [side] of sides) {
      const { x, y, z } = knuckle(side, thing).sub(new Vector3(0, fixed.r, fixed.z)), now = { angle: Math.atan2(z, y), spin: thing.wheels['fixed_' + side].spin };
      if (last[side]) {
        const [hand, wheel] = [now.angle - last[side].angle, now.spin - last[side].spin];
        assert.ok(Math.abs(hand) < .5, 'no hand jumps along the rim');
        strokes.push({ out: Math.abs(x), off: Math.abs(hand - wheel) > .35 * wheel });
      }
      last[side] = now;
    }
  }
  // A hand that lets go moves outwards, away from the wheel.
  const rim = Math.min(...strokes.map(({ out }) => out)), on = strokes.filter(({ out }) => out < rim + .0015), off = on.filter(moment => moment.off);
  assert.ok(on.length > 60 && off.length < .1 * on.length, `${off.length} of ${on.length} moments on the rim out of step with the wheel`);
});

test('someone who is pushed sits in the chair, and a stick stands still while they queue', () => {
  const act = createRiderActor(human, pair), at = [4, 6, 5].map(t => {
    const { thing } = act(t);
    return human.bones.pelvis.getWorldPosition(new Vector3()).sub(thing.position).applyQuaternion(thing.quaternion.clone().invert());
  });
  assert.ok(at.every(p => p.distanceTo(at[0]) < .05 && p.y > .4 && Math.abs(p.x) < .05), 'they stay on the seat');

  const draw = createMeetingActor(human, line.people[1]);
  let last, first;
  for (let t = 0; t < 12; t += 1 / HZ) {
    const { aids: { left } } = draw(t), hand = human.bones.hand_l.getWorldPosition(new Vector3());
    if (last?.planted && left.planted) assert.ok(left.position.distanceTo(last.position) < .004, `the stick slides at ${t.toFixed(2)} s`);
    if (last) assert.ok(hand.distanceTo(last.hand) < 3 / HZ, `the hand jumps at ${t.toFixed(2)} s`);
    first ??= left.position.clone();
    last = { planted: left.planted, position: left.position.clone(), hand };
  }
  assert.ok(last.position.distanceTo(first) > .3, 'it comes along to the counter');
});

test('a cane user turns a shoulder while keeping the same grip and tip through the pass', () => {
  const people = [walker({ uses: 'stick', hand: 'left', seed: 22 }), walker({ from: 'end', enter: 1, seed: 23 })];
  const scene = planPassing({ people, path: [{ x: 0, z: 0 }, { x: 0, z: 10 }], width: 1.85, duration: 16 });
  const [track] = scene.people;
  assert.ok(closestPair(scene).gap > 0);
  assert.ok(track.turns.length, 'the cane user makes room');
  const draw = createMeetingActor(human, track), plain = createMeetingActor(human, { ...track, turns: [] });
  const at = track.turns[0].at, spine = () => human.bones.spine_03.getWorldQuaternion(new Quaternion());
  const sample = (actor, t) => {
    const { aids: { left: cane } } = actor(t), hand = knuckle('left', cane);
    return { cane, hand, chest: spine() };
  };
  let turn = 0, planted = 0;
  for (let t = at - 1; t < at + .8; t += 1 / HZ) {
    const before = sample(plain, t), after = sample(draw, t);
    assert.ok(after.cane.position.distanceTo(before.cane.position) < .001, 'the stick follows the same tip path');
    assert.ok(after.hand.distanceTo(before.hand) < .003, 'the grip stays in place');
    const yaw = turnAt(track, t)?.angle ?? 0;
    const expected = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), -yaw).multiply(before.chest);
    assert.ok(after.chest.angleTo(expected) < .02, `the chest keeps the planned turn at ${t.toFixed(2)} s`);
    const angle = after.chest.angleTo(before.chest);
    turn = Math.max(turn, angle);
    if (after.cane.planted && angle > .06) planted++;
  }
  assert.ok(turn > .1 && planted > 3, `the cane user turns ${turn} rad, through ${planted} planted samples`);
});

test('the hips and shoulders settle over one foot while both shoes stay planted', () => {
  const { people: [track] } = planQueue({ people: [walker({ seed: 10, waits: [] })], path: [{ x: 0, z: 0 }, { x: 0, z: -4 }], duration: 16 });
  assert.ok(track.shifts.length, 'the queue has a weight transfer');
  const draw = createMeetingActor(human, track), plain = createMeetingActor(human, { ...track, shifts: [] });
  const { from, until, x } = track.shifts[0], t = (from + until) / 2;
  const at = name => human.bones[name].getWorldPosition(new Vector3()), feet = () => ['ball_l', 'ball_r'].map(at);
  plain(t);
  const shoes = feet(), hips = at('pelvis'), shoulder = at('upperarm_l');
  draw(t);
  const drift = feet().map((foot, i) => foot.distanceTo(shoes[i]));
  assert.ok(drift.every(by => by < .0015), `the shoes move ${drift.map(by => (1000 * by).toFixed(1)).join(' and ')} mm`);
  assert.ok(Math.sign(x) * (at('pelvis').x - hips.x) > .025, 'the pelvis moves over the load-bearing leg');
  assert.ok(Math.abs((at('upperarm_l').x - shoulder.x) - (at('pelvis').x - hips.x)) > .02, 'the shoulders counterbalance the hips');
});

test('the plan of a queue knows where the weight takes the hips of people who wait', () => {
  const { people } = planQueue({ people: [1, 2, 3].map(seed => walker({ seed, waits: [] })), path: [{ x: 0, z: 0 }, { x: 0, z: -4 }], exit: [{ x: -1.2, z: .2 }, { x: -4, z: -2 }], service: 14, duration: 40 });
  let most = 0;
  for (const track of people) {
    const act = createMeetingActor(human, track);
    for (let t = 0; t < 40; t += .8) {
      const state = trackAt(track, t), { x, z } = swayAt(track, t), c = Math.cos(state?.yaw), s = Math.sin(state?.yaw);
      if (!state || track.walks.some(({ start, plan }) => t > start - .7 && t < start + plan.duration + .5)) continue;
      act(t);
      const hips = human.bones.pelvis.getWorldPosition(new Vector3());
      most = Math.max(most, Math.hypot(x, z));
      const off = Math.hypot(hips.x - state.x - x * c + z * s, hips.z - state.z - x * s - z * c);
      assert.ok(off < .03, `the hips are ${(100 * off).toFixed(1)} cm from their place at ${t.toFixed(1)} s`);
    }
  }
  assert.ok(most > .05, 'and they do move');
});

test('hands meet while people wait, and part before they walk away', () => {
  const { people: [track] } = planQueue({ people: [walker({ seed: 1, waits: ['clasp', 'behind'] })], path: [{ x: 0, z: 0 }, { x: 0, z: -2 }], exit: [{ x: -1.2, z: .2 }, { x: -4, z: -2 }], service: 12, duration: 20 });
  const act = createMeetingActor(human, track), apart = t => {
    act(t);
    return human.bones.middle_01_l.getWorldPosition(new Vector3()).distanceTo(human.bones.middle_01_r.getWorldPosition(new Vector3()));
  };
  const [{ from, until }] = track.waits, near = apart(Math.min(until, 12) - 2);
  assert.ok(near < .1, `the hands are ${near.toFixed(2)} m apart`);
  assert.ok(apart(track.moves.at(-1).start + 1) > .3, 'arms swing on the way out');
  for (let t = Math.max(0, from) + .1, last = apart(t - .05); t < until; t += .05) {
    const now = apart(t);
    assert.ok(Math.abs(now - last) < .1, `the hands jump at ${t.toFixed(2)} s`);
    last = now;
  }
});

test('people who wait check the time and look past the line', () => {
  const { people } = planQueue({ people: [1, 2, 3, 4, 5].map(seed => walker({ seed, waits: ['clasp', 'watch'] })), path: [{ x: 0, z: 0 }, { x: 0, z: -4 }], service: 200, duration: 200 }), at = name => human.bones[name].getWorldPosition(new Vector3()), nod = () => human.bones.head.localToWorld(new Vector3(0, 0, 1)).y - at('head').y;
  assert.ok(!people[0].peeks.length, 'nobody is before the first one');
  let looked = 0;
  for (const track of people.slice(2)) {
    const act = createMeetingActor(human, track), hips = track.walks[0].plan.targetPos, checks = track.waits.filter(({ kind }) => kind === 'watch');
    assert.ok(track.peeks.length > 3, `${track.peeks.length} looks past the line`);
    for (const { side, from, until } of checks) {
      act(from);
      const level = nod();
      act((from + until) / 2);
      looked++;
      const hand = at('hand_' + side[0]), eyes = at('head').add(new Vector3(0, .08, .08));
      assert.ok(hand.y > at('lowerarm_' + side[0]).y - .05 && hand.distanceTo(eyes) < .55, 'the wrist comes up before the eyes');
      assert.ok(Math.abs(nod() - level) > .25, 'and the head goes down to it');
    }
    const [peek] = track.peeks, k = peek.side === 'left' ? 1 : -1;
    act(peek.from);
    const before = at('head');
    act((peek.from + peek.until) / 2);
    assert.ok(k * (at('head').x - before.x) > .04, 'the head comes out of the line');
    assert.ok(Math.abs(at('pelvis').x - hips.x) < .05, 'over hips that stay');
  }
  assert.ok(looked, 'nobody checks the time');
});

test('a bag stands before its owner, goes on with the foot, and leaves in the hand', () => {
  const { people: [, track] } = planQueue({ people: [walker({ seed: 1 }), walker({ seed: 2, carries: travelPack })], path: [{ x: 0, z: 0 }, { x: 0, z: -3 }], exit: [{ x: -1.2, z: .2 }, { x: -4, z: -2 }], service: 5, duration: 30 });
  const act = createMeetingActor(human, track), [, step, leave] = track.moves, { size: [, , deep], loop } = travelPack, at = name => human.bones[name].getWorldPosition(new Vector3());
  const back = ({ position: { z } }) => z - deep / 2, toes = () => Math.max(...['l', 'r'].map(s => at('ball_' + s).z));
  let last = act(step.start).thing, nearest = Infinity;
  const first = last.position.z;
  for (let t = step.start; t < step.end; t += 1 / HZ) {
    const { thing } = act(t), ahead = back(thing) - toes();
    assert.ok(thing.position.y === 0 && thing.position.z >= last.position.z, 'it stays on the floor and never comes back');
    assert.ok(ahead > .02, `a foot is ${ahead.toFixed(3)} m from the bag at ${t.toFixed(2)} s`);
    if (thing.position.z > last.position.z + 1e-4) nearest = Math.min(nearest, ahead);
    last = thing;
  }
  assert.ok(last.position.z > first + .5, 'it goes on with the line');
  assert.ok(nearest < .15, `it moves without a foot, ${nearest.toFixed(2)} m away`);
  for (let t = leave.start - 1; t < leave.start + 2; t += .1) {
    const { thing } = act(t), grip = thing.position.clone().add(new Vector3(0, loop.height, 0)), apart = at('middle_01_r').distanceTo(grip);
    assert.ok(apart < .05, `the hand is ${apart.toFixed(3)} m from the loop at ${t.toFixed(1)} s`);
  }
  assert.ok(act(leave.start + 1).thing.position.y > .1, 'it hangs clear of the floor');
});

// The legs of a walk, of standing and of the change between them have to put the feet in the same place, one behind the other.
for (const uses of [undefined, 'stick']) test('feet stay where they stopped, ' + (uses ? 'and turned out beside a stick' : 'one behind the other'), () => {
  const line = [1, 2, 6].map(seed => walker({ seed, uses: seed === 6 ? uses : undefined })), { people } = planQueue({ people: line, path: [{ x: 0, z: 0 }, { x: 0, z: -3 }], exit: [{ x: 4, z: 0 }], service: 3, duration: 20 }), track = people[2];
  const act = createMeetingActor(human, track), stands = track.walks.slice(1, 3).map(({ start, plan }, i) => [start + plan.duration, track.walks[i + 2].start]);
  assert.ok(uses || track.walks.some(({ plan }) => Math.abs(plan.apart) > .03), 'the feet are level at every stop');
  for (const [from, until] of stands) {
    const feet = t => (act(t), ['foot_l', 'foot_r', 'ball_l', 'ball_r'].map(name => human.bones[name].getWorldPosition(new Vector3()))), first = feet(from - 1e-6);
    for (const share of [1e-6, .02, .1, .3, .5, .7, .9, 1]) feet(from + share * (until - from)).forEach((p, i) => {
      const off = 1000 * p.distanceTo(first[i]);
      assert.ok(off < 1, `foot ${i} moved ${off.toFixed(1)} mm at ${share} of a stand`);
    });
  }
});

test('the clip of someone with a pram or in a chair closes, thing and all', () => {
  for (const person of [walker({ pushes: 'pram' }), describeRider(human, lowChair)]) {
    let thing;
    const clip = personClips(human, person, { move: state => { thing = state.thing; } }).walk, look = t => {
      clip.pose(human, t);
      const hips = human.bones.pelvis.getWorldPosition(new Vector3());
      return ['hand_l', 'hand_r', 'foot_l', 'foot_r', 'head'].map(name => human.bones[name].getWorldPosition(new Vector3()).sub(hips)).concat(thing.position.clone().sub(hips));
    };
    const first = look(0), last = look(clip.duration);
    first.forEach((p, i) => assert.ok(p.distanceTo(last[i]) < .03, `${i} is ${p.distanceTo(last[i]).toFixed(3)} m off after one round`));
  }
});

test('the hips stay level for somebody who steps into a turn', () => {
  const act = (turn, far) => {
    const track = createTrack(describeWalker(human, measureOutline(human), { seed: 3 }), { x: 0, z: 0 }), targetPos = { x: -far * Math.sin(turn), z: far * Math.cos(turn) };
    append(track, planOnward(track, 0, { targetPos, targetYaw: turn, speed: 1.1 }));
    return { draw: createMeetingActor(human, track), until: track.walks[1].plan.duration };
  };
  for (const [turn, far] of [[1.2, 1.6], [2.6, 3], [Math.PI, 3], [-Math.PI, 3]]) {
    human.setPose({});
    const { draw, until } = act(turn, far);
    let last, speed;
    for (let t = 0; t < until; t += .01) {
      draw(t);
      human.root.updateMatrixWorld(true);
      const { y } = human.bones.pelvis.getWorldPosition(new Vector3()), now = (y - (last ?? y)) / .01;
      // A leg that is too short for a foot far behind or far to the side pulls them down.
      assert.ok(Math.abs(now - (speed ?? now)) < .15, `the hips drop or rise by ${(now - speed).toFixed(2)} m/s at once, ${t.toFixed(2)} s into a turn by ${turn}`);
      [last, speed] = [y, now];
    }
  }
});
