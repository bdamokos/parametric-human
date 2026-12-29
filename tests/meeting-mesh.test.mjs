// The figures of a plan against the outlines it was made with.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test, { after } from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { assembleChild } from 'parametric-human/children';
import { loadChild, loadHuman } from 'parametric-human/node';
import { createAid, moveAid } from 'parametric-human/props/aids';
import { createPhone } from 'parametric-human/props/phones';
import { closestPair, createMeetingActor, describeRider, describeWalker, measureOutline, outlineGap, planPassing, planQueue, trackAt } from 'parametric-human/solvers';
import { placeBars, placeOutline } from '../src/solvers/outline.mjs';
import { outlineAt, swayingAt, TICK } from '../src/solvers/track.mjs';
import { crossingTest } from './support/clearance.mjs';

const bases = process.env.HUMAN_BASES, wear = { female: { hair: 'bob', wardrobe: ['pintuck_blouse', 'jeans', 'court_sneaker'] }, male: { hair: 'short', wardrobe: ['oxford_shirt', 'pleated_trousers', 'derby'] } };

// A woman, a man, a woman and a man, each assembled when first asked for.
const cast = [], figure = i => cast[i] ??= (async sex => {
  const human = assembleHuman(await loadHuman(join(bases, `${sex}_base.glb`)), { ...wear[sex], level: 'live' });
  human.setPose({ surfaceY: 0 });
  return human;
})(i % 2 ? 'male' : 'female');
// They stand upright at the origin, as `measureOutline` asks.
const figures = async count => {
  const humans = await Promise.all(Array.from({ length: count }, (_, i) => figure(i)));
  for (const human of humans) human.setPose({ surfaceY: 0 });
  return humans;
};
after(async () => (await Promise.all(cast)).forEach(human => human.dispose()));

// The vertex that sticks out farthest of the parts of an outline at its height.
function farthest(meshes, parts) {
  const point = new Vector3();
  let most = 0, where = '';
  for (const mesh of meshes) for (let k = 0; k < mesh.geometry.attributes.position.count; k += 7) {
    mesh.localToWorld(mesh.getVertexPosition(k, point));
    let out = Infinity;
    for (const [x, z, u, w, r, low, high] of parts) if (point.y > low - .03 && point.y < high + .03) {
      const a = u - x, b = w - z, along = a * a + b * b, s = along ? Math.min(1, Math.max(0, ((point.x - x) * a + (point.z - z) * b) / along)) : 0;
      out = Math.min(out, Math.hypot(point.x - x - s * a, point.z - z - s * b) - r);
    }
    if (out > most) [most, where] = [out, `${mesh.material.name} at ${point.toArray().map(v => v.toFixed(2))}`];
  }
  return { most, where };
}

const options = { skip: !bases && 'HUMAN_BASES is not set' };

test('people who turn past each other stay inside their outlines', options, async () => {
  const humans = await figures(2);
  const people = humans.map((human, i) => describeWalker(human, measureOutline(human), { seed: 9 + i, from: i ? 'end' : 'start', enter: .3 * i }));
  const plan = planPassing({ people, path: [{ x: 0, z: 0 }, { x: 0, z: 8 }], width: 1, duration: 14 }), actors = humans.map((human, i) => createMeetingActor(human, plan.people[i], { people: plan.people }));
  const { gap, time } = closestPair(plan);
  assert.ok(gap > 0, 'the plan itself has a gap');
  for (const seconds of [time - 1.1, time - .4, time]) {
    actors.forEach(act => act(seconds));
    humans.forEach((human, i) => {
      human.root.updateMatrixWorld(true);
      const { most, where } = farthest(human.lod[0], placeOutline(people[i].outline, trackAt(plan.people[i], seconds)));
      assert.ok(most < .045, `${where} is ${(100 * most).toFixed(1)} cm outside the outline at ${seconds.toFixed(1)} s`);
    });
  }
});

test('people who meet turn the head to each other for a moment', options, async () => {
  const humans = await figures(2), people = humans.map((human, i) => describeWalker(human, measureOutline(human), { seed: 9 + i, from: i ? 'end' : 'start' }));
  const plan = planPassing({ people, path: [{ x: 0, z: 0 }, { x: 0, z: 12 }], width: 2.4, duration: 14 });
  humans.forEach((human, i) => {
    const track = plan.people[i], [{ time }] = track.meets, face = new Vector3(0, 0, 1);
    human.setPose({ surfaceY: 0 });
    human.root.updateMatrixWorld(true);
    face.applyQuaternion(human.bones.head.getWorldQuaternion(new Quaternion()).invert());
    // How far the face is from the other one, in degrees.
    const off = (people, left) => {
      createMeetingActor(human, track, { people })(time - left);
      human.root.updateMatrixWorld(true);
      const { x, z } = trackAt(plan.people[1 - i], time - left), from = human.bones.head.getWorldPosition(new Vector3()), ahead = face.clone().applyQuaternion(human.bones.head.getWorldQuaternion(new Quaternion()));
      return Math.abs(new Vector3(x - from.x, 0, z - from.z).angleTo(ahead.setY(0))) * 180 / Math.PI;
    };
    assert.ok(off([], 1.6) > 6 && off(plan.people, 1.6) < .5 * off([], 1.6), `${i} looks ${off(plan.people, 1.6).toFixed(0)}° past the other, ${off([], 1.6).toFixed(0)}° without a glance`);
    // Eyes ahead again before they pass.
    assert.ok(Math.abs(off(plan.people, .4) - off([], .4)) < 1, `${i} still looks at the other`);
  });
});

test('a phone stays in the hand that reads it, clear of the clothes', options, async () => {
  const humans = await figures(2), [woman, man] = humans.map(human => describeWalker(human, measureOutline(human), { room: 1, waits: ['phone'] }));
  // Whoever is served has no eyes for a phone.
  const { people: [, ...tracks] } = planQueue({ people: [woman, woman, man], path: [{ x: 0, z: 0 }, { x: 0, z: -4 }], exit: [{ x: -1.2, z: .2 }, { x: -5, z: -2 }], service: 14, duration: 60 });
  humans.forEach((human, i) => {
    const track = tracks[i], phone = createPhone('smartphone'), act = createMeetingActor(human, track, { phone }), wait = track.waits.at(-1), out = track.moves.at(-1).start, parts = [];
    assert.ok(wait, `${i} reads no phone`);
    phone.root.traverse(part => part.isMesh && parts.push(part));
    const { bones } = human, tip = () => bones['thumb_03_' + wait.side[0]].getWorldPosition(new Vector3()).distanceTo(phone.root.getWorldPosition(new Vector3()));
    act((Math.max(0, wait.from) + wait.until) / 2);
    const held = tip();
    for (const t of [wait.until - .45, wait.until + .1, out + .6, out + 1, out + 1.4, out + 1.8]) {
      act(t);
      human.root.updateMatrixWorld(true);
      assert.ok(phone.root.visible && Math.abs(tip() - held) < .002, `${i} lets go of the phone at ${t.toFixed(1)} s`);
      assert.ok(!crossingTest(human.lod[0].filter(({ material }) => material.name.startsWith('Garment_')))(parts), `the phone of ${i} is in the clothes at ${t.toFixed(1)} s`);
    }
  });
});

// From something far away to a phone on a straight line, nearly all of the turn comes at the end.
test('the head goes to the phone and away from it at ease', options, async () => {
  const [human] = await figures(1), HZ = 30, turned = new Quaternion();
  for (const seed of [2, 3]) {
    human.setPose({ surfaceY: 0 });
    const reader = describeWalker(human, measureOutline(human), { seed, waits: ['phone'], room: 1 });
    const { people: [, track] } = planQueue({ people: [reader, reader], path: [{ x: 0, z: 0 }, { x: 0, z: -4 }], service: 200, duration: 40 }), act = createMeetingActor(human, track, { phone: createPhone('smartphone') });
    let last = null, most = 0;
    for (let t = 0; t < 30; t += 1 / HZ) {
      act(t);
      human.root.updateMatrixWorld(true);
      human.bones.head.getWorldQuaternion(turned);
      if (last) {
        const speed = last.angleTo(turned) * HZ * 180 / Math.PI;
        assert.ok(speed < 100, `the head of ${seed} turns at ${speed.toFixed(0)} degrees a second at ${t.toFixed(1)} s`);
        most = Math.max(most, speed);
      }
      last = turned.clone();
    }
    assert.ok(most > 20, `${seed} never looks up`);
  }
});

test('sixty people in a queue and sixty in a corridor never touch', options, async () => {
  const humans = await figures(4);
  for (const human of humans) human.setPose({ surfaceY: 0, root: { x: 0, z: 0, yaw: 0 } });
  const looks = humans.slice(0, 2).map(human => describeWalker(human, measureOutline(human)));
  const crowd = more => Array.from({ length: 60 }, (_, i) => ({ ...looks[i % 2], seed: 10 + i, ...more(i) }));
  const plans = {
    corridor: planPassing({ people: crowd(i => ({ from: i * 7 % 3 ? 'start' : 'end', enter: 2 * i })), path: [{ x: 0, z: 0 }, { x: 0, z: 14 }], width: 1.5, duration: 120 }),
    queue: planQueue({ people: crowd(i => i > 39 && { arrive: 4 * (i - 39) }), path: [{ x: 0, z: 0 }, { x: 0, z: -9 }, { x: 1.6, z: -9 }, { x: 1.6, z: 0 }, { x: 3.2, z: 0 }, { x: 3.2, z: -20 }], exit: [{ x: -1.2, z: .2 }, { x: -6, z: -1 }], entrance: [{ x: 6, z: -22 }, { x: 3.2, z: -21 }], service: 5, duration: 120 }),
  };
  for (const [name, plan] of Object.entries(plans)) {
    // The moment at which each two come closest, over the middle between their
    // feet and with the weight on the foot it is on, and the closest on figures.
    const drawn = new Map();
    for (const place of [outlineAt, swayingAt]) {
      const closest = new Map();
      for (let k = 0; k < plan.duration / TICK; k++) for (let i = 0; i < 60; i++) for (let j = 0; j < i; j++) {
        const a = place(plan.people[i], k), b = a && place(plan.people[j], k);
        if (!b || Math.hypot(a.x - b.x, a.z - b.z) > 1.2) continue;
        const gap = outlineGap(a, b, closest.get(60 * i + j)?.gap);
        if (gap < (closest.get(60 * i + j)?.gap ?? Infinity)) closest.set(60 * i + j, { gap, k, i, j });
      }
      const list = [...closest.values()].sort((a, b) => a.gap - b.gap);
      assert.ok(list.length > 50, `only ${list.length} pairs of the ${name} come close`);
      if (place === outlineAt) assert.ok(list[0].gap > 0, `${list[0].i} and ${list[0].j} of the ${name} touch at ${list[0].k * TICK} s`);
      for (const pair of list.slice(0, 5)) drawn.set([pair.i, pair.j, pair.k].join(), pair);
    }
    for (const { k, i, j } of drawn.values()) {
      const pair = [humans[i % 2], humans[2 + j % 2]];
      [i, j].forEach((n, m) => {
        createMeetingActor(pair[m], plan.people[n], { people: plan.people })(k * TICK);
        pair[m].root.updateMatrixWorld(true);
      });
      assert.ok(!crossingTest(pair[0].lod[0])(pair[1].lod[0]), `${i} and ${j} of the ${name} cross at ${(k * TICK).toFixed(1)} s`);
    }
  }
});

test('a child waits beside a parent and passes a stranger in a corridor', options, async () => {
  const kid = assembleChild(await loadChild(join(bases, 'child_07.glb')), { outfit: 'sweatshirt', level: 'live' }), [parent, stranger] = await figures(2), humans = [parent, kid, stranger];
  for (const human of humans) human.setPose({ surfaceY: 0, root: { x: 0, z: 0, yaw: 0 } });
  const cast = more => humans.map((human, i) => describeWalker(human, measureOutline(human), { seed: 30 + i, ...more[i] }));
  const plans = {
    queue: planQueue({ people: cast([{}, { beside: 0, side: 'left' }, {}]), path: [{ x: 0, z: 0 }, { x: 0, z: -5 }], exit: [{ x: -1.2, z: .2 }, { x: -5, z: -1 }], service: 6, duration: 14 }),
    corridor: planPassing({ people: cast([{}, { from: 'end' }, { enter: 2 }]), path: [{ x: 0, z: 0 }, { x: 0, z: 8 }], width: 1.3, duration: 12 }),
  };
  for (const [name, plan] of Object.entries(plans)) {
    const actors = humans.map((human, i) => createMeetingActor(human, plan.people[i], { people: plan.people, phone: createPhone('smartphone') }));
    for (const other of [0, 2]) {
      const { gap, time } = closestPair({ ...plan, people: [plan.people[1], plan.people[other]] });
      // Those who belong together may brush sleeves.
      assert.ok(gap > (name === 'queue' && !other ? -.03 : 0) && gap < .5, `${gap} m from the child to ${other} in the ${name}`);
      for (const i of [1, other]) {
        actors[i](time);
        humans[i].root.updateMatrixWorld(true);
        const { most, where } = farthest(humans[i].lod[0], placeOutline(plan.people[i].person.outline, trackAt(plan.people[i], time)));
        assert.ok(most < .045, `${where} is ${(100 * most).toFixed(1)} cm outside the outline in the ${name} at ${time} s`);
      }
      assert.ok(!crossingTest(kid.lod[0])(humans[other].lod[0]), `the child and ${other} cross in the ${name} at ${time} s`);
    }
  }
  const [grown, small] = [0, 1].map(i => plans.corridor.people[i].walks[0].plan.gait.stepLength);
  assert.ok(small < .85 * grown, `steps of ${small} m and ${grown} m`);
  kid.dispose();
});

test('prams, wheelchairs and sticks touch nobody, and stay inside the outline of who has them', options, async () => {
  const humans = await figures(4), point = new Vector3();
  for (const human of humans) human.setPose({ surfaceY: 0, root: { x: 0, z: 0, yaw: 0 } });
  const walker = (i, person) => describeWalker(humans[i], measureOutline(humans[i]), person);
  const people = [walker(0, { pushes: 'pram' }), describeRider(humans[1], 'wheelchair'), walker(2, { uses: 'stick' }), walker(3)].map((person, seed) => ({ ...person, seed: 20 + seed }));
  const things = people.map(({ aid, support }) => aid ? createAid(aid) : support && createAid(support.aid, { side: support.hand }));
  const meshes = i => {
    const list = [...humans[i].lod[0]];
    things[i]?.traverse(o => {
      if (!o.isMesh) return;
      if (!o.geometry.index) o.geometry.setIndex([...Array(o.geometry.attributes.position.count).keys()]);
      list.push(o);
    });
    return list;
  };
  const plans = {
    corridor: planPassing({ people: people.map((person, i) => ({ ...person, from: i % 2 ? 'start' : 'end', enter: i })), path: [{ x: 0, z: 0 }, { x: 0, z: 10 }], width: 1.6, duration: 20 }),
    queue: planQueue({ people: people.toReversed(), path: [{ x: 0, z: 0 }, { x: 0, z: -8 }], exit: [{ x: -1.4, z: .2 }, { x: -6, z: -1 }], service: 4, duration: 30 }),
  };
  for (const [name, plan] of Object.entries(plans)) {
    const who = plan.people.map(({ person }) => person.seed - 20), actors = plan.people.map((track, n) => createMeetingActor(humans[who[n]], track, { people: plan.people }));
    const put = (n, other, t) => {
      const i = who[n], { thing, aids } = actors[n](t);
      if (things[i]) moveAid(things[i], thing ?? aids.left ?? aids.right);
      humans[i].root.updateMatrixWorld(true);
      things[i]?.updateMatrixWorld(true);
      // Elbows that push the rims come in only for somebody close by.
      const place = track => placeOutline(track.person.outline, trackAt(track, t)), { person: { outline: { elbows = [] } } } = plan.people[n], { x, z, yaw } = trackAt(plan.people[n], t), wide = placeBars(elbows, x, z, yaw);
      const parts = place(plan.people[n]).concat(outlineGap(wide, place(plan.people[other])) > .05 ? wide : []);
      for (const mesh of meshes(i)) for (let k = 0; k < mesh.geometry.attributes.position.count; k += 11) {
        mesh.localToWorld(mesh.getVertexPosition(k, point));
        const out = parts.reduce((least, [x, z, u, w, r]) => {
          const a = u - x, b = w - z, along = a * a + b * b, s = along ? Math.min(1, Math.max(0, ((point.x - x) * a + (point.z - z) * b) / along)) : 0;
          return Math.min(least, Math.hypot(point.x - x - s * a, point.z - z - s * b) - r);
        }, Infinity);
        assert.ok(out < .06, `${mesh.name || mesh.material.name} of ${i} is ${(100 * out).toFixed(1)} cm outside the outline in the ${name} at ${t.toFixed(1)} s`);
      }
    };
    for (let i = 0; i < 4; i++) for (let j = 0; j < i; j++) {
      const { gap, time } = closestPair({ ...plan, people: [plan.people[i], plan.people[j]] });
      if (gap > .4) continue;
      assert.ok(gap > 0, `${who[i]} and ${who[j]} touch in the ${name} at ${time} s`);
      put(i, j, time);
      put(j, i, time);
      assert.ok(!crossingTest(meshes(who[i]))(meshes(who[j])), `${who[i]} and ${who[j]} cross in the ${name} at ${time} s`);
    }
  }
  things.forEach(thing => thing?.userData.dispose());
});
