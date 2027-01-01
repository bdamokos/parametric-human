// A heel that is clipped in a queue, and a case that rolls along beside a hand.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createTrolleyCase, moveAid, spinnerCase, travelPack } from 'parametric-human/props/luggage';
import { measureOutline, trackAt } from 'parametric-human/solvers';
import { closestPair, createQueueActor, describeQueuer, planClip, planQueue } from 'parametric-human/solvers/queue';
import { outlineGap } from '../src/solvers/outline.mjs';
import { append, createTrack, outlineAt, planOnward, swayingAt, TICK } from '../src/solvers/track.mjs';
import { crossingTest } from './support/clearance.mjs';
import { smooth, walking } from './support/continuity.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const path = [{ x: 0, z: 0 }, { x: 0, z: -5 }], exit = [{ x: -1.2, z: .2 }, { x: -5, z: -1 }], bases = process.env.HUMAN_BASES;
const figure = assembleHuman(syntheticHuman());
figure.setPose({ surfaceY: 0 });
const outline = measureOutline(figure), queuer = more => (figure.setPose({ surfaceY: 0 }), describeQueuer(figure, outline, more));
const at = (human, name) => human.bones[name].getWorldPosition(new Vector3());
const pair = (seed, more = {}, front = {}) => planQueue({ people: [queuer({ seed, ...front }), queuer({ seed: seed + 10, ...more })], path, service: 60, apart: 0, duration: 40 });

test('a floor pack waits for a toe and moves with each shove', () => {
  const people = [queuer({ seed: 1 }), queuer({ seed: 23, carries: travelPack, waits: ['behind'] })];
  const { people: [, track] } = planQueue({ people, path, exit, service: 9, apart: .1, duration: 25 });
  const [, { start, end }] = track.moves, { toe } = track.person.outline.foot, [width, , depth] = travelPack.size;
  const first = trackAt(track, start).trails[0], pushing = new Set();
  let last = first, free = 0;
  for (let t = start; t < end; t += 1 / 120) {
    const { feet, trails: [pack] } = trackAt(track, t), c = Math.cos(pack.yaw), s = Math.sin(pack.yaw);
    const distance = Math.hypot(pack.x - last.x, pack.z - last.z);
    // At shoe height the back panel is inset from the full depth of the pack.
    const driver = Object.entries(feet).find(([, foot]) => {
      const x = foot.x - toe * Math.sin(foot.yaw) - pack.x, z = foot.z + toe * Math.cos(foot.yaw) - pack.z;
      return foot.swing && Math.abs(x * c + z * s) < width / 2 && Math.abs(z * c - x * s + .4 * depth) < .015;
    });
    if (driver && distance > 0) pushing.add(driver[0]);
    if (!driver) {
      if (!pushing.size) assert.deepEqual([pack.x, pack.z, pack.yaw], [first.x, first.z, first.yaw], 'moves before the foot reaches it');
      free += distance;
    }
    last = pack;
  }
  assert.ok(pushing.size === 2 && last.z > first.z + .5, 'both shoes push the pack up the line');
  assert.ok(free < .05, `slides ${free.toFixed(3)} m without a toe against it`);
  assert.deepEqual(trackAt(track, start).trails[0], first);
});

test('a short shove settles continuously into the next stand in any seek order', () => {
  const track = createTrack(queuer({ seed: 3, carries: travelPack }), { x: 0, z: 0 });
  const walk = planOnward(track, 1, { targetPos: { x: 0, z: .22 }, targetYaw: 0, speed: .7 });
  append(track, { ...walk, bag: 'push' });
  const read = t => {
    const { trails: [{ x, z, yaw }] } = trackAt(track, t);
    return { position: [x, z], yaw };
  };
  const end = walk.start + walk.plan.duration;
  assert.ok(read(end).position[1] > read(0).position[1] + .1);
  smooth('short shove', read, { from: walk.start - .1, to: end + .1, ...walking });
});

// Planners counted on 10 cm of room that the sleeve of a waiting arm took.
test('the elbow of a hand on the belly stays in the outline beside a stick', () => {
  for (const seed of [22, 23, 24]) {
    const { people: [track] } = planQueue({ people: [queuer({ seed, waits: ['belly'], uses: 'stick' })], path, service: 60, apart: 0, duration: 20 }), draw = createQueueActor(figure, track);
    for (const tick of [30, 90, 150]) {
      draw(tick * TICK);
      figure.root.updateMatrixWorld(true);
      const { x, y, z } = at(figure, 'lowerarm_l'), gap = Math.min(...[outlineAt, swayingAt].map(place => outlineGap([[x, z, x, z, 0, y, y]], place(track, tick))));
      assert.ok(gap < .03, `${(100 * gap).toFixed(1)} cm outside at ${tick * TICK} s with seed ${seed}`);
    }
  }
});

test('a clip leaves the plan it is given alone, and the line stays apart', () => {
  let found = 0;
  for (let seed = 1; seed <= 8; seed++) for (const by of ['foot', 'case']) {
    const people = Array.from({ length: 4 }, (_, i) => queuer({ seed: seed + 10 * i, ...by === 'case' && i === 2 && { rolls: spinnerCase, hand: seed % 2 ? 'left' : 'right' } }));
    const line = planQueue({ people, path, service: 60, apart: 0, duration: 30 }), before = JSON.stringify(trackAt(line.people[1], 3.4)), waits = line.people[1].waits.length;
    let plan;
    try { plan = planClip(line, { front: 1, at: 3 }); } catch (error) { assert.match(error.message, /No room|never stand/); continue; }
    found++;
    assert.ok(JSON.stringify(trackAt(line.people[1], 3.4)) === before && line.people[1].waits.length === waits && !line.clips);
    const { people: [a, b, c, d], clips: [clip] } = plan;
    assert.ok(clip.at >= 3 && clip.by === by && clip.behind === 2);
    assert.ok(closestPair({ ...plan, people: [a, b] }).gap > 0 && closestPair({ ...plan, people: [c, d] }).gap > 0, `${by} ${seed} pushes the others`);
  }
  assert.ok(found >= 13, `only ${found} of 16 lines let a heel be clipped`);
});

test('a clipped heel interrupts weight shifts only for the reaction', () => {
  const line = pair(2), { clips: [{ at }] } = planClip(line, { at: 2 });
  const early = { from: 0, until: .4, x: .03, tilt: .06 };
  const during = { from: at - .1, until: at + .5, x: .04, tilt: .09 };
  const late = { from: at + 6, until: at + 7, x: -.03, tilt: -.06 };
  const shifts = [early, during, late];
  for (const track of line.people) track.shifts = shifts;

  const plan = planClip(line, { at });
  for (const track of plan.people) assert.deepEqual(track.shifts, [early, late]);
  for (const track of line.people) assert.deepEqual(track.shifts, [early, during, late]);
});

test('feet that carry stay where they are, and both stand as before in the end', () => {
  for (const [seed, more] of [[2, {}], [5, { rolls: spinnerCase }]]) {
    const line = pair(seed, more), plan = planClip(line, { at: 2 }), [{ at: contact }] = plan.clips;
    plan.people.forEach((track, i) => {
      const draw = createQueueActor(figure, track, { people: plan.people }), feet = t => { draw(t); figure.root.updateMatrixWorld(true); return ['l', 'r'].map(s => at(figure, 'foot_' + s)); };
      const rest = feet(contact - 1), ends = feet(contact + 4.65), moved = [0, 0];
      if (!i) {
        const k = plan.clips[0].side === 'left' ? 0 : 1, caught = feet(contact + .65)[k];
        assert.ok(caught.z > rest[k].z + .1 && Math.abs(caught.y - rest[k].y) < 1e-6, 'the struck foot catches the step before the look back');
      }
      ends.forEach((foot, k) => assert.ok(foot.distanceTo(rest[k]) < 1e-6, `${i} ends ${(1000 * foot.distanceTo(rest[k])).toFixed(1)} mm from where they stood`));
      let last = rest;
      for (let t = contact - 1; t < contact + 4.6; t += 1 / 60) {
        const now = feet(t);
        now.forEach((foot, k) => {
          assert.ok(foot.y > rest[k].y - 1e-6, `a foot of ${i} is in the floor`);
          if (Math.max(foot.y, last[k].y) < rest[k].y + 1e-6) assert.ok(Math.hypot(foot.x - last[k].x, foot.z - last[k].z) < 1e-6, `a foot of ${i} slides at ${(t - contact).toFixed(2)} s`);
          moved[k] = Math.max(moved[k], foot.y - rest[k].y);
        });
        last = now;
      }
      assert.ok(Math.max(...moved) > .03, `${i} lifts no foot`);
    });
  }
});

test('the one ahead looks back at the heel and then into the face, and the other one shows a palm', () => {
  const plan = planClip(pair(2), { at: 2 }), [clip] = plan.clips, [front, behind] = plan.people.map(track => createQueueActor(figure, track, { people: plan.people }));
  figure.setPose({ surfaceY: 0 });
  figure.root.updateMatrixWorld(true);
  const ahead = new Vector3(0, 0, 1).transformDirection(figure.bones.head.matrixWorld.clone().invert());
  const face = () => (figure.root.updateMatrixWorld(true), ahead.clone().transformDirection(figure.bones.head.matrixWorld)), k = clip.side === 'left' ? 1 : -1;
  const turned = t => { front(clip.at + t); const { x, z } = face(); return Math.atan2(k * x, z) * 180 / Math.PI; };
  assert.ok(Math.abs(turned(-.2)) < 45 && turned(1.6) > 95, `turns by ${turned(1.6).toFixed(0)}° to the side of the heel`);
  const low = t => (front(clip.at + t), face().y);
  assert.ok(low(.8) < low(1.7) - .15, 'looks down first');
  const hand = t => { behind(clip.at + t); figure.root.updateMatrixWorld(true); return at(figure, 'hand_' + clip.gesture[0]).y - at(figure, 'pelvis').y; };
  assert.ok(hand(1.6) > hand(0) + .15, 'raises no hand');
  behind(clip.at + 1.6);
  // Fingers curl towards the palm, so a palm that lies up has its fingertips above the back of the hand.
  const none = planClip(pair(2), { at: 2, gesture: false }), calm = createQueueActor(figure, none.people[1], { people: none.people });
  calm(none.clips[0].at + 1.6);
  figure.root.updateMatrixWorld(true);
  assert.ok(at(figure, 'hand_' + clip.gesture[0]).y - at(figure, 'pelvis').y < hand(0) + .1, 'keeps the hands down when asked');
});

test('a clip that cannot happen says why', () => {
  const plan = pair(2), say = (options, message, line = plan) => assert.throws(() => planClip(line, options), message);
  say({ by: 'case' }, /describeQueuer with `rolls`/);
  say({ by: 'elbow' }, /'foot' or 'case'/);
  say({ front: 1 }, /two people in the line/);
  say({ when: 3 }, /when/);
  say({ at: 39 }, /never stand/);
  say({ side: 'both' }, /'left' or 'right'/);
  say({}, /bag before their feet/, pair(2, { carries: travelPack }));
  assert.throws(() => queuer({ rolls: spinnerCase, pulls: spinnerCase }), /nothing else/);
  assert.throws(() => queuer({ rolls: travelPack }), /four casters/);
});

test('on real figures the toe and the case stop at the heel, nobody goes through anybody, and the hand stays on the case', { skip: !bases && 'HUMAN_BASES is not set' }, async t => {
  const humans = await Promise.all([['female', ['basic_top', 'jeans', 'court_sneaker']], ['male', ['oxford_shirt', 'chinos', 'derby']]].map(async ([sex, wardrobe]) => assembleHuman(await loadHuman(join(bases, sex + '_base.glb')), { hair: 'short', wardrobe, level: 'live' })));
  const box = createTrolleyCase({ record: spinnerCase }), parts = [], point = new Vector3();
  t.after(() => { humans.forEach(human => human.dispose()); box.userData.dispose(); });
  box.traverse(o => { if (o.isMesh) { if (!o.geometry.index) o.geometry.setIndex([...Array(o.geometry.attributes.position.count).keys()]); parts.push(o); } });
  const points = (meshes, low, high) => meshes.flatMap(mesh => Array.from({ length: mesh.geometry.attributes.position.count }, (_, i) => mesh.localToWorld(mesh.getVertexPosition(i, point)).clone()).filter(({ y }) => y > low && y < high));
  for (const [seed, rolls] of [[2, false], [2, true], [3, true]]) {
    for (const human of humans) human.setPose({ surfaceY: 0, root: { x: 0, z: 0, yaw: 0 } });
    const people = humans.map((human, i) => describeQueuer(human, measureOutline(human), { seed: seed + 10 * i, ...i && rolls && { rolls: spinnerCase, hand: seed % 2 ? 'left' : 'right' } }));
    const plan = planClip(planQueue({ people, path, service: 60, apart: 0, duration: 40 }), { at: 2 }), [clip] = plan.clips, actors = humans.map((human, i) => createQueueActor(human, plan.people[i], { people: plan.people }));
    const show = time => {
      const [, { thing, hands }] = actors.map(draw => draw(clip.at + time));
      if (!rolls) return;
      moveAid(box, thing);
      box.updateMatrixWorld(true);
      const { positionError, orientationError } = hands[clip.gesture === 'left' ? 'right' : 'left'];
      assert.ok(positionError < .002 && orientationError < .02, `the hand leaves the case at ${time} s`);
      assert.ok(points(parts, -1, .03).every(({ y }) => y > -.001), 'the casters are in the floor');
    };
    const ankles = () => ['l', 'r'].map(side => at(humans[0], 'foot_' + side));
    let planted;
    for (const time of [-.3, 0, .1, .2, .3, .45, .8, 1.3, 2.2, 3.2]) {
      show(time);
      if (time === 0) planted = ankles();
      if (time >= .8 && time <= 2.2) ankles().forEach((foot, i) => assert.ok(Math.abs(foot.y - planted[i].y) < .001, `a planted foot lifts during the look back at ${time} s`));
      const hit = crossingTest(humans[0].lod[0])(humans[1].lod[0]) ?? (rolls && (crossingTest(humans[0].lod[0])(parts) ?? crossingTest(humans[1].lod[0].filter(({ material }) => /^Garment_/.test(material.name)))(parts)));
      assert.ok(!hit, hit && `${hit.meshA.material.name} and ${hit.meshB.material.name} cross ${time} s after the contact of ${seed} at ${point.copy(hit.point).toArray().map(v => v.toFixed(2))}`);
    }
    show(0);
    // From the heel that is hit to the nearest point of the shoe or the case.
    const heel = at(humans[0], 'foot_' + clip.side[0]), shoe = points(humans[0].lod[0], -1, .12).filter(p => p.distanceTo(heel) < .16), mover = rolls ? points(parts, -1, .3) : points(humans[1].lod[0], -1, .12);
    const gap = mover.reduce((least, p) => p.z > heel.z || p.z < heel.z - .3 ? least : Math.min(least, ...shoe.map(q => Math.abs(q.y - p.y) < .03 ? q.distanceTo(p) : Infinity)), Infinity);
    assert.ok(gap < .035, `${clip.by} of ${seed} stops ${(1000 * gap).toFixed(0)} mm before the heel`);
  }
});
