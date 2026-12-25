import assert from 'node:assert/strict';
import test from 'node:test';
import { closestPair, planPassing, planQueue, trackAt, yieldTo } from 'parametric-human/solvers';
import { sharePassage } from '../src/solvers/passing.mjs';
import { outlineGap, withThings } from '../src/solvers/outline.mjs';
import { outlineAt, TICK } from '../src/solvers/track.mjs';
import { lookAround } from '../src/solvers/waiting.mjs';
import { passersby } from './support/passersby.mjs';

const hall = length => [{ x: 0, z: 0 }, { x: 0, z: length }], sides = ['left', 'right'];
const cast = (names, more) => names.map((name, i) => ({ ...passersby[name], seed: 10 + i, ...more?.(i) }));

// What holds for everybody in any plan.
function check(plan, step = .05) {
  const kept = plan.people.map(track => new Map());
  // Every second of it, once from the end to the start.
  for (let k = Math.floor(plan.duration / step); k >= 0; k--) plan.people.forEach((track, i) => kept[i].set(k, trackAt(track, k * step)));
  plan.people.forEach((track, i) => {
    let last = null;
    for (let k = 0; k <= plan.duration / step; k++) {
      const now = kept[i].get(k), again = trackAt(track, k * step);
      assert.deepEqual(again && [again.x, again.z, again.yaw], now && [now.x, now.z, now.yaw], `person ${i} depends on the order of the questions`);
      if (last && now) {
        assert.ok(Math.hypot(now.x - last.x, now.z - last.z) < 2.6 * step, `person ${i} jumps at ${k * step} s`);
        if (now.feet) for (const side of sides) if (!now.feet[side].swing && !last.feet[side].swing)
          assert.ok(Math.hypot(now.feet[side].x - last.feet[side].x, now.feet[side].z - last.feet[side].z) < .0015, `the ${side} foot of person ${i} slides at ${k * step} s`);
      }
      last = now;
    }
  });
}

// How far anybody reaches from the middle of a straight hall along z.
function inside(plan, width, here = () => true) {
  let most = 0;
  for (const track of plan.people) for (let k = 0; k < plan.duration / TICK; k++)
    for (const [x, z, u, w, r] of outlineAt(track, k) ?? []) for (const m of [0, .5, 1]) if (here(z + (w - z) * m)) most = Math.max(most, Math.abs(x + (u - x) * m) + r);
  assert.ok(most < width / 2 + .07, `somebody reaches ${most.toFixed(3)} m from the middle where ${width} m are free`);
}

test('a queue moves up without touching, in order, with a wheelchair, a pram, luggage on wheels and on the floor, a couple and a child', () => {
  const names = ['woman', 'chair', 'man', 'case', 'woman', 'pram', 'child', 'bag', 'woman', 'backpack', 'bag'];
  const people = cast(names, i => ({ ...i === 4 && { beside: 3 }, ...i > 7 && { arrive: 9 * (i - 7) } }));
  const plan = planQueue({ people, path: [{ x: 0, z: 0 }, { x: 0, z: -5 }, { x: 2.8, z: -5 }, { x: 2.8, z: 2 }], exit: [{ x: -1.2, z: .2 }, { x: -5, z: -2 }], entrance: [{ x: 6, z: 3 }, { x: 2.8, z: 3 }], service: 7, duration: 60 });
  check(plan, .1);
  for (let i = 0; i < people.length; i++) for (let j = 0; j < i; j++) {
    const { gap, time } = closestPair({ ...plan, people: [plan.people[j], plan.people[i]] });
    assert.ok(gap > (people[i].beside === j ? -.05 : .02), `${names[j]} and ${names[i]} are ${gap.toFixed(3)} m apart at ${time} s`);
  }
  const served = plan.people.filter(p => p.served).map(p => p.served[0]);
  assert.ok(served.length > 3 && served.every((t, i) => !i || t >= served[i - 1]), `served at ${served}`);
  // They wait in different ways, with free hands only, and nobody reaches into the next one.
  const free = plan.people.filter((_, i) => !['chair', 'pram', 'case'].includes(names[i])), kinds = free.map(p => p.waits.map(w => w.kind).join());
  assert.ok(new Set(kinds).size > 2, `they all wait alike: ${kinds}`);
  // Whoever has a hand on a pram or a rim has none free.
  assert.ok(plan.people.every((p, i) => !['chair', 'pram'].includes(names[i]) || !p.waits.length));
  const idle = plan.people.flatMap((p, i) => {
    const [a, b] = [Math.max(0, p.from) + 2, (p.moves.find(m => m.leaves)?.start ?? plan.duration) - 1], ticks = Array.from({ length: Math.max(0, Math.floor(2 * (b - a))) }, (_, k) => a + k / 2).filter(t => !p.moves.some(m => m.start - .5 < t && m.end + 2 > t));
    return ['chair', 'pram'].includes(names[i]) || ticks.length < 20 ? [] : [ticks.filter(t => !p.waits.some(w => w.from < t && w.until > t)).length / ticks.length];
  });
  assert.ok(idle.length > 4 && idle.every(share => share < .5), `arms hang for ${idle.map(v => v.toFixed(2))} of the time`);
  const still = planQueue({ people: cast(['man', 'man'], i => ({ seed: 12 + i, room: .1, ...i && { waits: ['phone'] } })), path: [{ x: 0, z: 0 }, { x: 0, z: -3 }], apart: 0, duration: 20 });
  assert.deepEqual(still.people[1].waits, [], 'no room for a phone');
});

// A look that lasts into the next one is cut off, and the head jumps.
test('people who look around turn the head at ease', () => {
  const step = 1 / 60;
  for (let seed = 0; seed < 60; seed++) for (const waits of [[], [{ kind: 'phone' }]]) {
    let last = null, looks = 0;
    for (let t = 0; t < 60; t += step) {
      const look = lookAround({ person: { seed }, waits }, t), now = look ? { yaw: look.weight * look.yaw, pitch: look.weight * look.pitch } : { yaw: 0, pitch: 0 };
      const speed = last ? Math.hypot(now.yaw - last.yaw, now.pitch - last.pitch) / step * 180 / Math.PI : 0;
      assert.ok(speed < 100, `the look of ${seed} turns at ${speed.toFixed(0)} degrees a second at ${t.toFixed(1)} s`);
      if (look?.weight > .99) looks++;
      last = now;
    }
    assert.ok(looks > 0, `${seed} looks at nothing`);
  }
});

test('a couple goes round a corner with room for those ahead and behind', () => {
  const people = cast(['man', 'woman', 'man', 'woman', 'man', 'woman'], i => i === 3 && { beside: 2, side: 'left' });
  // The corner lies ahead of the two, right where they stand, and behind them.
  const [plan] = [1.6, 1.4, 1].map(z => {
    const plan = planQueue({ people, path: [{ x: 0, z: 0 }, { x: 0, z: -z }, { x: 1.7, z: -z }, { x: 1.7, z: 2 }], exit: [{ x: -1, z: 0 }, { x: -3, z: -2 }], service: 3, duration: 40 });
    assert.equal(plan.served, people.length);
    for (const [i, track] of plan.people.entries()) for (const other of plan.people.slice(0, i)) {
      const { gap, time } = closestPair({ ...plan, people: [other, track] });
      assert.ok(gap > (i === 3 && other === plan.people[2] ? -.04 : .02), `person ${i} is ${gap.toFixed(3)} m from another at ${time} s with the corner at ${z} m`);
    }
    return plan;
  });
  // Nobody faces quite the same way, and the two turn to each other.
  const turned = plan.people.slice(1).map(track => trackAt(track, 0).yaw), apart = turned[1] - turned[2];
  assert.ok(new Set(turned.map(yaw => yaw.toFixed(2))).size === turned.length && apart < -.4, `they face ${turned}`);
});

test('a parent keeps to the pace of the child', () => {
  const { people } = planQueue({ people: cast(['man', 'child'], i => i && { beside: 0, side: 'left' }), path: [{ x: 0, z: 0 }, { x: 0, z: -3 }], exit: [{ x: -1, z: 0 }, { x: -14, z: 0 }], service: 2, duration: 18 });
  const away = Math.max(...Array.from({ length: 180 }, (_, k) => k / 10).filter(t => people.every(p => t < p.until)).map(t => { const [a, b] = people.map(p => trackAt(p, t)); return Math.hypot(a.x - b.x, a.z - b.z); }));
  assert.ok(people.every(p => p.until > 8) && away < 1.2, `${away.toFixed(2)} m from each other on the way out`);
});

// The planners leave out who is too far away to matter. This leaves out nobody.
test('nobody touches a pram, a case or a pushed chair, however long it is', () => {
  const long = { ...passersby.pram, outline: withThings(passersby.woman.outline, { boxes: [[[-.3, 0, .43], [.3, 1.1, 2.6]]], grips: [.165, .3] }) };
  const corner = { path: [{ x: 0, z: 0 }, { x: 0, z: -1.6 }, { x: 6, z: -1.6 }], exit: [{ x: -1.2, z: .2 }, { x: -5, z: -1 }], service: 5, duration: 40 }, behind = names => ({ people: cast(names, i => ({ seed: 1 + i, enter: i })), path: hall(10), width: 2, duration: 20 });
  const plans = { 'round a corner': planQueue({ people: cast(['woman', 'case', 'pram'], i => ({ seed: 1 + i })), ...corner }), 'as a case turns to go': planQueue({ people: cast(['chair', 'case', 'bag', 'pram']), ...corner, path: [{ x: 0, z: 0 }, { x: 0, z: -1.2 }, { x: 8, z: -1.2 }] }), 'behind a case': planPassing(behind(['case', 'pram'])), 'behind a pram': planPassing(behind(['pram', 'pram'])), 'behind a woman': planPassing(behind(['woman', 'pram'])),
    'with 2.6 m before them': planPassing({ ...behind(['man', 'man']), people: [passersby.man, { ...long, seed: 2, enter: 1.5 }] }) };
  for (const [name, plan] of Object.entries(plans)) {
    let least = Infinity, when;
    for (let k = 0; k <= plan.duration / TICK; k++) {
      const there = plan.people.map(track => outlineAt(track, k)).filter(Boolean);
      there.forEach((a, i) => there.slice(0, i).forEach(b => {
        const gap = outlineGap(a, b);
        if (gap < least) [least, when] = [gap, k * TICK];
      }));
    }
    assert.ok(least > 0 && least < 5, `${name}: ${least.toFixed(3)} m at ${when} s`);
    assert.ok(Math.abs(closestPair(plan).gap - least) < 1e-9, `closestPair says ${closestPair(plan).gap} m ${name}, and it is ${least}`);
  }
});

// Next to a sharp corner a point belongs to both arms of a corridor, and whoever cuts it gets no further.
test('people meet in a corridor with a corner, to either side', () => {
  for (const x of [5, -5]) for (const width of [1.5, 2.4]) {
    const plan = planPassing({ people: cast(['man', 'woman'], i => ({ seed: 1 + i, from: i ? 'end' : 'start', enter: .4 * i })), path: [{ x: 0, z: 0 }, { x: 0, z: 5 }, { x, z: 5 }], width, duration: 20 });
    check(plan, .1);
    assert.ok(closestPair(plan).gap > 0);
    for (const track of plan.people) for (let k = 0; k < plan.duration / TICK; k++) for (const [px, pz, qx, qz, r] of outlineAt(track, k) ?? []) for (const [a, b] of [[px, pz], [qx, qz]]) {
      // Out from the middle of the arm it is on, towards the outer walls and the inner corner.
      const out = Math.max(b - 5, -Math.sign(x) * a) + r, over = Math.min(Math.sign(x) * a, 5 - b) + r;
      assert.ok(out < width / 2 + .07 && over < width / 2 + .07, `somebody is ${Math.max(out, over).toFixed(2)} m from the middle where ${width} m are free`);
    }
  }
});

test('people share a corridor as published widths say', () => {
  // 1991 ADA Standards, A4.2.1(3): someone on foot has to twist to pass a
  // wheelchair in 1.22 m, and two wheelchairs need 1.525 m.
  const meet = (a, b, width) => planPassing({ people: cast([a, b], i => ({ from: i ? 'end' : 'start', enter: .3 * i })), path: hall(8), width, duration: 12 });
  for (const [a, b, width, turns] of [['chair', 'man', 1.22, true], ['chair', 'chair', 1.525, false], ['pram', 'woman', 1.22, true], ['man', 'woman', 1.625, false], ['man', 'woman', 1, true]]) {
    const plan = meet(a, b, width), { gap } = closestPair(plan), turn = Math.max(...plan.people.flatMap(p => p.meets.map(m => Math.abs(m.angle))));
    assert.ok(gap > 0 && plan.people.every(p => p.delay < .5), `${a} and ${b} in ${width} m: gap ${gap}, delays ${plan.people.map(p => p.delay)}`);
    assert.equal(turn > .35, turns, `${a} and ${b} turn by ${turn} in ${width} m`);
    inside(plan, width, z => z > 0 && z < 8);
    check(plan, .1);
  }
  const plan = meet('chair', 'chair', 1.2);
  assert.ok(plan.people.some(p => p.delay > 3) && !(closestPair(plan).gap <= 0), 'one of two wheelchairs waits where both do not fit');
});

test('people stand before a narrow door until a wheelchair is through', () => {
  const plan = planPassing({ people: cast(['chair', 'man', 'woman'], i => ({ seed: 30 + i, from: i === 1 ? 'end' : 'start', enter: [0, .3, 2][i] })), path: hall(10), width: s => Math.abs(s - 5) < .15 ? .9 : 2.6, duration: 16 });
  check(plan, .1);
  const { gap, pair, time } = closestPair(plan);
  assert.ok(gap > 0, `${pair} are ${gap} m apart at ${time} s`);
  assert.ok(plan.people[1].walks.length > 1 && plan.people.every(p => p.delay < .5), 'the one who meets the wheelchair stands and waits');
  inside(plan, .9, z => Math.abs(z - 5) < .15);
});

test('a case goes through a door behind its owner, straight after a wheelchair', () => {
  const plan = planPassing({ people: cast(['chair', 'case'], i => ({ from: i ? 'start' : 'end', enter: .6 * i })), path: hall(14), width: s => Math.abs(s - 6) < .15 ? 1 : 2.4, duration: 18 });
  assert.ok(plan.people.every(p => p.delay < .5), `they wait for ${plan.people.map(p => p.delay)} s`);
  assert.ok(closestPair(plan).gap > 0);
  inside(plan, 1, z => Math.abs(z - 6) < .15);
});

test('a child comes through a door with the parent, after a wheelchair', () => {
  const people = cast(['chair', 'man', 'child'], i => [{ from: 'end' }, { enter: 1 }, { beside: 1 }][i]).map((p, i) => ({ ...p, seed: 8 + i }));
  const plan = planPassing({ people, path: hall(14), width: s => Math.abs(s - 6) < .15 ? 1 : 2.4, duration: 22 }), [, man, child] = plan.people;
  assert.ok(child.from - man.from < 1.5, `the child comes ${child.from - man.from} s later`);
  assert.ok(closestPair(plan).gap > 0);
});

test('live neighbours are given way to by the same rule', () => {
  const { man, woman, chair } = passersby, at = { x: 0, z: 0, yaw: 0, speed: 1.3 }, towards = z => ({ x: 0, z, yaw: Math.PI, speed: 1.3 });
  const narrow = { left: .5, right: .5 }, ask = (self, other, z, corridor = narrow) => yieldTo({ self: { ...at, outline: self.outline }, neighbours: [{ ...towards(z), outline: other.outline }], corridor });
  assert.ok(!ask(man, woman, 9).turn, 'nothing to do yet');
  const { turn, aside, swing, pace } = ask(man, woman, .1), { angle } = sharePassage(man.outline, woman.outline, 1);
  assert.ok(Math.abs(Math.abs(turn) - angle) < 1e-6 && aside < 0 && swing < 1 && pace < 1);
  assert.ok(ask(man, woman, 3.2).gaze, 'they look at each other before they pass');
  assert.ok(!ask(chair, man, .1).turn, 'a wheelchair does not turn aside');
  assert.ok(ask(chair, chair, 1.5).wait && ask(man, chair, 1.5).wait, 'a wheelchair needs more than one metre to pass');
  assert.ok(!ask(man, woman, 1.5).wait && ask(man, woman, 1.5, { left: .4, right: .4 }).wait, 'two people on foot need .9 m');
  const back = ask(man, woman, -2);
  assert.ok(!back.turn && back.pace === 1, 'nothing left to do once past');
});

// Followed as it is, an answer that ends at once throws the shoulders round in one frame.
test('giving way to live neighbours comes and goes smoothly', () => {
  const { man, woman, chair } = passersby, self = { outline: man.outline, x: 0, z: 0, yaw: 0, speed: 1.3 }, step = .01;
  const ways = {
    'one comes': z => [{ outline: woman.outline, x: 0, z, yaw: Math.PI, speed: 1.3 }], 'a wheelchair comes': z => [{ outline: chair.outline, x: 0, z, yaw: Math.PI, speed: 1 }],
    'two come': z => [0, 1.2].map(d => ({ outline: woman.outline, x: 0, z: z + d, yaw: Math.PI, speed: 1.3 })), 'one stands': z => [{ outline: woman.outline, x: 0, z, yaw: 0, speed: 0 }],
    'one turns round': z => [{ outline: woman.outline, x: 0, z: 1, yaw: Math.PI * z / 6, speed: 1.3 }], 'one stops': z => [{ outline: woman.outline, x: 0, z: 1, yaw: 0, speed: Math.abs(z) / 5 }], 'one crosses': z => [{ outline: woman.outline, x: z, z: 1, yaw: Math.PI, speed: 1.3 }],
  };
  for (const [name, neighbours] of Object.entries(ways)) for (const corridor of [{ left: .5, right: .5 }, { left: .6, right: .6 }, {}]) {
    let last = null, most = 0;
    for (let z = 6; z > -6; z -= step) {
      const { aside, turn, swing, pace } = yieldTo({ self, neighbours: neighbours(z), corridor }), now = [aside, turn, swing, pace];
      if (last) now.forEach((v, i) => { most = Math.max(most, Math.abs(turn)); assert.ok(Math.abs(v - last[i]) < .05, `${['aside', 'turn', 'swing', 'pace'][i]} jumps from ${last[i].toFixed(2)} to ${v.toFixed(2)} at ${z.toFixed(2)} m where ${name}`); });
      last = now;
    }
    if (corridor.left === .5 && name.endsWith('comes')) assert.ok(most > .5, `nobody gives way where ${name}`);
  }
});

// Without a pace of their own to settle into, people surge up to a slower one, brake and surge again.
test('someone behind a slower walker takes over the pace', () => {
  const plan = planPassing({ people: cast(['woman', 'man'], i => [{ speed: .8 }, { speed: 1.4, enter: 2 }][i]), path: hall(12), width: 1.2, duration: 20 }), [ahead, track] = plan.people;
  const half = .55, paces = [], apart = [];
  for (let t = 6; t < ahead.until - 1; t += .5) {
    paces.push((trackAt(track, t + half).z - trackAt(track, t - half).z) / (2 * half));
    apart.push(trackAt(ahead, t).z - trackAt(track, t).z);
  }
  assert.ok(paces.every(v => Math.abs(v - .8) < .12), `paces of ${paces.map(v => v.toFixed(2))} m/s behind .8`);
  assert.ok(Math.min(...apart) > .8 && Math.max(...apart) < 1.8, `${apart.map(v => v.toFixed(2))} m behind`);
  // With shorter steps, not with the same ones in slow motion.
  const { plan: { steps } } = track.walks[0], slow = steps.slice(steps.length >> 1, -4), beat = slow.reduce((sum, s) => sum + s.duration, 0) / slow.length;
  assert.ok(beat < .7, `${(60 / beat).toFixed(0)} steps a minute`);
});

test('a couple walks abreast, and one behind the other where it is narrow', () => {
  for (const [width, abreast] of [[3, true], [2, false]]) {
    const plan = planPassing({ people: [...cast(['woman', 'man'], i => i ? { beside: 0 } : {}), { ...passersby.man, seed: 3, from: 'end', enter: .3 }], path: hall(10), width, duration: 14 }), [a, b, c] = plan.people;
    check(plan, .1);
    for (const other of [a, b]) assert.ok(closestPair({ ...plan, people: [other, c] }).gap > 0);
    assert.ok(closestPair({ ...plan, people: [a, b] }).gap > -.05);
    // Where they are when the other one passes.
    const { time } = c.meets[0], [p, q] = [a, b].map(track => trackAt(track, time));
    assert.equal(Math.abs(p.z - q.z) < .3, abreast, `${Math.abs(p.z - q.z)} m one behind the other in ${width} m`);
  }
});
