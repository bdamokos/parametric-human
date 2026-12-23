// People who stand and talk: where each has their place, who steps aside when
// somebody joins, closes the ring when somebody goes, and looks at whom.
// Planned once from the outlines and a seed. Every question about a second is
// answered from the plan, in any order.
import { random as source } from '../skin/chart.mjs';
import { EYES, follow, HEAD, HEAD_SHARE, LAG, planGlances, planTurns, trunkFor } from './group-attention.mjs';
import { gapFor, onRing, outOf, RELATIONS, ringRadius, settle, wrap } from './group-shape.mjs';
import { depth, halfWidth } from './outline.mjs';
import { append, closest, createTrack, planOnward, TICK, trackAt } from './track.mjs';
import { clamp, DEG, known, smoothstep } from './vectors.mjs';

const { abs, atan2, cos, hypot, max, min, PI, sin } = Math;
// Part of the ring that each shape uses, and how much wider its ring is.
const SHAPES = { circle: {}, facing: {}, corner: { arc: 90, wider: 1.4 }, side: { arc: 34, wider: 2.7 }, half: { arc: 180, wider: 1.15 } };
// Nobody makes a step for less than this many metres or turns their feet for
// less than this many radians.
const STEP = .1, TURN = 28 * DEG;
// Air that has to stay between two people while they move, and as they stand.
const AIR = .006, SPARE = .05;
// Somebody who comes within this many metres of the middle is noticed.
const NOTICE = 1.5;
const PERSON = ['arrive', 'from', 'leave', 'to'];

/**
 * `people` come from `describeWalker` or `describeRider`. Someone with `arrive`,
 * a second, walks up from the point `from` and joins. Someone with `leave`, a
 * second, takes leave and walks off to the point `to`. `shape` is 'circle',
 * 'facing', 'corner', 'side' or 'half', and `facing` the side to which a shape
 * is open, in degrees to the left. `obstacles` are walls { from, to } with the
 * room on their left, and tables { x, z, radius } or { x, z, size, yaw } with
 * `table: true` where people may stand close. `clear` are ways { from, to, wide }
 * that stay free. `passers` walk past: { person, at, from, to }. `turns` say who
 * speaks: { speaker, at, until, addressee }. Without them a seed decides.
 */
export function planGroup(plan) {
  known(plan, ['people', 'middle', 'shape', 'facing', 'relation', 'noise', 'obstacles', 'clear', 'turns', 'passers', 'duration', 'seed'], 'planGroup');
  const { people, middle = { x: 0, z: 0 }, shape = 'circle', facing = 0, relation = 'friends', noise = 60, obstacles = [], clear = [], passers = [], duration = 60, seed = 0 } = plan;
  if (!SHAPES[shape]) throw RangeError(`Unknown shape "${shape}". There are ${Object.keys(SHAPES).join(', ')}.`);
  if (!RELATIONS[relation]) throw RangeError(`Unknown relation "${relation}". There are ${Object.keys(RELATIONS).join(', ')}.`);
  const { arc: part = 360, wider = 1 } = SHAPES[shape], arc = part * DEG, open = facing * DEG, random = source(7919 * seed + 11);
  const table = obstacles.find(({ table }) => table), fixed = !!table && hypot(table.x - middle.x, table.z - middle.z) < .3;
  // How somebody stands in a group, drawn once.
  const bell = () => (random() + random() + random() - 1.5) / 1.5;
  const members = people.map((person, i) => {
    const { outline } = person, { front, behind } = depth(outline);
    return { i, person, half: (outline.rides ? 1 : .92) * halfWidth(outline), front, behind, eyes: .935 * outline.head.high, loose: 1 + .28 * bell(), wide: 1 + .5 * bell(), off: 26 * DEG * bell(), slow: .5 + .5 * random(), wheels: !!outline.rides };
  });
  // Some groups stand closer than others.
  const close = 1 + .22 * bell();
  const loose = (m, radius) => ({ ...m, loose: m.loose + max(0, m.front - .22) / radius, stays: m.wheels && !!m.home && !m.arrives });
  // Wide enough for everybody's shoulders, with a hand's breadth between them.
  const ring = list => {
    const n = list.length, room = list.reduce((sum, { half }) => sum + 2 * half + .08, 0);
    return max(close * ringRadius(n, { relation, noise }) * (n < 5 || part < 360 ? wider : 1), room / (arc < 2 * PI ? 2 * arc : 2 * PI), fixed && table.radius ? table.radius + .3 : 0);
  };
  const shaped = list => {
    const given = list.map(m => ({ ...m }));
    let found;
    // Whole bodies need more room than their shoulders where hands, knees or
    // wheels come close, so those who would touch get a little more of it.
    for (let round = 0; round < 6; round++) {
      const radius = ring(given);
      found = settle(given.map(m => loose(m, radius)), { middle: centre, radius, arc: list.length > 1 ? arc : 2 * PI, open, fixed, obstacles, clear });
      // Feet turn the short way round.
      found.places.forEach((p, k) => (p.yaw = (list[k].yaw ?? 0) + wrap(p.yaw + list[k].off - (list[k].yaw ?? 0))));
      const still = found.places.map((p, k) => createTrack(list[k].person, p));
      let tight = false;
      still.forEach((a, i) => still.slice(0, i).forEach((b, j) => {
        const short = SPARE - closest(a, [b], 0, 0, 3).gap;
        if (short <= .004) return;
        tight = true;
        for (const m of [given[i], given[j]]) m.half += .55 * short;
      }));
      if (!tight) break;
    }
    return found;
  };

  let centre = middle;
  const tracks = [], start = members.filter(({ person }) => person.arrive === undefined), here = new Set(start.map(({ i }) => i));
  if (start.length) {
    // Spread over the ring, not evenly, then settled.
    const radius = ring(start), n = start.length, whole = part === 360, turn = whole ? 2 * PI * random() : 0;
    start.forEach((m, k) => {
      const angle = whole ? turn + 2 * PI * (k + .22 * bell()) / n : open + PI + arc * (n > 1 ? k / (n - 1) - .5 : 0);
      Object.assign(m, onRing(centre, radius, angle));
    });
    const { middle: at, places } = shaped(start);
    centre = at;
    start.forEach((m, k) => Object.assign(m, places[k], { home: places[k] }));
  }
  for (const m of members) tracks.push(Object.assign(createTrack(m.person, here.has(m.i) ? m : { ...m.person.from ?? { x: 0, z: 0 }, yaw: 0 }), { free: 0, moves: [] }));
  const middles = [{ at: -Infinity, ...centre }], notes = people.map(() => []), late = [];
  const present = t => members.filter(({ i, person }) => (tracks[i].joined ?? (person.arrive === undefined ? -Infinity : Infinity)) <= t && (tracks[i].left ?? Infinity) > t).map(({ i }) => i);
  const others = track => tracks.filter(t => t !== track);

  // Let somebody walk at the first moment from `earliest` on when nobody is in
  // the way. Returns when they arrive, or null.
  const go = (track, earliest, options, { why, latest = earliest + 5, air = AIR, near = others(track) } = {}) => {
    const { plan } = planOnward(track, 0, options);
    for (let at = max(earliest, track.free); at <= latest; at += TICK) {
      const walk = { start: at, plan }, trial = { ...track, walks: [...track.walks, walk], placed: new Map() };
      // Two who already stand closer than that may stay as close.
      const from = Math.floor(at / TICK), now = closest(track, near, from, from).gap;
      if (closest(trial, near, from, Math.ceil((at + plan.duration) / TICK) + 2).gap < min(air, max(0, now - .004))) continue;
      append(track, walk);
      track.free = at + plan.duration + .1;
      track.moves.push({ at, until: at + plan.duration, why });
      return track.free;
    }
    return null;
  };
  // Those whose place has shifted go there, nearest to `from` first.
  const shift = (standing, places, at, from, why, strict = false) => {
    const waiting = standing.map((m, k) => ({ m, to: places[k] })).filter(({ m, to }) => {
      const far = hypot(to.x - m.x, to.z - m.z), turned = abs(wrap(to.yaw - m.yaw));
      return far > (m.wheels ? 2 : 1) * STEP || turned > (m.wheels ? 1.4 : 1) * TURN;
    }).sort((a, b) => hypot(a.m.x - from.x, a.m.z - from.z) - hypot(b.m.x - from.x, b.m.z - from.z));
    if (!waiting.length) return true;
    // Everybody sets off a moment after the one before. Where two would touch,
    // one of them waits a little longer. Whoever finds no way stays.
    const first = Math.floor(at / TICK), list = waiting.map(({ m, to }) => {
      const track = tracks[m.i], { plan } = planOnward(track, 0, { targetPos: { x: to.x, z: to.z }, targetYaw: to.yaw, speed: .8 });
      return { m, to, track, plan, air: min(AIR, max(0, closest(track, others(track), first, first).gap - .004)) };
    });
    const begin = () => list.forEach((w, k) => {
      w.at = max(at + .3 * w.m.slow + (.2 + .4 * random()) * k, w.track.free);
      w.trial = null;
    });
    for (let tries = 0; list.length; tries++) {
      if (!(tries % 25)) begin();
      if (tries === 100) {
        // Leave out whoever is most in the way.
        if (strict) return false;
        const [out] = list.splice(list.reduce((most, w, k) => (w.blocked ?? 0) > (list[most].blocked ?? 0) ? k : most, 0), 1);
        late.push({ person: out.m.i, at, why });
        tries = -1;
        continue;
      }
      for (const w of list) w.trial ??= { ...w.track, walks: [...w.track.walks, { start: w.at, plan: w.plan }], placed: new Map() };
      const now = tracks.map(track => list.find(w => w.track === track)?.trial ?? track), last = Math.ceil(max(...list.map(w => w.at + w.plan.duration)) / TICK) + 2;
      let worst = null;
      for (const w of list) {
        const { gap, who } = closest(w.trial, now.filter(o => o !== w.trial), Math.floor(w.at / TICK), last), over = w.air - gap;
        if (over > 1e-6 && over > (worst?.over ?? 0)) worst = { w, over, other: list.find(({ trial }) => trial === who) };
      }
      if (!worst) break;
      const wait = worst.other && random() < .5 ? worst.other : worst.w;
      worst.w.blocked = (worst.w.blocked ?? 0) + 1;
      wait.at += .2 + .3 * random();
      wait.trial = null;
    }
    for (const { m, track, at, plan, to } of list) {
      append(track, { start: at, plan });
      track.free = at + plan.duration + .1;
      track.moves.push({ at, until: at + plan.duration, why });
      Object.assign(m, to, { home: to });
    }
    return true;
  };

  // Between all that people shift a little: a half step, feet that turn by a few
  // degrees, about every twenty seconds.
  for (const m of members) m.next = 3 + 20 * random();
  const shuffle = until => {
    for (let m; (m = members.filter(({ i, wheels }) => here.has(i) && !wheels).sort((a, b) => a.next - b.next)[0]) && m.next < until;) {
      const at = m.next, { home = m } = m, x = home.x + .16 * (random() - .5), z = home.z + .16 * (random() - .5);
      m.home = home;
      m.next += 12 + 22 * random();
      const yaw = m.yaw + wrap(atan2(x - centre.x, centre.z - z) + m.off + 26 * DEG * (random() - .5) - m.yaw);
      if (hypot(x - m.x, z - m.z) + .25 * abs(wrap(yaw - m.yaw)) > .08 && go(tracks[m.i], at, { targetPos: { x, z }, targetYaw: yaw, speed: .7 }, { why: 'shift', latest: at + .5, air: .06 }) !== null) Object.assign(m, { x, z, yaw });
    }
  };

  const events = members.flatMap(m => [...m.person.arrive === undefined ? [] : [{ at: m.person.arrive, m, joins: true }], ...m.person.leave === undefined ? [] : [{ at: m.person.leave, m }]])
    .concat(passers.map(passer => ({ at: passer.at, passer }))).sort((a, b) => a.at - b.at);
  for (const { at, m, joins, passer } of events) {
    shuffle(at - 3);
    // Whoever is about to move for this has no other step to finish first.
    for (const o of members) o.next = max(o.next, at + 9 + 6 * random());
    const list = members.filter(({ i }) => here.has(i));
    if (joins) join(list, m, at);
    else if (m) goes(list, m, at);
    else pass(list, passer, at);
  }
  shuffle(duration - 3);

  function join(list, m, at) {
    const track = tracks[m.i], { from } = m.person, radius = ring([...list, m]), angle = gapFor(list, centre, { from, arc, open });
    Object.assign(m, onRing(centre, radius * 1.1, angle), { arrives: true });
    const found = shaped([...list, m]), place = found.places.at(-1);
    // They come from outside the ring, not along the backs of the others.
    const out = atan2(place.x - found.middle.x, place.z - found.middle.z), waypoints = around(from, onRing(found.middle, radius + .75, out), found.middle, rim(list, m));
    const first = waypoints[0] ?? place;
    Object.assign(track, createTrack(m.person, { x: from.x, z: from.z, yaw: atan2(from.x - first.x, first.z - from.z) }), { moves: [], free: 0 });
    const options = { targetPos: { x: place.x, z: place.z }, targetYaw: place.yaw, waypoints, speed: min(m.person.speed ?? 1.2, 1.15) }, trial = { ...track, walks: [...track.walks, planOnward(track, at, options)], placed: new Map() };
    let seen = at;
    while (seen < at + 30 && (p => hypot(p.x - found.middle.x, p.z - found.middle.z))(trackAt(trial, seen)) > NOTICE + max(0, radius - .6)) seen += TICK;
    // Where the ring is full, everybody steps back before they move along it.
    if (!shift(list, found.places, seen, place, 'join', true)) {
      const wider = list.map(o => {
        const angle = atan2(o.x - centre.x, o.z - centre.z), d = hypot(o.x - centre.x, o.z - centre.z);
        return { ...onRing(centre, d + (o.wheels ? 0 : .16), angle), yaw: o.yaw };
      });
      shift(list, wider, seen - 1.2, place, 'join');
      shift(list, found.places, seen + 1, place, 'join');
    }
    let there = go(track, at, options, { why: 'join', latest: at + 20 });
    if (there === null) {
      // No way in: they stop behind the others and listen from there.
      const edge = onRing(found.middle, rim(list, m), out);
      Object.assign(place, edge);
      there = go(track, at, { ...options, targetPos: edge, waypoints: waypoints.slice(0, -1) }, { why: 'join', latest: at + 20 });
      late.push({ person: m.i, at, why: 'join' });
    }
    Object.assign(m, place, { home: place, arrives: false });
    track.from = at;
    track.joined = (there ?? at) - 1.2;
    here.add(m.i);
    centre = found.middle;
    middles.push({ at: track.joined, ...centre });
    // Half of them look up at whoever comes.
    for (const { i, slow } of list) if (random() < .55) notes[i].push({ at: seen - .2 + .8 * slow * random(), until: seen + 1.6 + random(), to: m.i });
  }

  function goes(list, m, at) {
    const track = tracks[m.i], { to } = m.person, rest = list.filter(o => o !== m), out = atan2(m.x - centre.x, m.z - centre.z);
    track.left = at;
    // The body says it first: a small step back and a turn away from the ring,
    // while the face still belongs to the others.
    const side = Math.sign(wrap(atan2(to.x - m.x, to.z - m.z) - out)) || 1, { walks, free, moves } = track;
    let gone = null;
    // Where shoulders are close they step straight back before they turn.
    for (const [far, turn] of m.wheels ? [[0, 0]] : [[.16, 38], [.32, 38], [.32, 0], [.5, 0]]) {
      const back = onRing(centre, hypot(m.x - centre.x, m.z - centre.z) + far, out);
      Object.assign(track, { walks: walks.slice(), free, moves: moves.slice(), placed: new Map() });
      const stepped = m.wheels ? null : go(track, at - 2.6, { targetPos: back, targetYaw: m.yaw - side * turn * DEG, speed: .8 }, { why: 'leave', latest: at });
      gone = go(track, max(at, stepped ?? 0), { targetPos: to, waypoints: around(back, to, centre, rim(rest, m), true) }, { why: 'leave', latest: at + 8 });
      if (gone !== null) break;
    }
    if (gone === null) late.push({ person: m.i, at, why: 'leave' });
    const { start, plan } = track.walks.at(-1);
    track.until = start + (plan.arrival?.start ?? plan.duration);
    here.delete(m.i);
    for (const { i } of rest) notes[i].push({ at: at - 1.4 + .8 * random(), until: max(at, gone === null ? at : start) + .8 + 1.4 * random(), to: m.i });
    if (!rest.length || gone === null) return;
    const found = shaped(rest);
    shift(rest, found.places, start + 1.8 + random(), m, 'close');
    centre = found.middle;
    middles.push({ at: start + 2, ...centre });
  }

  function pass(list, { person, from, to }, at) {
    const track = Object.assign(createTrack(person, { ...from, yaw: atan2(from.x - to.x, to.z - from.z) }), { free: 0, moves: [], passes: true });
    go(track, at, { targetPos: to, waypoints: around(from, to, centre, rim(list, { half: .38 }), true) }, { why: 'pass', latest: at + 10, near: tracks.slice() });
    track.from = at;
    const { start, plan } = track.walks.at(-1);
    track.until = start + (plan.arrival?.start ?? plan.duration);
    tracks.push(track);
  }

  // How far from the middle somebody walks past all backs.
  function rim(list, { half }) {
    return max(...list.map(o => hypot(o.x - centre.x, o.z - centre.z) + o.behind)) + half + .2;
  }
  // The way from `a` to `b` round the ring. `through` is false for a goal that
  // lies on the ring itself.
  function around(a, b, c, r, through = false) {
    const dx = b.x - a.x, dz = b.z - a.z, l = hypot(dx, dz) || 1, u = clamp(((c.x - a.x) * dx + (c.z - a.z) * dz) / (l * l), 0, 1), near = hypot(a.x + u * dx - c.x, a.z + u * dz - c.z), end = through ? [] : [b];
    if (near >= r - .1 || u <= .02 || u >= .98) return end;
    // Along the circle, on the side that is shorter and free.
    const one = atan2(a.x - c.x, a.z - c.z), two = atan2(b.x - c.x, b.z - c.z), way = wrap(two - one) || .01;
    const ways = [way, way - Math.sign(way) * 2 * PI].map(turn => {
      const lead = min(.45 * abs(turn), Math.acos(clamp(r / hypot(a.x - c.x, a.z - c.z), -1, 1))), tail = min(.45 * abs(turn), Math.acos(clamp(r / hypot(b.x - c.x, b.z - c.z), -1, 1))), first = one + Math.sign(turn) * lead, last = one + turn - Math.sign(turn) * tail, count = max(1, Math.round(abs(last - first) / .6)), points = [];
      for (let k = 0; k <= count; k++) points.push(onRing(c, r, first + (last - first) * k / count));
      const blocked = points.some(p => [...obstacles].some(o => outOf(o, p, .35)));
      return { points, cost: abs(turn) + (blocked ? 10 : 0) };
    }).sort((p, q) => p.cost - q.cost);
    return [...ways[0].points, ...end];
  }

  const turns = plan.turns ?? planTurns({ present, duration, seed });
  const result = { kind: 'group', people: tracks, turns, middles, present, duration, late };
  result.glances = people.map((_, i) => planGlances(i, turns, { present, duration, seed, notes: notes[i] }));
  // How far each glance turns, which decides how long it takes.
  result.glances.forEach((list, i) => list.forEach((g, k) => {
    const to = aim(result, i, g, g.at), was = k ? aim(result, i, list[k - 1], g.at) : to;
    g.angle = to && was ? hypot(to[0] - was[0], to[1] - was[1]) : 0;
  }));
  return result;
}

const eyesOf = ({ person: { outline } }) => .935 * outline.head.high;
// The direction of a glance against the feet, in degrees to the left and down.
function aim({ people }, i, { to, away }, t, own = trackAt(people[i], t)) {
  if (!own) return null;
  if (away) return [away.yaw, away.pitch];
  const other = trackAt(people[to], clamp(t, people[to].from, people[to].until));
  const dx = other.x - own.x, dz = other.z - own.z, yaw = wrap(atan2(dx, dz) + own.yaw) / DEG;
  return [clamp(yaw, -115, 115), atan2(eyesOf(people[i]) - eyesOf(people[to]), hypot(dx, dz)) / DEG];
}

/**
 * Person `i` at a second, or null when they aren't there: the state of their
 * feet as from `trackAt`, whether they speak, whom they look at, and how far
 * eyes, head and trunk turn against the feet, in degrees to the left and down.
 */
export function sampleGroup(plan, i, t) {
  const track = plan.people[i], own = trackAt(track, t), list = plan.glances[i];
  if (!own) return null;
  const { speaker, addressee } = plan.turns.findLast(({ at, until }) => at <= t && t < until) ?? {};
  const here = { ...own, speaks: speaker === i, addressed: speaker !== undefined && speaker !== i && (addressee ?? i) === i, looksAt: null, eyes: [0, 0], head: [0, 0], trunk: 0 };
  if (!list?.length) return here;
  const value = g => aim(plan, i, g, t, own) ?? [0, 0];
  // On the way in or out the face belongs to the way.
  const { start, plan: way } = track.walks.findLast(({ start }) => start <= t), move = track.moves.findLast(({ at }) => at === start), far = move && (move.why === 'join' || move.why === 'leave' && t >= track.left);
  const free = far ? move.why === 'join' ? smoothstep((t - start - way.duration + 2.2) / 1.2) : 1 - smoothstep((t - start) / .9) : 1;
  const eyes = follow(list, t, { lag: LAG.eyes, long: g => EYES(g.angle), value });
  const head = follow(list, t, { lag: LAG.head, long: g => HEAD(g.angle), value: g => value(g).map(x => x * (g.away ? .55 * HEAD_SHARE : HEAD_SHARE)) });
  const trunk = follow(list, t, { lag: LAG.trunk, long: g => .5 + HEAD(g.angle), value: g => [g.away ? 0 : trunkFor(value(g)[0])] });
  const now = list.findLast(({ at }) => at <= t) ?? list[0];
  return { ...here, looksAt: free > .5 ? now.to ?? null : null, eyes: eyes.map(x => x * free), head: [max(abs(head[0]), abs(trunk[0])) * Math.sign(head[0]) * free, head[1] * free], trunk: trunk[0] * free };
}
