// Groups in the places where people stop to talk: on open ground, by a wall, at
// a table and next to a door. Which shape they take, how far apart they stand,
// and that somebody can come and go in each.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createGroupActor, describeRider, describeWalker, measureOutline, planGroup, planStanding, sampleGroup, trackAt } from 'parametric-human/solvers';
import { planRide } from '../src/solvers/seated-route.mjs';
import { closest, TICK } from '../src/solvers/track.mjs';
import { everybody, faults, gathering, places, visit, wall } from './support/group-places.mjs';

const { man, woman, chair, pram } = everybody, crowd = (n, more) => Array.from({ length: n }, (_, i) => ({ ...(i % 2 ? man : woman), seed: i + 1, ...more?.[i] }));
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a)), degrees = a => a * 180 / Math.PI;
const middle = list => list.toSorted((a, b) => a - b)[list.length >> 1];

// Somebody else comes and goes for each size, so that wheels, a pram, a stick
// and the tallest and shortest each do.
Object.keys(places).forEach((place, k) => test(`two to eight people meet: ${place}`, () => {
  for (let n = 2; n <= 8; n++) {
    const { names, options } = gathering(place, n, { turn: (2 * n + k) % 8 }), plan = planGroup(options);
    assert.deepEqual(faults(plan, options), [], names.join(', '));
    assert.ok(plan.people.some(({ joined }) => joined > 0) && plan.people[0].left > 0, 'nobody comes or goes');
  }
}));

test('a group without a shape stands in a circle where there is room, and keeps to a named one', () => {
  for (let n = 2; n <= 8; n++) {
    const people = crowd(n), open = planGroup({ people, duration: 5, seed: n }), named = planGroup({ people, duration: 5, seed: n, shape: 'circle' });
    assert.equal(open.shape, n === 2 ? 'facing' : 'circle');
    for (let i = 0; i < n; i++) assert.deepEqual(trackAt(open.people[i], 1), trackAt(named.people[i], 1));
    const far = planGroup({ people, duration: 5, seed: n, obstacles: [wall(-5)] });
    assert.equal(far.shape, open.shape, 'a wall five metres away changes the shape');
  }
  // There is no room for this one, and they take it all the same.
  const half = planGroup({ people: crowd(4), shape: 'half', facing: 90, duration: 5, obstacles: [wall(-.7), { from: { x: -4, z: .5 }, to: { x: 4, z: .5 } }] });
  assert.deepEqual([half.shape, half.facing], ['half', 90]);
});

// A corridor with walls on both sides, and a way along one of them that stays free.
const corridor = wide => [wall(-wide / 2), { from: { x: -4, z: wide / 2 }, to: { x: 4, z: wide / 2 } }];
test('where a circle does not fit, the group opens out', () => {
  const shapes = (n, obstacles, more) => [1, 2, 3, 4, 5, 6].map(seed => planGroup({ people: crowd(n), obstacles, duration: 4, seed, ...more }).shape);
  const count = (list, name) => list.filter(shape => shape === name).length;
  assert.equal(count(shapes(4, corridor(3.6)), 'circle'), 6, 'four have room in 3.6 m');
  assert.ok(count(shapes(4, corridor(1.2)), 'half') >= 4, `four in a narrow corridor: ${shapes(4, corridor(1.2))}`);
  const lane = { clear: [{ from: { x: -4, z: .55 }, to: { x: 4, z: .55 }, wide: .8 }] };
  assert.ok(count(shapes(3, corridor(2), lane), 'corner') >= 4, `three beside a way: ${shapes(3, corridor(2), lane)}`);
  // Those who stand closer still fit into a circle.
  const near = shapes(4, corridor(2), { ...lane, relation: 'close', noise: 78 }), far = shapes(4, corridor(2), { ...lane, relation: 'strangers' });
  assert.ok(count(near, 'circle') > count(far, 'circle'), `close friends in noise: ${near}. Strangers in quiet: ${far}`);
});

test('a circle has people on all sides, also in a narrow room', () => {
  for (let seed = 1; seed <= 6; seed++) {
    const plan = planGroup({ people: crowd(4), obstacles: corridor(2), clear: [{ from: { x: -4, z: .55 }, to: { x: 4, z: .55 }, wide: .8 }], relation: 'close', noise: 78, duration: 4, seed });
    const turned = plan.people.map(track => wrap(trackAt(track, 1).yaw)).sort((a, b) => a - b), widest = Math.max(...turned.map((yaw, i) => i ? yaw - turned[i - 1] : yaw - turned.at(-1) + 2 * Math.PI));
    if (plan.shape === 'circle') assert.ok(degrees(widest) < 200, `seed ${seed}: nobody faces ${degrees(widest).toFixed(0)}° of a circle`);
  }
});

test('people stand as far apart as they like, within what was measured', () => {
  const usually = (n, options, own = {}, pick = list => Math.min(...list)) => middle([1, 2, 3, 4, 5, 6, 7, 8].flatMap(seed => {
    const { people } = planGroup({ people: crowd(n, own).map((p, i) => ({ ...p, seed: 10 * seed + i })), duration: 2, seed, ...options }), [first, ...others] = people.map(track => trackAt(track, 0));
    return pick(others.map(p => Math.hypot(p.x - first.x, p.z - first.z)));
  }));
  for (const distance of [.7, .9, 1.1, 1.4]) assert.ok(Math.abs(usually(2, { distance }) - distance) < .08, `two who like ${distance} m stand ${usually(2, { distance }).toFixed(2)} m apart`);
  // Close friends to strangers: between the near edge of personal distance and the far end of what country averages reach.
  for (const n of [2, 4]) {
    const list = ['close', 'friends', 'acquaintances', 'strangers'].map(relation => usually(n, { relation }));
    assert.ok(list.every((d, i) => d > .46 && d < 1.4 && !(d <= list[i - 1])), `${list.map(d => d.toFixed(2))} m`);
  }
  // One who likes more room, and one who likes less.
  const all = list => list.reduce((a, b) => a + b) / list.length, [near, usual, roomy] = [{ distance: .7 }, {}, { distance: 1.4 }].map(own => usually(4, {}, { 0: own }, all));
  assert.ok(roomy > usual + .08 && near < usual - .08, `${near.toFixed(2)}, ${usual.toFixed(2)} and ${roomy.toFixed(2)} m`);
  for (const distance of [.3, 2, NaN]) {
    assert.throws(() => planGroup({ people: crowd(2), distance }), /distance of 0.5 to 1.4 m/);
    assert.throws(() => planGroup({ people: crowd(2, { 1: { distance } }) }), /distance of 0.5 to 1.4 m/);
  }
});

test('two turn towards each other as their shape says', () => {
  for (const [shape, least, most] of [['facing', 110, 180], ['corner', 60, 120], ['side', 0, 60]]) for (let seed = 1; seed <= 8; seed++) {
    const [a, b] = planGroup({ people: crowd(2), shape, duration: 2, seed }).people.map(track => trackAt(track, 0).yaw), angle = Math.abs(degrees(wrap(a - b)));
    assert.ok(angle >= least && angle <= most, `${angle.toFixed(0)} degrees between two in ${shape} (seed ${seed})`);
  }
});

test('others get through the door while people come, stand and go', () => {
  for (const turn of [1, 3, 6]) {
    const ats = [3, 10, 17, 25], walk = (at, k) => ({ person: { ...(k % 2 ? man : woman), seed: 40 + k }, at, from: k % 2 ? { x: 1, z: 5 } : { x: 3, z: -4 }, to: k % 2 ? { x: 3, z: -3 } : { x: 1.5, z: 3.4 } });
    const { names, options } = gathering('doorway', 5, { turn }), plan = planGroup({ ...options, passers: ats.map(walk) });
    assert.deepEqual(plan.late.filter(({ why }) => why !== 'room'), [], names.join(', '));
    plan.people.slice(5).forEach(({ until }, k) => assert.ok(until - ats[k] < 15, `one who passes at ${ats[k]} s is through ${(until - ats[k]).toFixed(0)} s later`));
    plan.people.forEach((track, i) => assert.ok(closest(track, plan.people.slice(0, i), 0, options.duration / TICK).gap > -.005, `${i} touches somebody`));
  }
});

test('whoever waits for room waits on the side of the group, not across the way to the door', () => {
  const { options } = gathering('doorway', 5, { turn: 5 }), { people } = planGroup(options), { moves } = people[3], [first, next] = moves.filter(({ why }) => why === 'join');
  assert.ok(next.at > first.until + 1, 'nobody waits');
  for (let t = first.until; t < next.at; t += .5) assert.ok(people.every(track => t < track.from || trackAt(track, t).x < 0), `somebody stands across the way at ${t.toFixed(1)} s`);
});

test('the others look at a newcomer before they step aside', () => {
  let steps = 0;
  for (const place of ['open', 'doorway']) for (let seed = 1; seed <= 6; seed++) {
    const people = crowd(4, { 3: { arrive: 6, from: { x: -4, z: 2 } } }), plan = planGroup({ ...places[place], people, duration: 24, seed });
    const firsts = plan.people.slice(0, 3).map((track, i) => ({ i, at: track.moves.find(({ why }) => why === 'join')?.at ?? Infinity })).sort((a, b) => a.at - b.at);
    for (const { i, at } of firsts) if (at < Infinity) {
      steps++;
      const looks = plan.glances[i].filter(g => g.to === 3 && g.at < at);
      assert.ok(looks.length && looks.at(-1).at <= at, `person ${i} steps aside at ${at.toFixed(1)} s without a look (${place}, seed ${seed})`);
    }
    // Somebody who has them in view nods, if anybody does.
    const nods = plan.responses.flatMap((list, i) => list.filter(({ kind, to }) => kind === 'notice' && to === 3).map(({ at }) => ({ i, at })));
    assert.equal(nods.length, 1);
    assert.ok(nods[0].at < firsts[0].at, `the nod comes at ${nods[0].at.toFixed(1)} s, the first step at ${firsts[0].at.toFixed(1)} s`);
    const away = [0, 1, 2].map(i => { const a = trackAt(plan.people[i], nods[0].at), b = trackAt(plan.people[3], nods[0].at); return degrees(Math.abs(wrap(Math.atan2(b.x - a.x, a.z - b.z) - a.yaw))); });
    assert.ok(away[nods[0].i] < 115 || Math.min(...away) > 85, `person ${nods[0].i} nods to somebody ${away[nods[0].i].toFixed(0)}° behind them, the others see them at ${away.map(a => a.toFixed(0))}`);
  }
  assert.ok(steps > 12, `only ${steps} step aside`);
});

test('a group that found its own shape is the same at every second in any order', () => {
  const { options } = gathering('doorway', 4, { turn: 7 }), times = Array.from({ length: 60 }, (_, k) => .6 * k), read = (plan, t) => options.people.map((_, i) => sampleGroup(plan, i, t));
  const one = planGroup(options), other = planGroup(options), forward = times.map(t => read(one, t));
  assert.notEqual(one.shape, 'circle');
  for (const k of times.map((_, k) => 37 * k % 60)) assert.deepEqual(read(other, times[k]), forward[k]);
});

test('a wheelchair slows down for a sharp corner on its way', () => {
  const way = { startPos: { x: 0, z: 0 }, waypoints: [{ x: 0, z: 2 }, { x: .3, z: 1.8 }], targetPos: { x: .3, z: -1 }, speed: 1 };
  const fastest = plan => {
    let most = 0;
    for (let t = 0, last = plan.sample(0); t < plan.duration; t += .05) {
      const now = plan.sample(t);
      most = Math.max(most, Math.abs(wrap(now.yaw - last.yaw)) / .05);
      last = now;
    }
    return most;
  };
  const quick = planRide(way), calm = planRide({ ...way, swing: 1.6 });
  assert.ok(fastest(quick) > 4, 'the corner is not sharp');
  assert.ok(fastest(calm) < 2, `it turns by ${degrees(fastest(calm)).toFixed(0)} degrees a second`);
  assert.deepEqual(calm.targetPos, quick.targetPos);
  // Nothing changes on a straight way.
  assert.equal(planRide({ ...way, waypoints: [], swing: 1.6 }).duration, planRide({ ...way, waypoints: [] }).duration);
});

test('looks go from one to the other without a leap, also on the way in and out', () => {
  for (const place of Object.keys(places)) for (const turn of [1, 2, 5]) {
    const { names, options } = gathering(place, 4, { turn }), plan = planGroup(options);
    names.forEach((name, i) => {
      for (let t = 0, last = null; t < options.duration; t += .02) {
        const now = sampleGroup(plan, i, t);
        if (now && last) for (const [part, most] of [['head', 450], ['trunk', 150], ['bow', 50]]) {
          const [a, b] = [now, last].map(state => [state[part]].flat()), speed = Math.max(...a.map((x, k) => Math.abs(x - b[k]))) / .02;
          assert.ok(speed < most, `the ${part} of ${name} turns by ${speed.toFixed(0)} degrees a second at ${t.toFixed(2)} s (${place}, ${names})`);
        }
        last = now;
      }
    });
  }
});

const bases = process.env.HUMAN_BASES, joints = ['pelvis', 'head', 'foot_l', 'foot_r', 'hand_l', 'hand_r'];
for (const sex of ['female', 'male']) test(`figures come and go without sliding feet or jumps: ${sex}`, { skip: !bases && 'HUMAN_BASES is not set' }, async () => {
  const base = await loadHuman(`${bases}/${sex}_base.glb`), [tall, short] = ['tall', 'short'].map(stature => assembleHuman(base, { stature, wardrobe: ['basic_top', 'jeans', 'court_sneaker'], level: 'live' }));
  const rest = human => (human.setPose({ surfaceY: 0, root: { x: 0, z: 0, yaw: 0 } }), human.root.updateMatrixWorld(true), measureOutline(human)), outlines = new Map([tall, short].map(human => [human, rest(human)]));
  // The sole under each heel and ball, as points that go with the bones.
  const soles = new Map([tall, short].map(human => [human, ['l', 'r'].flatMap(side => [['foot_', -.045], ['ball_', 0]].map(([name, back]) => {
    const bone = human.bones[name + side], p = bone.getWorldPosition(new Vector3());
    return [bone, bone.worldToLocal(new Vector3(p.x, 0, p.z + back))];
  }))]));
  const kinds = { tall: [tall], short: [short], stick: [short, { uses: 'stick' }], pram: [tall, { pushes: 'pram' }], chair: [short, null] };
  const describe = (name, seed) => {
    const [human, person] = kinds[name];
    rest(human);
    return person === null ? { ...describeRider(human, 'wheelchair'), seed } : describeWalker(human, outlines.get(human), { seed, ...person });
  };
  // Who goes, who stays, who comes, who stays.
  const lists = { open: ['stick', 'short', 'pram', 'tall'], wall: ['chair', 'tall', 'stick', 'short'], table: ['tall', 'pram', 'chair', 'short'], doorway: ['short', 'tall', 'stick', 'chair'] };
  for (const [place, names] of Object.entries(lists)) {
    const options = visit(place, names.map((name, i) => describe(name, i + 1)), { seed: 2 }), plan = planGroup(options);
    assert.deepEqual(faults(plan, options), [], place);
    for (const i of [0, 1, 2]) {
      const [human] = kinds[names[i]], { moves, until } = plan.people[i], draw = createGroupActor(human, plan, i, ['tall', 'short'].includes(names[i]) ? { standing: planStanding(human, { seed: i, uses: 0 }) } : {});
      for (const move of moves) for (let t = move.at - .3, last = null; t < Math.min(options.duration, until, move.until + .5); t += .05) {
        draw(t);
        human.root.updateMatrixWorld(true);
        const now = Object.fromEntries(joints.map(name => [name, human.bones[name].getWorldPosition(new Vector3())])), under = soles.get(human).map(([bone, p]) => bone.localToWorld(p.clone()));
        if (last) {
          for (const name of joints) assert.ok(now[name].distanceTo(last.now[name]) < .28, `${name} of ${names[i]} jumps by ${now[name].distanceTo(last.now[name]).toFixed(2)} m, ${place}, ${t.toFixed(2)} s`);
          // A heel or a ball is on the floor at any moment and stays where it is.
          const slid = Math.min(...under.map((p, k) => Math.hypot(p.x - last.under[k].x, p.z - last.under[k].z)));
          if (names[i] !== 'chair') assert.ok(slid < .004, `both feet of ${names[i]} slide by ${(1000 * slid).toFixed(1)} mm, ${place}, ${t.toFixed(2)} s`);
        }
        last = { now, under };
      }
    }
  }
  tall.dispose();
  short.dispose();
});
