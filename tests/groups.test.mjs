// People who stand and talk, from their plan alone and as figures.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { bakePerson, createCrowd, followTrack, standClip, walkClip } from 'parametric-human/crowd';
import { createGroupActor, describeWalker, measureOutline, planConversation, planGroup, planStanding, sampleGroup, trackAt } from 'parametric-human/solvers';
import { planShifts } from '../src/solvers/group-attention.mjs';
import { outOf } from '../src/solvers/group-shape.mjs';
import { pads } from '../src/solvers/hand-pads.mjs';
import { closest, outlineAt, TICK } from '../src/solvers/track.mjs';
import { loadHuman } from 'parametric-human/node';
import { passersby } from './support/passersby.mjs';
import { outside } from './support/pocket-fingers.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const { man, woman, chair, pram } = passersby;
const smaller = (o, k) => JSON.parse(JSON.stringify(o), (key, v) => typeof v === 'number' ? v * k : v);
const child = { ...woman, outline: smaller(woman.outline, .72), legLength: .72 * woman.legLength, speed: 1.1 };
const cast = list => list.map((person, i) => ({ ...person, seed: i + 1 }));
const comes = (person, at, x, z) => ({ ...person, arrive: at, from: { x, z } }), goes = (person, at, x, z) => ({ ...person, leave: at, to: { x, z } });
const up = new Vector3(0, 1, 0);
const wall = z => ({ from: { x: 4, z }, to: { x: -4, z } });
const places = {
  'on open ground': { people: [goes(man, 30, 5, -2), woman, child, comes(chair, 10, -4, 2)] },
  'beside a wall': { people: [woman, goes(man, 30, 4, 2), woman, comes(man, 10, -4, 1)], obstacles: [wall(-.75)] },
  'at a table': { people: [woman, man, goes(woman, 30, 4, 3), comes(man, 10, -4, 1)], obstacles: [{ x: 0, z: 0, radius: .35, table: true }] },
  'near a doorway': { people: [man, goes(woman, 30, -4, 1.5), woman, comes(man, 10, 4, 1.2)], middle: { x: -.9, z: -.6 }, obstacles: [{ from: { x: -.5, z: -1.4 }, to: { x: -4, z: -1.4 } }, { from: { x: 4, z: -1.4 }, to: { x: .5, z: -1.4 } }], clear: [{ from: { x: 0, z: -2.5 }, to: { x: 0, z: 2.5 }, wide: .9 }],
    passers: [{ person: man, at: 20, from: { x: 0, z: 2.6 }, to: { x: 0, z: -2.7 } }] },
  'with a pram': { people: [pram, woman, comes(man, 10, 4, 1)] },
  'eight of them': { people: [woman, man, woman, man, child, chair, woman, comes(man, 10, 5, 1)], seed: 1 },
};
const angle = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))) * 180 / Math.PI;

for (const [place, options] of Object.entries(places)) test(`people talk ${place}, somebody comes and somebody goes`, () => {
  const plan = planGroup({ seed: 3, ...options, people: cast(options.people), duration: 45 }), { people } = plan, end = 45 / TICK;
  assert.deepEqual(plan.late.filter(({ why }) => why !== 'room'), [], 'somebody never found the way');
  people.forEach((track, i) => {
    const { gap, time } = closest(track, people.slice(0, i), 0, end);
    assert.ok(gap > -.005, `person ${i} is ${(-1000 * gap).toFixed(0)} mm inside another at ${time} s`);
  });
  for (let k = 0; k < end; k += 5) people.forEach((track, i) => {
    for (const [x1, z1, x2, z2, r] of outlineAt(track, k) ?? []) for (const { from, to, radius } of options.obstacles ?? []) for (const [x, z] of [[x1, z1], [x2, z2]]) {
      const inside = radius ? r - Math.hypot(x, z) + radius : x < Math.min(from.x, to.x) || x > Math.max(from.x, to.x) ? 0 : r - (z - from.z);
      if (!radius) assert.ok(inside < .02, `person ${i} is ${inside} m inside a wall at ${k * TICK} s`);
    }
  });
  // Whoever is there sees the speaker past the others.
  for (let t = 1; t < 45; t += 1.7) {
    const there = plan.present(t).map(i => [i, { ...trackAt(people[i], t), high: people[i].person.outline.head.high }]), speaker = plan.turns.findLast(({ at, until }) => at <= t && t < until)?.speaker, said = there.find(([i]) => i === speaker)?.[1];
    if (said) for (const [i, own] of there) if (i !== speaker && !people[i].moves.some(m => m.at - .1 < t && t < m.until + .1)) {
      assert.ok(angle(Math.atan2(own.x - said.x, said.z - own.z), own.yaw) < 115, `person ${i} has the speaker behind them at ${t} s`);
      for (const [j, other] of there) if (j !== i && j !== speaker && other.high > .9 * Math.min(own.high, said.high)) {
        const l = Math.hypot(said.x - own.x, said.z - own.z), u = ((other.x - own.x) * (said.x - own.x) + (other.z - own.z) * (said.z - own.z)) / (l * l), off = Math.abs((other.x - own.x) * (said.z - own.z) - (other.z - own.z) * (said.x - own.x)) / l;
        assert.ok(u < 0 || u > 1 || off > .08, `person ${j} hides the speaker from ${i} at ${t} s`);
      }
    }
  }
});

test('a wheelchair user and a child stand in the ring like everybody else', () => {
  for (let seed = 1; seed <= 8; seed++) {
    const plan = planGroup({ people: cast([man, woman, chair, child, man]), duration: 5, seed }), at = plan.people.map(p => trackAt(p, 1));
    const middle = ['x', 'z'].map(k => at.reduce((sum, p) => sum + p[k], 0) / 5), away = plan.people.map((_, i) => {
      const { head } = plan.people[i].person.outline, { x, z, yaw } = at[i];
      return Math.hypot(x - (head.z ?? 0) * Math.sin(yaw) - middle[0], z + (head.z ?? 0) * Math.cos(yaw) - middle[1]);
    });
    const usual = (away[0] + away[1] + away[4]) / 3;
    for (const i of [2, 3]) assert.ok(away[i] < usual + .2, `${i === 2 ? 'the wheelchair user' : 'the child'} of ${seed} is ${(away[i] - usual).toFixed(2)} m outside`);
  }
});

test('a wheelchair comes to rest once, facing the group', () => {
  for (let seed = 1; seed < 7; seed++) {
    const { moves, walks: [, { plan }] } = planGroup({ people: cast([man, woman, man, comes(chair, 4, -3.5, -2.2)]), duration: 16, seed }).people[3], stops = plan.sample(plan.arrival.start).yaw;
    assert.equal(moves.length, 1);
    assert.ok(Math.abs(plan.targetYaw - stops) % (2 * Math.PI) < .02, `it turns on the spot by ${((plan.targetYaw - stops) * 180 / Math.PI).toFixed(0)} degrees after it has come`);
  }
});

test('neighbours leave each other room, and less of it in noise', () => {
  const apart = options => {
    const gaps = [];
    for (let seed = 1; seed <= 6; seed++) {
      const { people } = planGroup({ people: cast([man, woman, man, woman]), duration: 3, seed, ...options }), at = people.map(track => trackAt(track, 0));
      // The two nearest of each.
      for (const p of at) gaps.push(...at.filter(o => o !== p).map(o => Math.hypot(p.x - o.x, p.z - o.z)).sort((a, b) => a - b).slice(0, 2));
    }
    return gaps.sort((a, b) => a - b)[gaps.length >> 1];
  };
  const calm = apart(), loud = apart({ noise: 75 });
  assert.ok(calm > .9 && calm < 1.25, `friends in a quiet room stand ${calm.toFixed(2)} m apart`);
  assert.ok(loud < calm - .1, `${loud.toFixed(2)} m in noise and ${calm.toFixed(2)} m without`);
});

test('people who stand bend to somebody who sits and leave them a wider gap', () => {
  const beside = [], others = [];
  for (let seed = 1; seed <= 8; seed++) {
    const seated = { ...chair, outline: { ...chair.outline, head: { high: 1.3 } } }, plan = planGroup({ people: cast([man, seated, woman, man, woman]), turns: [{ speaker: 1, at: 1, until: 9 }], duration: 10, seed });
    const bows = [0, 2, 3, 4].map(i => Math.max(...[2, 3, 4, 5, 6, 7, 8].map(t => sampleGroup(plan, i, t).bow)));
    assert.ok(Math.min(...bows) > 2, `they bend by ${bows.map(b => b.toFixed(1))} degrees (seed ${seed})`);
    const at = plan.people.map(track => trackAt(track, 0)), middle = { x: at.reduce((sum, p) => sum + p.x, 0) / 5, z: at.reduce((sum, p) => sum + p.z, 0) / 5 };
    const order = at.map(({ x, z }, i) => ({ i, angle: Math.atan2(x - middle.x, z - middle.z) })).sort((a, b) => a.angle - b.angle);
    order.forEach(({ i, angle }, k) => {
      const next = order[(k + 1) % 5], gap = (next.angle - angle + 2 * Math.PI) % (2 * Math.PI) * 180 / Math.PI;
      (i === 1 || next.i === 1 ? beside : others).push(gap);
    });
  }
  const mean = list => list.reduce((a, b) => a + b, 0) / list.length;
  assert.ok(mean(beside) > mean(others) + 2, `gaps of ${mean(beside).toFixed(0)} degrees beside the chair and ${mean(others).toFixed(0)} elsewhere`);
});

test('feet do not stand parallel, and stay out after a small step', () => {
  const { people } = planGroup({ people: cast([man, woman, man, comes(woman, 4, -4, -1)]), duration: 14, seed: 2 });
  assert.ok(people.some(({ walks }) => walks.length > 1 && walks[0].plan.distance < .01), 'nobody makes a step');
  for (const { walks, person } of people) for (const { plan: { feet, targetYaw } } of walks) for (const [side, sign] of [['left', 1], ['right', -1]]) {
    const out = sign * (targetYaw - feet[side].yaw) * 180 / Math.PI;
    assert.ok(Math.abs(out - person.toes[side]) < .01, `the ${side} foot points out by ${out.toFixed(1)} degrees instead of ${person.toes[side].toFixed(1)}`);
  }
});

test('room is made by the time somebody arrives', () => {
  const waits = [];
  for (let seed = 1; seed <= 12; seed++) {
    const { people } = planGroup({ people: [woman, man, woman, { ...man, arrive: 6, from: { x: -3.5, z: -2.2 } }].map((person, i) => ({ ...person, seed: 10 * seed + i })), duration: 30, seed });
    const there = people[3].moves[0].until, last = Math.max(...people.slice(0, 3).flatMap(({ moves }) => moves.map(({ until }) => until)));
    if (last > 0) waits.push(last - there);
  }
  waits.sort((a, b) => a - b);
  assert.ok(waits.length > 5 && waits[waits.length >> 1] < .5, `half of the groups still step ${waits[waits.length >> 1]} s after somebody came`);
});

test('whoever makes room steps aside in small steps', () => {
  let most = 0, moves = 0;
  for (let seed = 1; seed < 9; seed++) for (const { walks, moves: [move] } of planGroup({ people: cast([man, woman, man, comes(woman, 4, -4, -1)]), duration: 14, seed }).people.slice(0, 3)) {
    if (move?.why !== 'join') continue;
    moves++;
    for (const { plan } of walks.slice(1)) for (const { to, support: { position, yaw } } of plan.steps) most = Math.max(most, Math.abs((to.position.x - position.x) * Math.cos(yaw) + (to.position.z - position.z) * Math.sin(yaw)));
  }
  assert.ok(moves > 8, `only ${moves} make room`);
  assert.ok(most < .5, `the feet stand ${most.toFixed(2)} m apart`);
});

// Steps on the spot after somebody has got there read as a shuffle.
test('whoever makes room turns on the way and not afterwards', () => {
  const extra = [];
  let moves = 0;
  for (let seed = 1; seed < 17; seed++) for (const { walks } of planGroup({ people: cast([man, woman, man, comes(woman, 4, -4, -1)]), duration: 14, seed }).people.slice(0, 3)) for (const { plan } of walks.slice(1)) {
    if (angle(plan.targetYaw, plan.steps[0].from.yaw) > 35) continue;
    moves++;
    if (plan.steps.some(({ kind }) => kind === 'pivot')) extra.push(plan.steps.length);
  }
  assert.ok(moves > 8, `only ${moves} make room`);
  assert.deepEqual(extra, [], 'steps on the spot at the end');
});

// Feet that move without a reason read as a shuffle.
test('whoever has a place stands still until somebody comes or goes', () => {
  for (let seed = 1; seed < 9; seed++) {
    const { people } = planGroup({ people: cast([man, woman, goes(man, 26, 4, 3), woman, comes(woman, 8, -4, -1)]), duration: 60, seed });
    people.forEach(({ moves }, i) => {
      const times = why => moves.filter(m => m.why === why), [joins, closes] = ['join', 'close'].map(times);
      assert.ok(joins.length < 2 && closes.length < 2 && joins.every(m => m.until < 20) && closes.every(m => m.at > 23) && joins.length + closes.length + times('leave').length === moves.length,
        `person ${i} moves at ${moves.map(({ at, why }) => at.toFixed(1) + ' to ' + why)} s (seed ${seed})`);
    });
    // On the way they put one foot down after the other without a rest.
    for (const { walks, moves } of people) walks.slice(-moves.length).forEach(({ plan: { steps } }) => steps.slice(1).forEach((step, k) => assert.ok(step.start - steps[k].end < .3, `${(step.start - steps[k].end).toFixed(2)} s between two steps`)));
  }
});

test('eight people keep to one ring, so that they see each other', () => {
  let spread = 0;
  for (let seed = 1; seed <= 10; seed++) {
    const at = planGroup({ people: cast([man, woman, man, woman, man, woman, man, woman]), duration: 3, seed }).people.map(p => trackAt(p, 1)), [x, z] = ['x', 'z'].map(k => at.reduce((sum, p) => sum + p[k], 0) / 8), away = at.map(p => Math.hypot(p.x - x, p.z - z));
    spread += (Math.max(...away) - Math.min(...away)) / 10;
  }
  assert.ok(spread < .16, `some stand ${spread.toFixed(2)} m further out than others`);
});

test('nobody is sent behind a wall', () => {
  const [x, z] = outOf(wall(-1), { x: 0, z: -1.5 }, .4);
  assert.ok(Math.abs(x) < 1e-9 && Math.abs(-1.5 + z + .6) < 1e-9, `moved to ${-1.5 + z} instead of -0.6`);
});

test('listeners turn to the next speaker one after the other, eyes first', () => {
  const early = [], spread = [];
  for (let seed = 1; seed <= 12; seed++) {
    const turns = [{ speaker: 0, at: 1, until: 6 }, { speaker: 1, at: 6.1, until: 12 }], plan = planGroup({ people: cast([man, woman, man, woman, man]), turns, duration: 14, seed });
    const set = [2, 3, 4].map(i => plan.glances[i].find(({ to, at }) => to === 1 && at > 4.5 && at < 8)?.at).filter(Boolean);
    early.push(...set.map(at => at < 6));
    if (set.length > 1) spread.push(Math.max(...set) - Math.min(...set));
    for (const i of [2, 3, 4]) for (let t = 5; t < 8; t += .05) {
      const { eyes, head, trunk } = sampleGroup(plan, i, t);
      assert.ok(Math.abs(head[0]) <= Math.abs(eyes[0]) + 60 && Math.abs(trunk) <= Math.abs(head[0]) + 12, `the trunk of ${i} leads at ${t} s`);
    }
  }
  const share = early.filter(Boolean).length / early.length;
  assert.ok(share > .4 && share < .8, `${share} of the listeners look over before the turn ends`);
  assert.ok(spread.reduce((a, b) => a + b) / spread.length > .25, 'everybody turns at once');
});

test('two talk aside while the others carry on', () => {
  const people = cast([woman, man, woman, man, woman]), plan = planGroup({ people, duration: 40, turns: [{ speaker: 0, at: 1, until: 30 }, { speaker: 2, addressee: 3, at: 8, until: 12, aside: true }, { speaker: 3, addressee: 2, at: 12.3, until: 16, aside: true }] });
  assert.deepEqual(plan.asides, [{ at: 8, until: 16, who: [2, 3] }]);
  const share = (who, whom, from, until) => { let n = 0, all = 0; for (let t = from; t < until; t += .2) for (const i of who) (all++, n += whom.includes(sampleGroup(plan, i, t).looksAt)); return n / all; };
  assert.ok(share([2, 3], [2, 3], 9, 16) > .6, 'the two look at each other');
  assert.ok(share([1, 4], [0], 9, 16) > .5, 'the others listen to the speaker');
  assert.ok(share([2, 3], [0], 18, 29) > .5, 'the two come back to the speaker');
  const feet = t => trackAt(plan.people[2], t).yaw;
  assert.ok(Math.abs(feet(14) - feet(7)) < .01, 'the feet stay with the group');
  const { speaks, addressed } = sampleGroup(plan, 2, 10);
  assert.ok(speaks && sampleGroup(plan, 0, 10).speaks && !addressed && sampleGroup(plan, 3, 10).addressed && sampleGroup(plan, 1, 10).addressed);
  assert.throws(() => planGroup({ people, turns: [{ speaker: 0, at: 1, until: 3, aside: true }] }), /addressee/);
});

test('a change of posture sometimes spreads, never to everybody', () => {
  const all = [0, 1, 2, 3, 4], turns = Array.from({ length: 200 }, (_, k) => ({ speaker: k % 5, at: 25 * k, until: 25 * k + 20 }));
  const shifts = planShifts(turns, { count: 5, present: () => all, duration: 5000, seed: 1 });
  const together = turns.map(({ at }) => shifts.filter(list => list.some(s => s.at > at - 1 && s.at < at + 20)).length);
  assert.ok(Math.max(...together) < 4, `${Math.max(...together)} of five change at one turn`);
  assert.ok(together.filter(n => n === 1).length > 10 && together.filter(n => n > 1).length > 10, `the numbers that change at a turn: ${together.join(' ')}`);
});

test('a laugh goes round, and nobody joins in at once', () => {
  const list = [];
  for (let seed = 0; seed < 12; seed++) {
    const { laughs } = planGroup({ people: cast([man, woman, man, woman]), turns: [{ speaker: 2, at: 1, until: 5 }], laughs: [{ by: 2, at: 5, until: 7 }], duration: 12, seed });
    assert.equal(laughs[2][0].at, 5);
    const others = [0, 1, 3].map(i => laughs[i][0]).sort((a, b) => a.at - b.at);
    assert.ok(others[0].at > 5.15 && others[2].at < 6 && others[2].at - others[0].at > .02, `they join at ${others.map(({ at }) => at)}`);
    list.push(...others.map(({ share }) => share));
  }
  assert.ok(Math.min(...list) < .35 && Math.max(...list) > .7, 'some laugh aloud and some only smile');
  const human = assembleHuman(syntheticHuman());
  human.setPose({ surfaceY: 0 });
  const person = describeWalker(human, measureOutline(human)), plan = planGroup({ people: cast([person, person]), turns: [], laughs: [{ by: 0, at: 2, until: 4 }], duration: 9 }), draw = createGroupActor(human, plan, 1);
  const smile = t => draw(t, { face: { expressions: { expr_smile_duchenne: .1 } } }).pose.morphs.expr_smile_duchenne;
  assert.ok(smile(1) === .1 && smile(3.4) > .25 && smile(8.9) === .1, `${[1, 3.4, 8.9].map(smile)}`);
  human.dispose();
});

test('listeners are no statues', () => {
  const human = assembleHuman(syntheticHuman());
  human.setPose({ surfaceY: 0 });
  // One long speech that nobody else answers.
  const person = describeWalker(human, measureOutline(human)), plan = planGroup({ people: [1, 2, 3].map(seed => ({ ...person, seed })), turns: [{ speaker: 0, at: 0, until: 40 }], duration: 40, seed: 2 });
  for (const i of [1, 2]) {
    const draw = createGroupActor(human, plan, i, { standing: planStanding(human, { seed: i, uses: 0 }) }), chest = [], leans = [];
    for (let t = 2; t < 38; t += .5) {
      const { lean } = draw(t);
      const { x, y, z } = human.bones.spine_03.getWorldPosition(new Vector3()), hips = human.bones.pelvis.getWorldPosition(new Vector3()), { yaw } = trackAt(plan.people[i], t);
      chest.push([x, z]);
      leans.push([lean, Math.atan2(-(x - hips.x) * Math.sin(yaw) + (z - hips.z) * Math.cos(yaw), y - hips.y) * 180 / Math.PI]);
    }
    // In any eight seconds the chest goes somewhere.
    for (let k = 0; k + 16 < chest.length; k += 4) {
      const far = Math.max(...chest.slice(k, k + 16).map(([x, z]) => Math.hypot(x - chest[k][0], z - chest[k][1])));
      assert.ok(far > .008, `person ${i} moves the chest by only ${(1000 * far).toFixed(0)} mm from ${2 + k / 2} s on`);
    }
    // The trunk follows the lean of the plan, under all its sway.
    const mean = k => leans.reduce((sum, l) => sum + l[k], 0) / leans.length, [lean, trunk] = [mean(0), mean(1)], spread = leans.reduce((sum, l) => sum + (l[0] - lean) ** 2, 0), wide = leans.map(l => l[0]).sort((a, b) => a - b);
    const follows = leans.reduce((sum, l) => sum + (l[0] - lean) * (l[1] - trunk), 0) / spread;
    assert.ok(wide.at(-1) - wide[0] > 3 && follows > .2, `person ${i} leans within ${(wide.at(-1) - wide[0]).toFixed(1)} degrees and the trunk follows by ${follows.toFixed(2)}`);
  }
  human.dispose();
});

test('hands go where a gesture has them, on their own half', () => {
  const human = assembleHuman(syntheticHuman());
  human.setPose({ surfaceY: 0 });
  const turns = [{ speaker: 0, at: 1, until: 5 }], words = ['This', 'is', 'how', 'it', 'goes'].map((word, k) => ({ word, start: .7 * k, end: .7 * k + .5, stress: k % 2 ? 0 : 1 }));
  const conversation = { id: 'a', plan: planConversation({ participants: [{ id: 'a', hand: 'r', rate: 40, size: 1.5 }, { id: 'b' }], turns: [{ speaker: 'a', at: 1, words }], seed: 3 }) };
  const person = describeWalker(human, measureOutline(human)), plan = planGroup({ people: [1, 2].map(seed => ({ ...person, seed })), turns, relation: 'close', duration: 8, seed: 1 });
  const draw = createGroupActor(human, plan, 0, { conversation, standing: planStanding(human, { seed: 2, uses: ['clasp'] }) });
  let full = 0, exact = 0;
  for (let t = 1; t < 5; t += .1) for (const [name, { position, frame, weight = 1 }] of Object.entries(draw(t).pose.hands ?? {})) if (weight > .99) {
    const goal = new Vector3(...position).applyMatrix4(human.bones[frame].matrixWorld), off = human.bones[name].getWorldPosition(new Vector3()).distanceTo(goal);
    // An arm at rest beside the trunk gives way to it by a few centimetres.
    assert.ok(off < .06, `the hand is ${off.toFixed(2)} m from its gesture at ${t.toFixed(1)} s`);
    full++;
    exact += off < .01;
    const [own, other] = plan.people.map(track => trackAt(track, t)), dx = other.x - own.x, dz = other.z - own.z, tip = human.bones[name.replace('hand', 'middle_03')].getWorldPosition(new Vector3());
    const past = ((tip.x - own.x) * dx + (tip.z - own.z) * dz) / Math.hypot(dx, dz) - Math.hypot(dx, dz) / 2;
    assert.ok(past < .03, `a hand is ${past.toFixed(2)} m past the middle at ${t.toFixed(1)} s`);
  }
  assert.ok(full > 2 && exact > .8 * full, `${exact} of ${full} hands are where a gesture has them`);
  human.dispose();
});

test('hands come out from behind the back before a gesture', () => {
  const human = assembleHuman(syntheticHuman());
  human.setPose({ surfaceY: 0 });
  const turns = [{ speaker: 0, at: 5, until: 9 }], words = ['This', 'is', 'how', 'it', 'goes'].map((word, k) => ({ word, start: .7 * k, end: .7 * k + .5, stress: k % 2 ? 0 : 1 }));
  const conversation = { id: 'a', plan: planConversation({ participants: [{ id: 'a', hand: 'r', rate: 40 }, { id: 'b' }], turns: [{ speaker: 'a', at: 5, words }], seed: 3 }) };
  const person = describeWalker(human, measureOutline(human)), plan = planGroup({ people: [1, 2].map(seed => ({ ...person, seed })), turns, duration: 12, seed: 1 });
  const draw = createGroupActor(human, plan, 0, { conversation, standing: planStanding(human, { seed: 2, uses: ['behind'] }) }), bone = name => human.bones[name].getWorldPosition(new Vector3());
  assert.equal(draw(1).handUse.use, 'behind');
  let up = -1;
  for (let t = 2; t < 9; t += .1) {
    draw(t);
    for (const side of ['l', 'r']) up = Math.max(up, bone('lowerarm_' + side).y - bone('upperarm_' + side).y);
  }
  assert.ok(up < -.1, `an elbow comes within ${(-100 * up).toFixed(0)} cm of the height of its shoulder`);
  human.dispose();
});

test('names the shapes and options there are', () => {
  assert.throws(() => planGroup({ people: cast([man, woman]), shape: 'triangle' }), /circle/);
  assert.throws(() => planGroup({ people: cast([man, woman]), turns: [], duration: Infinity }), /duration/);
  assert.throws(() => planGroup({ people: cast([man, woman]), spacing: 1 }), /relation/);
  assert.throws(() => planGroup({ people: cast([man, woman]), turns: [{ speaker: 2, at: 1, until: 3 }] }), /0 to 1/);
});

test('figures in a group keep their feet still and their eyes on whom they look at', () => {
  const human = assembleHuman(syntheticHuman());
  human.setPose({ surfaceY: 0 });
  const outline = measureOutline(human), people = [0, 1, 2, 3].map(i => describeWalker(human, outline, { seed: i + 1, ...i === 3 && { arrive: 3, from: { x: -3, z: -1 } } }));
  const plan = planGroup({ people, duration: 14, seed: 2 }), bone = name => human.bones[name].getWorldPosition(new Vector3()), eye = bone('eye_l').y;
  const draw = createGroupActor(human, plan, 1), moves = plan.people[1].moves;
  let last = null, seen = 0;
  for (let t = .02; t < 14; t += .04) {
    const { gaze, looksAt } = draw(t), feet = ['foot_l', 'foot_r'].map(bone), head = bone('head'), hips = bone('pelvis').y;
    if (last) {
      if (!moves.some(m => m.at - .8 < t && t < m.until + .6)) feet.forEach((p, i) => assert.ok(p.distanceTo(last.feet[i]) < 1e-3, `a foot slides at ${t} s`));
      if (moves.some(m => Math.abs(t - m.at) < .1 || Math.abs(t - m.until) < .1)) assert.ok(Math.abs(hips - last.hips) < .003, `the hips hop by ${1000 * (hips - last.hips)} mm at ${t} s`);
      assert.ok(head.distanceTo(last.head) < .05, `the head jumps by ${head.distanceTo(last.head)} m at ${t} s`);
    }
    last = { feet, head, hips };
    if (looksAt !== null && gaze.l.reached) {
      const other = trackAt(plan.people[looksAt], t), from = bone('eye_l'), { yaw } = trackAt(plan.people[1], t);
      seen += angle(Math.atan2(from.x - other.x, other.z - from.z), yaw) < 100;
    }
  }
  assert.ok(seen > 100, `on somebody in only ${seen} frames`);
  human.dispose();
});

for (const [use, name] of [['hip', 'hands on the hips stay there'], ['pocket', 'a hand stays in its pocket']]) test(name + ' while the shoulders turn', { skip: use === 'pocket' && !process.env.HUMAN_BASES && 'needs HUMAN_BASES' }, async () => {
  const human = use === 'pocket' ? assembleHuman(await loadHuman(`${process.env.HUMAN_BASES}/male_base.glb`), { wardrobe: ['oxford_shirt', 'chinos'] }) : assembleHuman(syntheticHuman());
  human.setPose({ surfaceY: 0 });
  const person = describeWalker(human, measureOutline(human)), people = [1, 2].map(seed => ({ ...person, seed })), plan = planGroup({ people, shape: 'side', duration: 12, seed: 4 });
  const standing = { ...planStanding(human, { seed: 4, uses: [use] }), first: 1 }, draw = createGroupActor(human, plan, 0, { standing });
  const { turned } = plan.people[0], wrist = side => human.bones.pelvis.worldToLocal(human.bones['hand_' + side[0]].getWorldPosition(new Vector3()));
  let far = 0;
  for (let t = 4; t < 11; t += .2) {
    const { trunk, handUse } = draw(t), [side, share] = Object.entries(handUse?.share ?? {})[0] ?? [];
    if (share !== 1) continue;
    const at = wrist(side);
    // The same moment with shoulders that stay.
    plan.people[0].turned = (...args) => ({ ...turned(...args), trunk: 0 });
    draw(t);
    plan.people[0].turned = turned;
    assert.ok(at.distanceTo(wrist(side)) < .005, `${Math.abs(trunk).toFixed(0)} degrees take the hand ${at.distanceTo(wrist(side)).toFixed(3)} m along`);
    far = Math.max(far, Math.abs(trunk));
  }
  assert.ok(far > 5, `the shoulders turn by no more than ${far} degrees`);
  // Fingers stay under the cloth, also while they bend to somebody who sits.
  if (use === 'pocket') for (const [trunk, bow] of [[0, 0], [15, 0], [-15, 8]]) {
    plan.people[0].turned = (...args) => ({ ...turned(...args), trunk, bow });
    const out = 1000 * outside(human, Object.keys(draw(9).handUse.share)[0], 0);
    assert.ok(out < 1, `the fingers come ${out.toFixed(1)} mm through the cloth with a turn of ${trunk} and a bend of ${bow} degrees`);
  }
  human.dispose();
});

test('hands come over the edge of a table and lie on its top', { skip: !process.env.HUMAN_BASES && 'needs HUMAN_BASES' }, async () => {
  const human = assembleHuman(await loadHuman(`${process.env.HUMAN_BASES}/female_base.glb`)), touch = pads(human);
  human.setPose({ surfaceY: 0 });
  const table = { x: 0, z: 0, radius: .35, table: true, height: 1.1 }, person = describeWalker(human, measureOutline(human));
  const plan = planGroup({ people: [1, 2, 3].map(seed => ({ ...person, seed })), obstacles: [table], duration: 60, seed: 1 }), i = plan.rests.findIndex(list => list.some(({ at }) => at > 0));
  const draw = createGroupActor(human, plan, i, { standing: planStanding(human, { seed: 1, uses: 0 }) }), { at, side } = plan.rests[i].find(({ at }) => at > 0);
  for (let t = at; t < at + 1.8; t += .15) {
    draw(t);
    const s = side[0], heights = ['root_', 'thumb_03_', 'index_03_', 'middle_03_', 'ring_03_', 'pinky_03_'].map(name => touch(name + s, up)).filter(p => Math.hypot(p.x, p.z) < table.radius).map(p => 1000 * (p.y - table.height));
    assert.ok(Math.min(...heights) > -4, `${(t - at).toFixed(1)} s on the way the hand is ${Math.min(...heights).toFixed(0)} mm in the table`);
    if (t > at + 1.6) assert.ok(heights.length > 4 && Math.max(...heights) < 9, `the hand hovers: ${heights.map(Math.round)}`);
  }
  human.dispose();
});

test('a member of a crowd turns head and shoulders like the figure in its place', () => {
  const human = assembleHuman(syntheticHuman()), double = bakePerson(human, { levels: [{ triangles: 1200, texels: 128, reach: .03, samples: 1 }, { triangles: 300, texels: 64, reach: .06, samples: 1 }], clips: { walk: walkClip, stand: standClip } });
  human.setPose({ surfaceY: 0 });
  const outline = measureOutline(human), people = [1, 2, 3].map(seed => describeWalker(human, outline, { seed })), plan = planGroup({ people, duration: 12, seed: 4 });
  const crowd = createCrowd([double], { members: 1 }), member = crowd.add(double, { clip: 'stand' }), follow = followTrack(member, plan.people[0]);
  const way = name => { const o = 12 * double.joints.indexOf(name); return Math.atan2(member.pose[o + 2], member.pose[o + 10]) * 180 / Math.PI; };
  let most = 0;
  for (let t = 1; t < 12; t += .4) {
    follow(t);
    const { head, trunk } = sampleGroup(plan, 0, t);
    most = Math.max(most, Math.abs(head[0]));
    assert.ok(angle(way('head') / 180 * Math.PI, head[0] / 180 * Math.PI) < 8, `the head is ${way('head')} degrees round, not ${head[0]}, at ${t} s`);
    assert.ok(Math.abs(way('spine_03') - trunk) < 6, `the chest is ${way('spine_03')} degrees round, not ${trunk}, at ${t} s`);
  }
  assert.ok(most > 15, 'nobody looked aside');
  crowd.dispose();
  human.dispose();
});

test('one neighbour exchanges a greeting and a goodbye, and the ring closes around the remaining three', () => {
  const guest = goes(comes(woman, 3, -3, -1), 16, -4, 1);
  const plan = planGroup({ people: cast([man, woman, man, guest]), turns: [], duration: 28, seed: 2 });
  for (const kind of ['hello', 'goodbye']) {
    const mine = plan.responses[3].find(c => c.kind === kind), reply = plan.responses[mine.to].find(c => c.kind === kind && c.to === 3);
    assert.ok(kind === 'hello' ? reply.at < mine.at : reply.at > mine.at);
    for (const [i, cue] of [[3, mine], [mine.to, reply]]) {
      const t = cue.at + .3, sampled = sampleGroup(plan, i, t);
      assert.equal(sampled.looksAt, cue.to);
      assert.ok(sampled.nod > 7 && sampled.head[1] > sampleGroup(plan, i, cue.at).head[1] + 5);
      assert.deepEqual(sampleGroup(plan, i, t), sampled);
    }
  }
  assert.ok(plan.glances.some(list => list.some(g => g.at > 21)), 'attention froze after the departure');
  // A vacant quarter of a four-person ring used to leave a gap of nearly
  // half a circle. Each neighbour should take some of that space.
  const leaving = planGroup({ people: cast([man, woman, goes(man, 9, 4, 3), woman]), duration: 20, seed: 7 });
  const centre = leaving.middles.at(-1), angles = [0, 1, 3].map(i => {
    const { x, z } = sampleGroup(leaving, i, 19);
    return Math.atan2(x - centre.x, z - centre.z);
  }).sort((a, b) => a - b);
  assert.ok(angles.every((a, k) => (angles[(k + 1) % 3] - a + 2 * Math.PI) % (2 * Math.PI) < 145 * Math.PI / 180));
});

test('a neighbour with a free hand raises it in greeting, then lets it fall', t => {
  const human = assembleHuman(syntheticHuman());
  t.after(() => human.dispose());
  const person = describeWalker(human, measureOutline(human));
  const people = [1, 2, 3, 4].map(seed => ({ ...person, seed }));
  Object.assign(people[3], { arrive: 3, from: { x: -3, z: -1 } });
  const plan = planGroup({ people, turns: [], seed: 2, duration: 16 });
  const host = plan.responses[3].find(c => c.kind === 'hello').to;
  const { at } = plan.responses[host].find(c => c.kind === 'hello');
  const draw = createGroupActor(human, plan, host);
  const height = t => {
    draw(t);
    const y = name => human.bones[name].getWorldPosition(new Vector3()).y;
    return y('hand_r') - y('upperarm_r');
  };
  assert.ok(height(at - .8) < -.3);
  assert.ok(height(at + .3) > -.05);
  assert.ok(height(at + 1.5) < -.3);
  assert.ok(height(at + .3) > -.05, 'the greeting survives a seek');
  assert.ok(draw(at + .2).pose.morphs.smile > .3);
  assert.ok((draw(at + 1.6).pose.morphs.smile ?? 0) < .1);
  assert.equal(draw(at + .2, { face: { expressions: { smile: .08 } } }).pose.morphs.smile, .08);
});

test('listeners answer a long turn at their own moments and keep looking at the speaker', () => {
  const plan = planGroup({ people: cast([woman, man, woman]), turns: [{ speaker: 0, at: 0, until: 50 }], duration: 50, seed: 2 });
  const first = [];
  for (let i = 1; i < 3; i++) {
    const times = [];
    for (let t = 0; t < 50; t += .12) {
      const { nod, looksAt } = sampleGroup(plan, i, t);
      if (nod > 4) {
        times.push(t);
        assert.equal(looksAt, 0);
        assert.equal(sampleGroup(plan, 0, t).nod, 0);
      }
    }
    assert.ok(times.length, `listener ${i} never nodded`);
    first.push(times[0]);
  }
  assert.notEqual(first[0], first[1]);
});
