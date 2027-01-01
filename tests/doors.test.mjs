import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { typicalPerson } from 'parametric-human/population/adults';
import { fitPerson } from 'parametric-human/population/bodies';
import { createDoor, doorAt, readDoor } from '../src/props/doors.mjs';
import { KNOB, LEVER, PULL_BAR } from '../src/shared/door-geometry.mjs';
import { drawnHandSkin, patch, patchPoint, poseSkin } from '../src/shared/hand-contact.mjs';
import { bodyCapsules } from '../src/solvers/body-capsules.mjs';
import { rod } from '../src/solvers/control-grip.mjs';
import { evaluateDoor, planDoor } from '../src/solvers/doors.mjs';
import { daily, posing, smooth } from './support/continuity.mjs';

const matrix = ({ position, quaternion }) => new Matrix4().compose(new Vector3(...position), new Quaternion(...quaternion), new Vector3(1, 1, 1));

test('a door description names what is wrong with it', () => {
  assert.throws(() => readDoor({ widht: 1 }), /Unknown door field widht/);
  assert.throws(() => readDoor({ width: 2 }), RangeError);
  assert.throws(() => readDoor({ opens: 'slide' }), /push/);
  assert.throws(() => readDoor({ hingeSide: 'top' }), /left/);
  assert.throws(() => readDoor({ handle: { type: 'latch' } }), /knob/);
  assert.throws(() => readDoor({ hinge: { x: 0, z: 0 }, yaw: 4 }), /either/);
  assert.throws(() => readDoor({ hinge: { x: 0 } }), TypeError);
});

test('the leaf turns about its hinges, away from the person or towards them', () => {
  for (const hingeSide of ['left', 'right']) for (const opens of ['push', 'pull']) for (const yaw of [0, 130]) {
    const door = readDoor({ hingeSide, opens, yaw, position: { x: 2, z: -1 } }), back = new Matrix4().makeRotationY(yaw * Math.PI / 180).setPosition(2, 0, -1).invert();
    const at = (angle, handle = 0) => new Vector3(...doorAt(door, { angle, handle }).handle.position).applyMatrix4(back), shut = at(0), open = at(90);
    assert.ok(Math.sign(shut.x) === (hingeSide === 'left' ? -1 : 1), 'the handle is not on the latch side');
    assert.ok(Math.sign(open.z) === (opens === 'push' ? 1 : -1) && Math.abs(open.z) > .7, 'the leaf turns the wrong way');
    // The free end of a lever goes down, towards the hinges.
    const { handle } = doorAt(door, { handle: 40 }), tip = new Vector3(hingeSide === 'left' ? .12 : -.12, 0, 0).applyMatrix4(matrix(handle));
    assert.ok(tip.y < shut.y - .07, 'the lever turns up');
    // The same opening told by its hinge.
    const hinge = new Vector3((hingeSide === 'left' ? 1 : -1) * door.width / 2, 0, 0).applyMatrix4(back.clone().invert()), same = readDoor({ hingeSide, opens, hinge: { x: hinge.x, z: hinge.z, yaw } });
    assert.ok(Math.hypot(same.position.x - 2, same.position.z + 1) < 1e-9);
  }
});

test('the drawn door stands where doorAt says', () => {
  for (const type of ['lever', 'knob', 'pull_bar']) {
    const spec = { hingeSide: 'right', opens: 'pull', yaw: 30, position: { x: 1, z: 2 }, handle: { type } }, prop = createDoor(spec), state = { angle: 50, handle: 20 };
    prop.set(state);
    const drawn = prop.handle.matrixWorld.elements, told = matrix(doorAt(spec, state).handle).elements;
    assert.ok(drawn.every((x, i) => Math.abs(x - told[i]) < 1e-6), type);
    prop.dispose();
  }
});

// The leaf and the frame as boxes, and the gap from a round limb to them. The
// leaf's box is worked out from doorAt, not from what the solver uses inside.
function gaps(door, state, capsules) {
  const left = door.hingeSide === 'left' ? 1 : -1, push = door.opens === 'push' ? 1 : -1, leaf = matrix(doorAt(door, state).leaf).invert();
  const wall = new Matrix4().makeRotationY(door.yaw * Math.PI / 180).setPosition(door.position.x, 0, door.position.z).invert(), p = new Vector3(), result = { leaf: [Infinity], frame: [Infinity] };
  const box = (x0, x1, z0, z1) => { const dx = Math.max(x0 - p.x, p.x - x1), dz = Math.max(z0 - p.z, p.z - z1); return dx > 0 && dz > 0 ? Math.hypot(dx, dz) : Math.max(dx, dz); };
  for (const c of capsules) for (let i = 0; i <= 8; i++) {
    const world = new Vector3(...c.a).lerp(new Vector3(...c.b), i / 8), W = door.width, T = door.thickness, name = c.part + ' ' + c.side;
    p.copy(world).applyMatrix4(leaf);
    const one = box(Math.min(0, -left * W), Math.max(0, -left * W), Math.min(0, -push * T), Math.max(0, -push * T)) - c.radius;
    if (one < result.leaf[0]) result.leaf = [one, name];
    p.copy(world).applyMatrix4(wall);
    const two = Math.min(box(W / 2, 9, -door.wall / 2, door.wall / 2), box(-9, -W / 2, -door.wall / 2, door.wall / 2)) - c.radius;
    if (two < result.frame[0]) result.frame = [two, name];
  }
  return result;
}

function skinGaps(human, hand, frame, distance) {
  const skin = drawnHandSkin(human.skeleton, hand), p = new Vector3(), n = new Vector3();
  const into = matrix(frame).invert().multiply(skin.model.hand.matrixWorld), points = poseSkin(skin, skin.model.measure());
  return skin.members.map(ids => Math.min(...ids.map(i => distance(p.fromArray(points, 3 * i).applyMatrix4(into), n))));
}

function palmPressure(human, plan, door) {
  const { onLeaf, release } = plan.events, skin = drawnHandSkin(human.skeleton, plan.leafHand);
  const pads = ['palm@.32,-.45', 'palm@.32,.45'].map(name => patch(skin, name));
  const count = Math.max(2, Math.ceil((release - onLeaf) * 30));
  let low = Infinity, high = -Infinity;
  for (let i = 0; i <= count; i++) {
    const state = evaluateDoor(human, plan, onLeaf + (release - onLeaf) * i / count);
    const frame = matrix(doorAt(door, state).leaf).invert().multiply(skin.model.hand.matrixWorld);
    poseSkin(skin, skin.model.measure());
    const gap = Math.min(...pads.map(pad => -door.thickness - patchPoint(skin, pad).applyMatrix4(frame).z));
    low = Math.min(low, gap);
    high = Math.max(high, gap);
  }
  return { low, high };
}

function halfOpen(plan) {
  let low = plan.events.open, high = plan.events.release;
  const angle = Math.min(47, plan.door(high).angle - 2);
  for (let i = 0; i < 16; i++) {
    const time = (low + high) / 2;
    if (plan.door(time).angle < angle) low = time;
    else high = time;
  }
  return high;
}

function metal(door) {
  const h = door.hingeSide === 'left' ? 1 : -1, face = -door.thickness / 2;
  switch (door.handle.type) {
    case 'knob': {
      const centre = [0, 0, face - KNOB.out];
      return rod(centre, centre, KNOB.radius);
    }
    case 'lever': return rod([h * LEVER.bend, 0, face - LEVER.out], [h * (LEVER.length - LEVER.radius), 0, face - LEVER.out], LEVER.radius);
    default: return rod([0, -PULL_BAR.length / 2, face - PULL_BAR.out], [0, PULL_BAR.length / 2, face - PULL_BAR.out], PULL_BAR.radius);
  }
}

const folder = process.env.HUMAN_BASES, figures = {
  male: { heightScale: 1.07, wardrobe: ['oxford_shirt', 'chinos', 'court_sneaker'] },
  // The tall one above and this small one are the ends of the range.
  female: { heightScale: .93, wardrobe: ['breton', 'chinos', 'court_sneaker'] },
};
for (const [base, recipe] of Object.entries(figures)) {
  const file = folder && join(folder, base + '_base.glb');
  if (!file || !existsSync(file)) continue;
  test(base + ': opens every kind of door, holds the handle still and touches neither leaf nor frame', async t => {
    const human = assembleHuman(await loadHuman(file), recipe);
    t.after(() => human.dispose());
    const cases = ['push', 'pull'].flatMap(opens => ['left', 'right'].map(hingeSide => ({ opens, hingeSide })));
    const types = base === 'male' ? ['lever', 'knob', 'lever', 'pull_bar'] : ['pull_bar', 'lever', 'knob', 'lever'];
    for (const [i, one] of cases.entries()) await t.test([one.opens, one.hingeSide, types[i]].join(' '), sub => {
      const door = readDoor({ ...one, yaw: 40 * i, position: { x: i, z: -i }, handle: { type: types[i] } }), label = [one.opens, one.hingeSide, types[i]].join(' ');
      const plan = planDoor(human, { door, seed: i }), { events: e } = plan;
      const bone = (name, side) => human.skeleton.getBoneByName(name + '_' + side[0]);
      const at = (name, side = plan.hand) => bone(name, side).getWorldPosition(new Vector3());
      if (one.opens === 'pull' || types[i] === 'knob') {
        const s = e.release - .002, state = evaluateDoor(human, plan, s);
        const working = plan.leafHand, shoulder = at('upperarm', working), elbow = at('lowerarm', working), hand = at('hand', working);
        const hold = plan.own.targets(s)[working].position, reach = hold.distanceTo(shoulder);
        const trunk = gaps(door, state, bodyCapsules(human).filter(c => c.side === null));
        sub.diagnostic(`${label} releases at ${state.angle.toFixed(1)}° with shoulder-to-hold distance ${Math.round(reach * 1000)} mm, ${Math.round((shoulder.distanceTo(elbow) + elbow.distanceTo(hand) - reach) * 1000)} mm of reach left and ${Math.round(trunk.leaf[0] * 1000)} mm of trunk clearance`);
      }
      assert.ok(e.reach < e.arrive && e.grasp < e.open && e.open < e.release && e.release < e.pass, label + ': out of order');
      if (one.opens === 'push') assert.equal(plan.leafHand, one.hingeSide, 'the hinge-side hand takes the leaf');
      assert.ok(plan.door(e.pass).angle > 45 && plan.door(0).angle === 0, label + ': walks through a closed door');
      assert.ok(plan.door(e.release).angle > (one.opens === 'push' ? 55 : 45), `${label}: the hand lets go at ${plan.door(e.release).angle.toFixed(0)} degrees`);
      assert.equal(plan.door(e.swap).angle, plan.door(e.onLeaf).angle, label + ': the leaf moves during the change of grip');
      // A pulled leaf really does swing on. Whoever lets go where the wrist gives
      // out, before 60 degrees, still gets a door that is open wide enough.
      assert.ok(plan.door(plan.duration).angle - plan.door(e.release).angle <= (one.opens === 'pull' ? 35.001 : 20.001), label + ': the leaf coasts too far');
      const middle = halfOpen(plan), middleState = evaluateDoor(human, plan, middle), working = middle < e.onLeaf ? plan.hand : plan.leafHand;
      const centre = name => human.skeleton.getBoneByName(name).getWorldPosition(new Vector3());
      const torso = centre('spine_03').sub(centre('pelvis')), tilt = torso.angleTo(new Vector3(0, 1, 0)) * 180 / Math.PI;
      const elbowBelow = at('upperarm', working).y - at('lowerarm', working).y;
      const handHeight = Math.abs(at('hand', working).y - doorAt(door, middleState).handle.position[1]);
      const closed = matrix(doorAt(door, { angle: 0 }).leaf).invert(), sides = ['left', 'right'];
      const feet = () => sides.map(side => at('foot', side).applyMatrix4(closed));
      const stood = feet(), lead = Math.abs(stood[0].z - stood[1].z);
      evaluateDoor(human, plan, e.open - .22);
      const before = feet();
      let stepBack = 0;
      for (let time = e.open; time <= middle; time += 1 / 20) {
        evaluateDoor(human, plan, time);
        for (const [i, foot] of feet().entries()) stepBack = Math.max(stepBack, before[i].z - foot.z);
      }
      let jamb = Infinity;
      for (let time = e.open; time <= e.pass; time += 1 / 20) {
        const state = evaluateDoor(human, plan, time), shoulders = bodyCapsules(human).filter(c => c.part === 'shoulder');
        jamb = Math.min(jamb, gaps(door, state, shoulders).frame[0]);
      }
      const mm = n => `${Math.round(1000 * n)} mm`;
      sub.diagnostic(`half open: torso ${tilt.toFixed(1)}°, elbow ${mm(elbowBelow)} below shoulder, hand ${mm(handHeight)} from handle height, shoulder-to-jamb ${mm(jamb)}, foot lead ${mm(lead)}, back step ${mm(stepBack)}`);
      let first, slid = 0;
      for (let s = e.grasp + .02; s < e.release - .01; s += 1 / 30) {
        if (s > e.swap - .01 && s < e.onLeaf + .01) { first = null; continue; }
        const state = evaluateDoor(human, plan, s), onLeaf = s >= e.onLeaf, local = doorAt(door, state);
        const wrist = bone('hand', onLeaf ? plan.leafHand : plan.hand);
        const now = matrix(onLeaf ? local.leaf : local.handle).invert().multiply(wrist.matrixWorld), point = new Vector3().setFromMatrixPosition(now);
        first ??= point;
        slid = Math.max(slid, point.distanceTo(first));
      }
      for (let s = 0; s <= plan.duration; s += 1 / 15) {
        const state = evaluateDoor(human, plan, s);
        const free = bodyCapsules(human).filter(c => !((c.side === plan.hand || c.side === plan.leafHand) && /^(hand|thumb|index|middle|ring|pinky)/.test(c.part)));
        // A forearm ends in a round cap about the wrist. Beside a palm that
        // lies flat, its soft sleeve gives a little against the hard leaf.
        const pressing = one.opens === 'push' && s > e.swap && s < e.release + .4;
        const soft = c => pressing && c.side === plan.leafHand && c.part === 'forearm';
        const gap = gaps(door, state, free.filter(c => !soft(c))), sleeve = gaps(door, state, free.filter(soft));
        assert.ok(gap.leaf[0] > -.002, `${label}: ${gap.leaf[1]} is ${(-1000 * gap.leaf[0]).toFixed(0)} mm in the leaf at ${s.toFixed(2)} s, ${state.angle.toFixed(0)} degrees`);
        assert.ok(sleeve.leaf[0] > -.008, `${label}: the sleeve is ${(-1000 * sleeve.leaf[0]).toFixed(0)} mm in the leaf at ${s.toFixed(2)} s`);
        assert.ok(sleeve.frame[0] > -.002, `${label}: the pressing forearm is ${(-1000 * sleeve.frame[0]).toFixed(0)} mm in the frame at ${s.toFixed(2)} s`);
        assert.ok(gap.frame[0] > -.002, `${label}: ${gap.frame[1]} is ${(-1000 * gap.frame[0]).toFixed(0)} mm in the frame at ${s.toFixed(2)} s`);
      }
      if (i % 3 === 0) smooth(label, s => {
        const state = evaluateDoor(human, plan, s);
        try { return { ...posing(human)(() => {})(s), angle: state.angle / 60 }; }
        catch (error) { throw new Error(`${label}: ${error.message} at ${s.toFixed(2)} s, with swap at ${e.swap.toFixed(2)} s and release at ${e.release.toFixed(2)} s`, { cause: error }); }
      }, { to: plan.duration, step: 1 / 30, ...daily, fastest: 6, memory: 1e-5 });
      // Fingers that go through the leaf as the hand comes to the door, changes over or drops away.
      const push = one.opens === 'push', slab = p => Math.max((door.hingeSide === 'left' ? 1 : -1) * p.x, (door.hingeSide === 'left' ? -1 : 1) * p.x - door.width, push ? p.z : p.z - door.thickness, push ? -door.thickness - p.z : -p.z);
      for (const [side, from, to] of [[plan.hand, e.grasp - .4, e.grasp + .1], [plan.leafHand, e.onLeaf - .3, e.onLeaf], [push ? plan.leafHand : plan.hand, e.release, e.release + .5]]) for (let s = from; s <= to; s += 1 / 30) {
        const { leaf } = doorAt(door, evaluateDoor(human, plan, s)), deep = -Math.min(...skinGaps(human, side, leaf, slab));
        assert.ok(deep < .006, `${label}: the fingers of the ${side} hand are ${mm(deep)} inside the leaf at ${s.toFixed(2)} s`);
      }
      if (types[i] !== 'pull_bar' || one.opens === 'pull') {
        const state = evaluateDoor(human, plan, e.open - .01), { handle } = doorAt(door, state);
        const gaps = skinGaps(human, plan.hand, handle, metal(door)), mm = gaps.map(x => (1000 * x).toFixed(1));
        const { positionError, orientationError } = state.hand[plan.hand];
        const alignment = `wrist error ${(1000 * positionError).toFixed(1)} mm and ${(orientationError * 180 / Math.PI).toFixed(1)}°, fitted depth ${(1000 * plan.own.gripDepth).toFixed(1)} mm`;
        assert.ok(Math.min(...gaps) > -.003, `${label}: skin is inside the metal (${mm} mm), ${alignment}`);
        assert.ok(gaps[0] <= .003 && gaps.slice(1, 5).filter(gap => gap <= .003).length >= 3, `${label}: the thumb and fingers do not close on the metal (${mm} mm)`);
      }
      if (one.opens === 'push') {
        const state = evaluateDoor(human, plan, (e.onLeaf + e.release) / 2), { leaf } = doorAt(door, state);
        const skin = skinGaps(human, plan.leafHand, leaf, point => -door.thickness - point.z);
        const { low, high } = palmPressure(human, plan, door);
        assert.ok(Math.min(...skin) > -.003, `${label}: hand penetrates the panel by ${mm(-Math.min(...skin))}`);
        // The skin of a palm gives by about this much.
        assert.ok(low > -.003 && high <= .005, `${label}: the heel of the palm ranges from ${mm(low)} to ${mm(high)} from the panel`);
      }
      assert.ok(tilt < 12 && elbowBelow > (one.opens === 'push' ? .025 : .020), `${label}: torso leans ${tilt.toFixed(1)}° with the elbow ${mm(elbowBelow)} below the shoulder`);
      assert.ok(jamb >= .08, `${label}: the shoulder comes within ${mm(jamb)} of the jamb`);
      if (one.opens === 'push') {
        // The handle leaves the reach of a tall person before that of a small one.
        assert.ok(plan.door(e.swap).angle >= 10 && plan.door(e.swap).angle <= 40, `${label}: hands change at ${plan.door(e.swap).angle.toFixed(0)}°`);
        assert.ok(lead >= .075, `${label}: the front foot leads by ${mm(lead)} at half open`);
      } else {
        assert.ok(handHeight < .14, `${label}: the hand strays ${mm(handHeight)} from the hardware height`);
        assert.ok(stepBack >= .09, `${label}: the feet only step back ${mm(stepBack)} as the leaf opens`);
      }
      assert.ok(slid < .004, `${label}: the hand slides ${mm(slid)} on the handle`);
    });
    if (base === 'female') for (const wish of ['left', 'right']) await t.test(`honours the ${wish} hand on a narrow pull door or explains the limit`, sub => {
      const door = readDoor({ opens: 'pull', width: .86 });
      let plan;
      try { plan = planDoor(human, { door, hand: wish }); }
      catch (error) {
        if (wish !== 'right' || !(error instanceof RangeError)) throw error;
        assert.match(error.message, /right hand.*left hinge-side hand/);
        sub.diagnostic(error.message);
        return;
      }
      const { hand, events, duration, door: at } = plan;
      assert.equal(hand, wish);
      assert.ok(events.open < events.release && events.release < events.pass && events.pass < duration);
      assert.ok(at(events.pass).angle > 45);
    });
  });
}

const female = folder && join(folder, 'female_base.glb');
test('the arm that lets go of a pushed lever comes down without a jerk', { skip: !female || !existsSync(female) }, async t => {
  const human = assembleHuman(await loadHuman(female));
  t.after(() => human.dispose());
  const plan = planDoor(human, { door: { width: .95, opens: 'push', hingeSide: 'right', handle: { type: 'lever' } } }), { swap, release } = plan.events;
  const elbow = human.skeleton.getBoneByName('lowerarm_' + plan.hand[0]), rate = 240;
  let last, fastest = 0;
  for (let s = swap; s < release; s += 1 / rate) {
    evaluateDoor(human, plan, s);
    const now = elbow.getWorldPosition(new Vector3());
    if (last) fastest = Math.max(fastest, now.distanceTo(last) * rate);
    last = now;
  }
  assert.ok(fastest < 4, `the elbow moves at ${fastest.toFixed(1)} m/s`);
});

// With the forearm square to the leaf the hand once spun on its heel and back within a few frames.
test('the second palm lands on a pushed leaf without a spin', { skip: !female || !existsSync(female) }, async t => {
  const human = assembleHuman(await loadHuman(female), figures.female);
  t.after(() => human.dispose());
  const plan = planDoor(human, { door: { width: .95, opens: 'push', hingeSide: 'left', handle: { type: 'lever' } } }), { swap } = plan.events;
  const palm = human.skeleton.getBoneByName('hand_' + plan.leafHand[0]), rate = 240;
  let last, fastest = 0;
  for (let s = swap; s < swap + .8; s += 1 / rate) {
    evaluateDoor(human, plan, s);
    const now = palm.getWorldQuaternion(new Quaternion());
    if (last) fastest = Math.max(fastest, now.angleTo(last) * 180 / Math.PI);
    last = now;
  }
  assert.ok(fastest < 8, `the hand turns ${fastest.toFixed(1)} degrees in 1/${rate} s`);
});

const male = folder && join(folder, 'male_base.glb');
test('an older figure pulls a bar on a standard door', { skip: !male || !existsSync(male) }, async t => {
  const human = assembleHuman(await loadHuman(male), { age: 71, wardrobe: ['oxford_shirt', 'chinos', 'penny_loafer'] });
  t.after(() => human.dispose());
  const door = readDoor({ opens: 'pull', hingeSide: 'right', handle: { type: 'pull_bar' } });
  const plan = planDoor(human, { door }), { events: e } = plan;
  assert.ok(e.open < e.release && e.release < e.pass && plan.door(e.release).angle > 45);
  for (let s = 0; s <= plan.duration; s += 1 / 15) {
    const state = evaluateDoor(human, plan, s), outside = bodyCapsules(human).filter(c => !(s < e.release + .4 && c.side === plan.hand && /^(hand|thumb|index|middle|ring|pinky)/.test(c.part)));
    const { leaf, frame } = gaps(door, state, outside);
    assert.ok(leaf[0] > -.002 && frame[0] > -.002, `the ${leaf[0] < frame[0] ? leaf[1] : frame[1]} hits the door at ${s.toFixed(2)} s`);
  }
  const state = evaluateDoor(human, plan, e.open - .01), skin = skinGaps(human, plan.hand, doorAt(door, state).handle, metal(door));
  assert.ok(Math.min(...skin) > -.003 && skin[0] <= .003 && skin.slice(1, 5).filter(gap => gap <= .003).length >= 3, `the bar grip has gaps of ${skin.map(n => (1000 * n).toFixed(1)).join(', ')} mm`);
  t.diagnostic(`releases at ${plan.door(e.release).angle.toFixed(1)}° with skin gaps ${skin.map(n => (1000 * n).toFixed(1)).join(', ')} mm`);
  const pose = posing(human)(s => evaluateDoor(human, plan, s));
  smooth('older bar pull', s => {
    try { return pose(s); }
    catch (error) { throw new Error(`${error.message} at ${s.toFixed(2)} s, with swap at ${e.swap.toFixed(2)} s and release at ${e.release.toFixed(2)} s`, { cause: error }); }
  }, { to: plan.duration, step: 1 / 30, ...daily, fastest: 6, memory: 1e-5 });
});

// The plate is low for him, and his wrist had to bend back too far to push it.
test('a man of 1.98 m pushes a door by its plate', { skip: !male || !existsSync(male) }, async t => {
  const base = await loadHuman(male), person = typicalPerson({ sex: 'male', age: 40, given: { stature: 1.98, bmi: 24 } });
  const human = assembleHuman(base, { ...fitPerson(base, person).recipe, wardrobe: ['oxford_shirt', 'chinos', 'court_sneaker'] });
  t.after(() => human.dispose());
  for (const hingeSide of ['left', 'right']) {
    const door = readDoor({ opens: 'push', hingeSide, width: .95, handle: { type: 'pull_bar' } }), plan = planDoor(human, { door }), { events: e } = plan;
    assert.ok(plan.door(e.release).angle > 55, `hinges ${hingeSide}: the hand lets go at ${plan.door(e.release).angle.toFixed(0)} degrees`);
    for (let s = e.reach; s <= plan.duration; s += 1 / 15) {
      const state = evaluateDoor(human, plan, s), { leaf, frame } = gaps(door, state, bodyCapsules(human).filter(c => !((c.side === plan.hand || c.side === plan.leafHand) && /^(forearm|hand|thumb|index|middle|ring|pinky)/.test(c.part))));
      assert.ok(leaf[0] > -.002 && frame[0] > -.002, `hinges ${hingeSide}: the ${leaf[0] < frame[0] ? leaf[1] : frame[1]} hits the door at ${s.toFixed(2)} s`);
    }
    const { positionError, orientationError } = evaluateDoor(human, plan, (e.grasp + e.open) / 2).hand[plan.hand];
    assert.ok(positionError < .003 && orientationError < .16, `hinges ${hingeSide}: the wrist is ${(1000 * positionError).toFixed(1)} mm and ${(orientationError * 180 / Math.PI).toFixed(0)}° off`);
  }
});

test('a plan says what it cannot do', { skip: !male || !existsSync(male) }, async t => {
  const human = assembleHuman(await loadHuman(male), { wardrobe: ['oxford_shirt', 'chinos'] });
  t.after(() => human.dispose());
  assert.throws(() => planDoor(human, { door: {}, hands: 'left' }), /Unknown option hands/);
  assert.throws(() => planDoor(human, { door: {}, hand: 'both' }), /auto/);
  assert.throws(() => planDoor(human, { door: {}, through: -1 }), RangeError);
  assert.throws(() => planDoor(human, { door: {}, start: { distance: 2, x: 1 } }), /either/);
  const entry = { root: { x: .6, z: -1.3, yaw: .45 }, joints: { elbow_l: { flex: 48 } }, morphs: { smile: .3 } };
  human.setPose(entry);
  const positions = () => [human.root, ...human.skeleton.bones].map(bone => bone.matrixWorld.toArray());
  const before = positions();
  assert.throws(() => planDoor(human, { door: { width: .6 } }), /wider/);
  assert.deepEqual(human.entry, entry);
  assert.deepEqual(positions(), before);
  const plan = planDoor(human, { door: {}, close: 'behind' });
  assert.ok(plan.door(plan.duration).angle < 1e-6, 'the door stays open');
  assert.ok(plan.events.close > plan.events.pass - .5);
  assert.throws(() => evaluateDoor(human, plan, NaN), TypeError);
});
