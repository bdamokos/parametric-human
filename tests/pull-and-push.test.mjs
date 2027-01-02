import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Box3, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createShoppingTrolley, moveAid, shoppingTrolley } from 'parametric-human/props/shopping-trolley';
import { bodyCapsules, evaluatePush, groundCobbles, planPush } from 'parametric-human/solvers';
import { evaluateBoxLift, planBoxLift } from 'parametric-human/solvers/box-lift';
import { createCasePull } from 'parametric-human/solvers/case-pull';
import { evaluateDoorForce, planDoorForce, sampleDoorForce } from 'parametric-human/solvers/door-force';
import { evaluateDoor, planDoor } from 'parametric-human/solvers/doors';
import { frameOf, leafIn } from '../src/shared/door-geometry.mjs';
import { createLeashWalk } from 'parametric-human/solvers/leash-walk';
import { places, posing, smooth, walking } from './support/continuity.mjs';

const folder = process.env.HUMAN_BASES, at = bone => bone.getWorldPosition(new Vector3()), times = (from, to, n) => Array.from({ length: n }, (_, i) => from + (to - from) * i / (n - 1));

test('a shopping trolley stands on its wheels and its bar is where the record has it', () => {
  for (const level of ['crowd', 'live']) {
    const trolley = createShoppingTrolley(shoppingTrolley, { level }), low = new Vector3(), v = new Vector3(), { handles, wheels } = shoppingTrolley;
    trolley.updateMatrixWorld(true);
    let lowest = Infinity, bar = 0;
    trolley.traverse(o => {
      const p = o.geometry?.attributes.position;
      for (let i = 0; p && i < p.count; i++) {
        v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld);
        if (v.y < lowest) { lowest = v.y; low.copy(v); }
        if (o.name.endsWith('_grip')) bar = Math.max(bar, Math.hypot(v.y - handles.y, v.z - handles.z));
      }
    });
    assert.ok(Math.abs(lowest) < .002, `${level}: the lowest point is at ${lowest}`);
    assert.ok(Math.abs(bar - handles.radius) < .001, `${level}: the hands close round a bar that is ${bar} m elsewhere`);
    for (const name of ['fixed_left', 'fixed_right', 'caster_left', 'caster_right_fork']) assert.ok(trolley.getObjectByName(name), `${level}: moveAid cannot turn ${name}`);
    assert.ok(wheels.fixed.z < wheels.casters.z);
    trolley.userData.dispose();
  }
  const count = load => { let n = 0; createShoppingTrolley(shoppingTrolley, { load }).traverse(o => { n += o.name.startsWith('goods_'); }); return n; };
  // A packet once stuck out through the back of the basket.
  const full = createShoppingTrolley(shoppingTrolley, { load: 12 }), box = new Box3();
  full.updateMatrixWorld(true);
  full.traverse(o => { if (o.name.startsWith('goods_')) box.union(new Box3().setFromObject(o, true)); });
  assert.ok(box.min.z > -.34 && box.max.z < .47 && box.min.x > -.25 && box.max.x < .25, `the groceries reach from ${box.min.toArray()} to ${box.max.toArray()}`);
  assert.ok(count(0) === 0 && count(12) > count(4), 'the basket does not fill with the load');
});

for (const family of ['female', 'male']) test(family + ' holds against a dog, a case, a heavy door, a box and a trolley', { skip: !folder && 'set HUMAN_BASES' }, async t => {
  const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), {}), { skeleton, bones } = human;
  t.after(() => human.dispose());
  const show = sample => time => { const frame = sample(time); human.root.updateMatrixWorld(true); return frame; };
  const elbow = side => { const [a, b, c] = ['upperarm_', 'lowerarm_', 'hand_'].map(name => at(bones[name + side[0]])); return b.clone().sub(a).angleTo(c.sub(b)) * 180 / Math.PI; };
  const chest = () => { const a = at(bones.spine_01), b = at(bones.neck_01); return Math.atan2(b.z - a.z, b.y - a.y) * 180 / Math.PI; };

  await t.test('a lunging dog', () => {
    const newtons = family === 'female' ? 200 : 250, side = family === 'female' ? 'left' : 'right';
    const outing = createLeashWalk(human, { side, seed: 3, targetPos: { x: 0, z: 6 }, pulls: [{ at: 2.4, force: { x: 0, z: newtons } }] }), [pull] = outing.pulls, pose = show(outing.sample);
    let most = 0;
    for (const time of times(0, outing.duration, 90)) {
      const { handle, anchor, line, tension, extension, reached, error } = pose(time);
      most = Math.max(most, tension);
      // A lead longer than itself, or a hand that has let go of it.
      assert.ok(extension < 1e-6 && line.at(-1).distanceTo(anchor) < 1e-6 && handle.distanceTo(anchor) < outing.leashLength + .12, 'the lead stretches at ' + time.toFixed(2));
      assert.ok((error ?? 0) < .002 && reached !== false, 'the hand leaves the lead at ' + time.toFixed(2));
    }
    assert.ok(most > .9 * newtons && most < 1.05 * newtons, `the lead pulls with ${most.toFixed(0)} N, not ${newtons}`);
    // The arm that never gives, and the trunk that stays with the pull.
    pose(pull.at - .05);
    const bent = elbow(side);
    const yanked = Math.min(...times(pull.at + .1, pull.end, 8).map(time => { pose(time); return elbow(side); }));
    assert.ok(yanked < bent - 8 || yanked < 25, `the elbow stays at ${yanked.toFixed(0)} degrees in the pull, ${bent.toFixed(0)} before`);
    const ahead = Math.max(...times(pull.at + .05, pull.end, 8).map(time => { pose(time); return chest(); }));
    const back = Math.min(...times(pull.end - .1, pull.end + .5, 8).map(time => { pose(time); return chest(); }));
    assert.ok(back < ahead - 5, `the trunk goes from ${ahead.toFixed(0)} to ${back.toFixed(0)} degrees and does not brace`);
    // The step that catches the body moves its foot at up to 5.2 m/s on average and 1.6 times that at the peak.
    smooth('lunge', posing(human)(outing.sample), { from: pull.at - .2, to: pull.end + 1, step: 1 / 20, fastest: 9 });
    // Pulled behind the back, the elbow has to go round and may not flip over.
    const behind = createLeashWalk(human, { side: 'left', seed: 1, targetPos: { x: 0, z: 6 }, pulls: [{ at: 2, force: { x: 0, z: -120 }, seconds: .3 }] });
    smooth('lunge backwards', posing(human)(behind.sample), { from: 1.8, to: 2.8, step: 1 / 20, fastest: 9 });
    // A fist that points down the lead while the forearm goes elsewhere bends the wrist by up to 58 degrees.
    for (const force of [{ x: 150, z: 80 }, { x: 0, z: -125 }]) {
      const tug = createLeashWalk(human, { side: 'left', targetPos: { x: 0, z: 6 }, pulls: [{ at: 2, force }] }), look = show(tug.sample);
      const bends = times(1.4, 3.6, 44).map(time => { look(time); const [a, b, c] = ['lowerarm_l', 'hand_l', 'middle_01_l'].map(name => at(bones[name])); return b.clone().sub(a).angleTo(c.sub(b)) * 180 / Math.PI; });
      assert.ok(Math.max(...bends) < 30, `the wrist bends by ${Math.max(...bends).toFixed(0)} degrees on a lead pulled to ${Object.values(force)}`);
      // The loop of the lead that flips over the fist from one frame to the next.
      const loops = times(1.95, 2.35, 97).map(time => tug.sample(time).gripTurn), flips = Math.max(...loops.slice(1).map((q, i) => q.angleTo(loops[i]) * 180 / Math.PI));
      assert.ok(flips < 20, `the loop of the lead turns by ${flips.toFixed(0)} degrees in a frame, pulled to ${Object.values(force)}`);
    }
    assert.throws(() => createLeashWalk(human, { pulls: [{ at: 1, force: { x: 0, z: 900 } }] }), RangeError);
  });

  await t.test('a case on cobbles', () => {
    const ground = groundCobbles({ height: .012 }), hand = family === 'female' ? 'right' : 'left';
    const roll = {};
    for (const [name, under] of [['smooth', undefined], ['rough', ground]]) {
      const pull = createCasePull(human, { hand, mass: 12, targetPos: { x: 0, z: 4.5 }, ground: under, seed: 2 }), pose = show(pull.sample), { wheels: { fixed } } = pull.record;
      roll[name] = 0;
      for (const time of times(0, pull.duration, 80)) {
        const { thing, arm } = pose(time);
        roll[name] = Math.max(roll[name], Math.abs(thing.roll));
        assert.ok((arm.error ?? 0) < .002, `the hand leaves the grip of the case at ${time.toFixed(2)}`);
        for (const k of [1, -1]) {
          const hub = new Vector3(k * fixed.x, fixed.r, fixed.z ?? 0).applyQuaternion(thing.quaternion).add(thing.position), height = under?.(hub.x, hub.z) ?? 0;
          assert.ok(hub.y - fixed.r - height > -.004, `a wheel is ${((fixed.r + height - hub.y) * 1e3).toFixed(0)} mm in the ground at ${time.toFixed(2)}`);
        }
      }
      // The heel that comes up behind went 5 cm into the case at every step.
      const [wide, high, deep] = pull.record.size, over = (x, half) => Math.max(0, Math.abs(x) - half), side = hand[0];
      if (!under) for (const time of times(1.5, 3.5, 60)) {
        const { thing } = pose(time), back = thing.quaternion.clone().invert();
        for (const { part, side: leg, a, b, radius } of bodyCapsules(human)) if (/foot|shin/.test(part) && leg[0] === side) for (const u of times(0, 1, 7)) {
          const p = new Vector3(...a).lerp(new Vector3(...b), u).sub(thing.position).applyQuaternion(back), gap = Math.hypot(over(p.x, wide / 2), over(p.y - high / 2, high / 2), over(p.z, deep / 2)) - radius;
          assert.ok(gap > 0, `the ${part} is ${(-1e3 * gap).toFixed(0)} mm inside the case at ${time.toFixed(2)}`);
        }
      }
      if (under) smooth('case', time => { const { thing } = pull.sample(time); human.root.updateMatrixWorld(true); return { ...places(human), case: thing.position }; }, { from: 1.5, to: 2.7, step: 1 / 20, ...walking });
    }
    assert.ok(roll.rough > .02 && roll.rough > 3 * roll.smooth, `the case rolls ${roll.rough} on cobbles and ${roll.smooth} on a floor`);
    assert.throws(() => createCasePull(human, { ground: (x, z) => z > 2 ? .12 : 0 }), RangeError);
  });

  await t.test('a heavy door', () => {
    for (const opens of ['push', 'pull']) {
      const plan = planDoor(human, { door: { width: .95, opens, handle: { type: 'pull_bar' } }, ...opens === 'push' && { lever: .42 } }), load = planDoorForce(human, plan, { mass: 60, closer: 4 }), { events: e } = load, way = opens === 'push' ? 1 : -1;
      const own = time => { const s = load.door(time).angle; return s; };
      assert.ok(load.peak > 50 && load.peak < 250, `${opens}: ${load.peak.toFixed(0)} N`);
      // The closer still has to be held while the hands change over.
      if (opens === 'push') for (const time of times(e.swap, e.onLeaf + .1, 5)) assert.ok(sampleDoorForce(load, time).normal > 15, 'nobody holds the door at ' + time.toFixed(2));
      // A face or fingers that go through the leaf, which the person leans towards. A few millimetres are the give of the skin.
      if (opens === 'push') for (const time of [...times(e.unlatch, e.release, 12), ...times(e.onLeaf, e.onLeaf + .35, 6)]) {
        const { angle } = show(s => evaluateDoorForce(human, load, s))(time), inward = frameOf(plan.spec).multiply(leafIn(plan.spec, angle)).invert(), p = new Vector3();
        let deepest = 0, where;
        for (const mesh of human.lod[0]) if (mesh.visible && mesh.isSkinnedMesh) for (let i = 0; i < mesh.geometry.attributes.position.count; i += 3) {
          mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).applyMatrix4(inward);
          const depth = Math.min(p.z + plan.spec.thickness, .3 - p.z), along = p.x * (plan.spec.hingeSide === 'left' ? -1 : 1);
          if (along > .005 && along < plan.spec.width - .005 && depth > deepest) { deepest = depth; where = mesh.material.name; }
        }
        assert.ok(deepest < .008, `push: ${where} is ${(1e3 * deepest).toFixed(0)} mm inside the door at ${time.toFixed(2)}`);
      }
      let kept;
      for (const time of times(e.open, opens === 'push' ? e.onLeaf : e.release - .1, 9)) {
        const { force, lean, angle } = show(s => evaluateDoorForce(human, load, s))(time), hand = at(bones['hand_' + plan.hand[0]]);
        if (force.normal > 20) {
          // Down with a push, up with a pull, and a body that leans the wrong way.
          assert.ok(way * force.vector.y < 0, `${opens}: the force goes ${force.vector.y.toFixed(0)} N up at ${time.toFixed(2)}`);
          assert.ok(way * lean > 2, `${opens}: leans ${lean.toFixed(1)} degrees against ${force.normal.toFixed(0)} N`);
        }
        assert.equal(angle, own(time));
        evaluateDoor(human, plan, load.clock(time)); human.root.updateMatrixWorld(true);
        const free = at(bones['hand_' + plan.hand[0]]);
        if (time < e.swap) assert.ok(free.distanceTo(hand) < .003, `${opens}: the hand leaves the handle by ${(1e3 * free.distanceTo(hand)).toFixed(0)} mm at ${time.toFixed(2)}`);
        else if (opens === 'push') { kept ??= hand; assert.ok(hand.distanceTo(kept) < .003, 'the first hand lets go before the other one has the door'); }
      }
      const pose = posing(human)(s => evaluateDoorForce(human, load, s));
      smooth('heavy ' + opens, pose, { from: e.grasp - .2, to: e.open + .5, step: 1 / 15, ...walking });
      if (opens === 'push') smooth('change of hands', pose, { from: e.onLeaf - .1, to: e.onLeaf + .4, step: 1 / 15, ...walking });
    }
  });

  await t.test('the stance at a heavy door', () => {
    const feet = () => ['foot_l', 'foot_r'].map(name => at(bones[name])), middle = () => {
      const [hips, neck] = [at(bones.pelvis), at(bones.neck_01)], [l, r] = feet();
      return .322 * (.6 * hips.z + .2 * (l.z + r.z)) + .678 * (hips.z + .6 * (neck.z - hips.z));
    };
    for (const opens of ['push', 'pull']) {
      const plan = planDoor(human, { door: { width: .95, opens, handle: { type: 'pull_bar' } }, ...opens === 'push' && { lever: .42 } }), way = opens === 'push' ? 1 : -1;
      const read = [[25, 0], [60, 4], [60, 6]].map(([mass, closer]) => {
        const load = planDoorForce(human, plan, { mass, closer }), { events: e } = load, see = show(s => evaluateDoorForce(human, load, s)), { force } = see(e.open);
        const [l, r] = feet(), hips = at(bones.pelvis), trunk = at(bones.neck_01).sub(hips), stance = { newtons: force.normal, apart: Math.abs(l.z - r.z), lean: way * Math.atan2(trunk.z, trunk.y) * 180 / Math.PI };
        if (closer === 6) {
          // Somebody whom the door would pull over: the weight and the force have to meet between the heel behind and the toes ahead.
          const meets = middle() - way * force.normal * at(bones['hand_' + plan.hand[0]]).y / (75 * 9.81);
          assert.ok(meets > Math.min(l.z, r.z) - .06 && meets < Math.max(l.z, r.z) + .2, `${opens}: ${force.normal.toFixed(0)} N ask for a foot at ${meets.toFixed(2)}, the feet are at ${l.z.toFixed(2)} and ${r.z.toFixed(2)}`);
        }
        // A foot that is on the floor stays where it is, from the walk to the door until it is open.
        const down = [Infinity, Infinity].map((_, i) => feet()[i].y);
        let was, still = [null, null];
        for (let time = e.grasp - 1; time < e.release; time += 1 / 30) {
          see(time);
          const now = feet();
          now.forEach((foot, i) => {
            const speed = was ? foot.distanceTo(was[i]) * 30 : 9;
            if (speed > .3 || foot.y > down[i] + .012) still[i] = null;
            else if (speed < .03) assert.ok(foot.distanceTo(still[i] ??= foot) < .012, `${opens}, closer ${closer}: a foot slides ${(1e3 * foot.distanceTo(still[i])).toFixed(0)} mm by ${time.toFixed(2)}`);
          });
          was = now;
        }
        if (!closer) for (const time of times(e.grasp - .5, e.release, 7)) {
          // Who opens a light door stands and walks as planDoor has it.
          see(time);
          const now = feet();
          evaluateDoor(human, plan, load.clock(time)); human.root.updateMatrixWorld(true);
          feet().forEach((foot, i) => assert.ok(foot.distanceTo(now[i]) < 1e-6, `${opens}: a light door moves a foot`));
        }
        return stance;
      });
      const told = opens + ': ' + read.map(({ newtons, apart, lean }) => `${newtons.toFixed(0)} N, ${(100 * apart).toFixed(0)} cm, ${lean.toFixed(0)} degrees`).join('; ');
      for (const [i, now] of read.entries()) if (i) assert.ok(now.newtons > read[i - 1].newtons && now.apart > read[i - 1].apart + .03 && now.lean > read[i - 1].lean + .5, told);
      // About the length of a foot, and behind the vertical in a pull.
      assert.ok(read[2].apart > .3 && read[2].lean > (opens === 'push' ? 15 : 6), told);
    }
  });

  await t.test('the elbows at a heavy door', () => {
    // A hand that lets go of the handle while the body walks on: its elbow used to
    // swing to the other side of the arm within one frame, at up to 65 m/s.
    for (const [opens, type, hingeSide, closer, lever] of [['push', 'pull_bar', 'left', 4, .42], ['push', 'lever', 'right', 4], ['push', 'knob', 'left', 6], ['pull', 'pull_bar', 'left', 6]]) {
      const plan = planDoor(human, { door: { width: .95, opens, hingeSide, handle: { type } }, ...lever && { lever } }), load = planDoorForce(human, plan, { mass: 60, closer }), { grasp, release } = load.events, was = {};
      for (let time = grasp - .5; time < release + 1; time += 1 / 60) {
        evaluateDoorForce(human, load, time);
        for (const name of ['lowerarm_l', 'lowerarm_r', 'upperarm_l', 'upperarm_r']) {
          const now = at(bones[name]), step = was[name] ? now.distanceTo(was[name]) : 0;
          assert.ok(step < .09, `${name} jumps ${(100 * step).toFixed(0)} cm in a frame at ${time.toFixed(2)} s: ${opens}, ${type}, closer ${closer}`);
          was[name] = now;
        }
      }
      // An arm that the body pulls straight after the hand has let go: its elbow snapped into line at up to 7 m/s.
      let last = null;
      if (opens === 'pull') for (let time = release; time < release + .25; time += 1 / 240) {
        evaluateDoorForce(human, load, time);
        const now = at(bones['lowerarm_' + plan.hand[0]]), step = last ? now.distanceTo(last) : 0;
        assert.ok(step < .0125, `the elbow snaps straight with ${(240 * step).toFixed(1)} m/s at ${time.toFixed(2)} s`);
        last = now;
      }
    }
  });

  await t.test('the heaviest door', () => {
    // Whoever leans back against it further than the arm is long lets go of the handle.
    const plan = planDoor(human, { door: { width: .95, opens: 'pull', handle: { type: 'lever' } } }), load = planDoorForce(human, plan, { mass: 100, closer: 5 }), { events: e } = load, hand = bones['hand_' + plan.hand[0]];
    for (const time of times(e.open, e.release - .1, 24)) {
      evaluateDoor(human, plan, load.clock(time)); human.root.updateMatrixWorld(true);
      const free = at(hand);
      show(s => evaluateDoorForce(human, load, s))(time);
      const off = free.distanceTo(at(hand));
      assert.ok(off < .003, `the hand is ${(1e3 * off).toFixed(0)} mm off the handle at ${time.toFixed(2)}`);
    }
  });

  await t.test('a door with a measured moment', () => {
    // A moment that is taken for a force, counted twice or read at another angle.
    const plan = planDoor(human, { door: { width: .9, opens: 'pull', handle: { type: 'pull_bar' } } }), ask = options => planDoorForce(human, plan, { mass: 5, ...options });
    const load = ask({ moment: 30 }), { events: e } = load, hinge = new Vector3().setFromMatrixPosition(frameOf(plan.spec).multiply(leafIn(plan.spec, 0)));
    for (const time of times(e.open + .1, e.release - .4, 6)) {
      show(s => evaluateDoorForce(human, load, s))(time);
      const hand = at(bones['hand_' + plan.hand[0]]), arm = Math.hypot(hand.x - hinge.x, hand.z - hinge.z), { normal } = sampleDoorForce(load, time);
      // 40 N at 0.75 m, and a little for a leaf of 5 kg that has to be set in motion.
      assert.ok(Math.abs(normal * arm / .75 - 40) < 3, `${normal.toFixed(1)} N at ${arm.toFixed(2)} m are not 30 N·m`);
    }
    assert.ok(load.moment > 29.9 && load.moment < 33, `the hardest moment is ${load.moment.toFixed(1)} N·m`);
    const seal = ask({ moment: angle => angle < 2 ? 60 : 12 }), later = seal.events.release - .4;
    assert.ok(seal.door(later).angle > 20 && Math.abs(sampleDoorForce(seal, later).moment - 12) < 3, 'the seal still holds an open door');
    assert.ok(seal.peak > 1.5 * load.peak, 'nobody has to break the seal');
    assert.throws(() => ask({ moment: 600 }), /shoes slip/);
    for (const moment of [-1, NaN, '30', angle => angle > 50 ? NaN : 5]) assert.throws(() => ask({ moment }), /0 to 1000 N·m/);
    assert.throws(() => ask({ moment: 30, closer: 2 }), TypeError);
  });

  await t.test('a box, rested and tired', () => {
    const lifts = [0, 1].map(fatigue => planBoxLift({ skeleton, mass: 12, fatigue })), [rested, tired] = lifts.map(plan => evaluateBoxLift(skeleton, plan, 0).center);
    assert.ok(rested.distanceTo(tired) < 1e-6, 'the box starts somewhere else when the person is tired');
    const read = lifts.map(plan => times(0, plan.liftDuration, 15).map(time => {
      const frame = show(s => evaluateBoxLift(skeleton, plan, s))(time), [hip, knee, ankle] = ['thigh_l', 'calf_l', 'foot_l'].map(name => at(bones[name]));
      for (const side of ['left', 'right']) assert.ok((frame.hands[side].error ?? 0) < .002, `the ${side} hand leaves the box at ${time.toFixed(2)}`);
      return { ...frame.back, y: frame.center.y, knee: knee.clone().sub(hip).angleTo(ankle.clone().sub(knee)) * 180 / Math.PI, ankle };
    }));
    const [easy, worn] = read, most = (list, key) => Math.max(...list.map(v => v[key]));
    for (const list of read) {
      for (const [i, { y, ankle }] of list.entries()) if (i) {
        assert.ok(y > list[i - 1].y - 1e-4, 'the box sinks into what it stands on');
        assert.ok(ankle.distanceTo(list[0].ankle) < 1e-3, 'a foot slides');
      }
    }
    // The measured difference: the back does what the knees no longer do.
    assert.ok(most(worn, 'share') > .9 && most(worn, 'share') <= 1 && most(easy, 'share') < .5, `the back bends ${most(easy, 'share')} and ${most(worn, 'share')}`);
    assert.ok(worn[0].knee < easy[0].knee - 20 && most(worn, 'moment') > 1.1 * most(easy, 'moment'));
    smooth('tired lift', posing(human)(s => evaluateBoxLift(skeleton, lifts[1], s)), { to: lifts[1].liftDuration, step: 1 / 20, ...walking });
    assert.throws(() => planBoxLift({ skeleton, fatigue: 2 }), RangeError);
  });

  await t.test('a shopping trolley round a corner', () => {
    const plan = planPush({ skeleton, thing: shoppingTrolley, load: 20, route: [[0, 0], [0, 2], [2, 2]] }), { handles, wheels: { fixed } } = plan.thing, trolley = createShoppingTrolley(plan.thing);
    for (const time of times(0, plan.duration, 40)) {
      const { thing, hands } = show(s => { human.setPose({}); return evaluatePush(skeleton, plan, s); })(time);
      moveAid(trolley, thing);
      trolley.updateMatrixWorld(true);
      const inward = trolley.matrixWorld.clone().invert();
      for (const side of ['left', 'right']) {
        const knuckle = at(bones['middle_01_' + side[0]]).applyMatrix4(inward);
        assert.ok(Math.hypot(knuckle.y - handles.y, knuckle.z - handles.z) < .06 && Math.abs(knuckle.x) < handles.half && (hands[side].error ?? 0) < .003, `the ${side} hand is off the bar at ${time.toFixed(2)}`);
        const toe = at(bones['ball_' + side[0]]).applyMatrix4(inward);
        assert.ok(toe.z < fixed.z - .06, `the ${side} shoe kicks the trolley at ${time.toFixed(2)}`);
      }
    }
    trolley.userData.dispose();
  });
});

// He walked half inside the frame, with the bar at his belly and short steps between the wheels.
test('a tall man bends forward behind a shopping trolley and stays behind its bar', { skip: !folder && 'set HUMAN_BASES' }, async t => {
  const human = assembleHuman(await loadHuman(join(folder, 'male_base.glb')), { heightScale: 1.13 }), { skeleton, bones } = human;
  t.after(() => human.dispose());
  const plan = planPush({ skeleton, thing: shoppingTrolley, load: 20, route: [[0, 0], [0, 4]] }), { handles } = plan.thing;
  for (const time of times(1.5, plan.duration - 1.5, 24)) {
    human.setPose({});
    const { thing } = evaluatePush(skeleton, plan, time);
    human.root.updateMatrixWorld(true);
    const hips = at(bones.pelvis), neck = at(bones.neck_01), gap = thing.position.z + handles.z - hips.z, lean = Math.atan2(neck.z - hips.z, neck.y - hips.y) * 180 / Math.PI;
    assert.ok(gap > .3, `the bar is ${(100 * gap).toFixed(0)} cm from the middle of the hips at ${time.toFixed(2)}`);
    assert.ok(lean > 3 && lean < 30, `the trunk leans by ${lean.toFixed(0)} degrees at ${time.toFixed(2)}`);
  }
});
