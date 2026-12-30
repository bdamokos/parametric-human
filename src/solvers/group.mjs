// People who stand and talk: where each has their place, who steps aside when
// somebody joins, closes the ring when somebody goes, and looks at whom.
// Planned once from the outlines and a seed. Every question about a second is
// answered from the plan, in any order.
import { randomOf } from './conversation-timing.mjs';
import { asidesOf, bowFor, company, EYES, follow, followed, greetings, HEAD, HEAD_SHARE, LAG, leaning, listenerNods, planGlances, planLeans, planShifts, planTurns, responseAt, trunkFor } from './group-attention.mjs';
import { planLaughs, shareLaughs } from './group-laugh.mjs';
import { alternatives, troubles, wayThrough } from './group-fit.mjs';
import { DISTANCES, faceToFace, gapFor, hides, onRing, outOf, RELATIONS, ringRadius, settle, wrap } from './group-shape.mjs';
import { planRests } from './group-table.mjs';
import { depth, farthest, halfWidth } from './outline.mjs';
import { append, closest, createTrack, outlineAt, placeAt, planOnward, TICK, trackAt, walkAt } from './track.mjs';
import { clamp, DEG, known, smoothstep } from './vectors.mjs';

const { abs, atan2, cos, hypot, max, min, PI, sin } = Math;
// Part of the ring that each shape uses, and how much wider its ring is.
const SHAPES = { circle: {}, facing: {}, corner: { arc: 90, wider: 1.4 }, side: { arc: 34, wider: 2.7 }, half: { arc: 180, wider: 1.15 } };
// Nobody makes room by less than this many metres, comes closer again after
// somebody has left by less than `CLOSE`, or turns their feet for less than
// this many radians.
const STEP = .15, CLOSE = .12, TURN = 30 * DEG;
const AROUND = 112 * DEG;
// Where a gap is wide enough, this many of ten newcomers just stand in it.
const FITS = .6;
// The eyes of somebody of middling height who stands, and how far their belly reaches.
const EYE = 1.58, BELLY = .17;
// Air that has to stay between two people while they move, and as they stand.
const AIR = .006, SPARE = .05, NEAR = .02;
// Somebody who comes within this many metres of the ring is noticed.
const NOTICE = 3.6;
// They look at whoever comes at least this many seconds before their own step,
// or as soon as somebody appears closer than that.
const LOOK = .7;
// A wheelchair turns at most this fast on its way, in radians a second.
const SWING = 1.6;
// The way of a pram through a turn, in metres.
const SWEEP = .6;
// One leg carries, the other foot points out more.
function toesOf(seed) {
  const random = randomOf(seed, 'toes'), held = 2 + 7 * random(), free = 10 + 16 * random();
  return random() < .5 ? { left: held, right: free } : { left: free, right: held };
}

// Whether one of the others is further round than head and shoulders turn.
const angleTo = (p, q) => wrap(atan2(p.x - q.x, q.z - p.z) - p.yaw);
const behind = (p, others) => others.some(q => q !== p && abs(angleTo(p, q)) > AROUND);

// Hands go on with what they do through a step or two.
function onward(track, start, options) {
  const { x, z } = track.walks.at(-1).plan.targetPos, { targetPos: to, waypoints = [] } = options, { outline, support } = track.person;
  const small = !waypoints.length && hypot(to.x - x, to.z - z) < .5 && !outline.grips && !support;
  return planOnward(track, start, { ...small && { armSwing: false }, ...outline.rides && { swing: SWING }, ...options });
}

// Whoever steps aside brings the feet together before they are this far apart
// (m). How many times they do so on the way.
const ASIDE = .3;
const gathers = (from, to) => from.wheels ? 1 : min(3, max(1, Math.ceil(abs((to.x - from.x) * cos(from.yaw) + (to.z - from.z) * sin(from.yaw)) / ASIDE)));

const PERSON = ['arrive', 'from', 'leave', 'to'];

/**
 * `people` come from `describeWalker` or `describeRider`. Someone with `arrive`,
 * a second, walks up from the point `from` and joins. Someone with `leave`, a
 * second, takes leave and walks off to the point `to`. `shape` is 'circle',
 * 'facing', 'corner', 'side' or 'half', and `facing` the side to which a shape
 * is open, in degrees to the left. Without a `shape` they stand in a circle
 * where it fits, and otherwise in whatever shape fits best. `distance` is how
 * far apart they like to stand, in metres from hip to hip, for the group and
 * for each person who has one of their own. `obstacles` are walls { from, to } with the
 * room on their left, and tables { x, z, radius } or { x, z, size, yaw } with
 * `table: true` where people may stand close. Give a high table its `height` and
 * hands come to rest on it. `clear` are ways { from, to, wide }
 * that stay free. `passers` walk past: { person, at, from, to }. `turns` say who
 * speaks: { speaker, at, until, addressee }, with `aside: true` for two who talk
 * beside the others. `laughs` go round: { by, at, until }. Without turns a seed
 * decides on both.
 */
export function planGroup(plan) {
  known(plan, ['people', 'middle', 'shape', 'facing', 'relation', 'distance', 'noise', 'obstacles', 'clear', 'turns', 'laughs', 'passers', 'duration', 'seed'], 'planGroup');
  const { people, shape, relation = 'friends', obstacles = [], clear = [], duration = 60 } = plan;
  if (!Number.isFinite(duration) || duration < 0) throw RangeError('Expected a finite group duration in seconds.');
  if (shape !== undefined && !SHAPES[shape]) throw RangeError(`Unknown shape "${shape}". There are ${Object.keys(SHAPES).join(', ')}.`);
  if (!RELATIONS[relation]) throw RangeError(`Unknown relation "${relation}". There are ${Object.keys(RELATIONS).join(', ')}.`);
  for (const { distance } of [plan, ...people]) if (distance !== undefined && !(distance >= DISTANCES[0] && distance <= DISTANCES[1])) throw RangeError(`Expected a distance of ${DISTANCES.join(' to ')} m, not ${distance}.`);
  for (const { speaker, addressee } of plan.turns ?? []) for (const who of [speaker, addressee ?? speaker]) if (!people[who]) throw RangeError(`A turn names person ${who}. There are 0 to ${people.length - 1}.`);
  for (const { by } of plan.laughs ?? []) if (by !== undefined && !people[by]) throw RangeError(`A laugh names person ${by}. There are 0 to ${people.length - 1}.`);
  if (plan.turns?.some(({ aside, addressee }) => aside && addressee === undefined)) throw RangeError('A turn aside needs an `addressee`.');
  if (shape) return attention(plan, layOut(plan));
  // A circle wherever it fits.
  const circle = layOut({ ...plan, shape: 'circle' });
  let best = { laid: circle, cost: troubles(circle) };
  if (best.cost > 0) for (const way of alternatives(plan, circle)) {
    const laid = layOut({ ...plan, ...way, trial: true }), cost = troubles(laid) + way.cost;
    if (cost < best.cost) best = { laid, cost };
    if (cost <= way.cost) break;
  }
  return attention(plan, best.laid);
}

// Where everybody stands and walks, in one shape around one middle.
function layOut({ people, middle = { x: 0, z: 0 }, shape, facing = 0, relation = 'friends', distance, noise = 60, obstacles = [], clear = [], passers = [], seed = 0, trial = false, stretch = 1 }) {
  const { arc: part = 360, wider = 1 } = SHAPES[shape], arc = part * DEG, open = facing * DEG, random = randomOf(seed, 'places');
  const table = obstacles.find(({ table }) => table), fixed = !!table && hypot(table.x - middle.x, table.z - middle.z) < .3;
  // How somebody stands in a group, drawn once.
  const bell = () => (random() + random() + random() - 1.5) / 1.5;
  const members = people.map((given, i) => {
    const person = given.outline.rides || given.outline.grips || given.support ? given : { ...given, toes: given.toes ?? toesOf(given.seed ?? i) };
    const { outline } = person, { front, behind } = depth(outline), { trunk, hips } = outline, eyes = .935 * outline.head.high, stands = !outline.rides && !outline.grips;
    // Somebody with a distance of their own stands that much nearer or further out.
    const own = given.distance ? given.distance / faceToFace({ relation, distance }) : 1, vary = .28 * min(1, 4 / people.length) * bell();
    return { own, i, person, half: (outline.rides ? 1 : .92) * halfWidth(outline), front, behind, eyes,
      // The tall and the stout keep more room in front of them, a child less.
      loose: own * (stands ? clamp(eyes / EYE, .9, 1.15) : 1) * (1 + (given.distance ? 0 : distance ? .3 : 1) * vary), deep: stands ? max(0, max(trunk.z + trunk.r, hips.z + hips.r) - BELLY) : 0,
      // More of the ring for a chair, so that nobody's back is in front of it.
      wide: (outline.rides ? 1.4 : 1) * (1 + .5 * bell()), off: 25 * DEG * bell(), slow: .5 + .5 * random(), wheels: !!outline.rides };
  });
  // Some groups stand closer than others.
  const usual = max(.9, 1 + .22 * bell()), close = distance ? 1 : usual;
  // Where there is little room, a pram stays where it is like a wheelchair.
  // How often somebody tries again to get in or out.
  const most = trial ? 2 : 4;
  const heavy = m => trial && m.front > .5;
  const anchored = m => ({ ...m, stays: (m.wheels || heavy(m)) && !!m.home && !m.arrives });
  // Wide enough for everybody's shoulders, with a hand's breadth between them.
  const ring = list => {
    const n = list.length, room = list.reduce((sum, { half }) => sum + 2 * half + .08, 0);
    return stretch * max(close * ringRadius(n, { relation, noise, distance }) * (n < 5 || part < 360 ? wider : 1), room / (arc < 2 * PI ? 2 * arc : 2 * PI), fixed && table.radius ? table.radius + .3 : 0);
  };
  const pairs = list => faceToFace({ relation, noise, distance }) * list.reduce((sum, { own }) => sum + own / list.length, 0);
  const solid = obstacles.flatMap(standing), free = clear.flatMap(standing);
  const shaped = (list, wider = 1, closing = false) => {
    // When a place falls empty, share that part of the ring between both
    // neighbours. Keep extra room next to a chair and respect open shapes.
    const sharing = closing && part === 360, eyes = list.map(({ eyes }) => eyes);
    const given = list.map(m => sharing ? { ...m, wide: .75 * (m.wheels ? 1.4 : 1) + .25 * m.wide } : { ...m });
    let found;
    // Whole bodies need more room than their shoulders where hands, knees or
    // wheels come close, so those who would touch get a little more of it.
    for (let round = 0; round < 14; round++) {
      const radius = wider * ring(given);
      const how = { middle: centre, radius, arc: list.length > 1 ? arc : 2 * PI, open, fixed, obstacles, clear, sharing, sight: trial, pair: pairs(list) };
      found = { ...settle(given.map(anchored), how), how, radius };
      // Feet turn the short way round.
      found.places.forEach((p, k) => {
        const { off, yaw = 0 } = list[k];
        p.yaw = yaw + wrap(p.yaw + off - yaw);
        // Nobody turns so far aside that they have one of the others behind them.
        if (behind(p, found.places)) {
          const angles = found.places.filter(q => q !== p).map(q => angleTo(p, q)), most = AROUND - 4 * DEG;
          p.yaw += max(0, max(...angles) - most) + min(0, min(...angles) + most);
        }
      });
      const still = found.places.map((p, k) => createTrack(list[k].person, p));
      let tight = false;
      still.forEach((a, i) => still.slice(0, i).forEach((b, j) => {
        const short = SPARE * (list[i].wheels || list[j].wheels ? 1.8 : 1) - closest(a, [b], 0, 0, 3).gap;
        if (short <= .004) return;
        tight = true;
        for (const m of [given[i], given[j]]) m.half += .55 * short;
      }));
      // Wheels, a pram or a stick may reach further than the shoulders, into a
      // way or a table.
      still.forEach((a, i) => {
        const over = max(-closest(a, solid, 0, 0).gap, (trial ? .03 : .01) - closest(a, free, 0, 0).gap);
        if (over <= .004) return;
        tight = true;
        given[i].more = (given[i].more ?? 0) + over;
      });
      // Whoever hides a face steps out a little further.
      if (trial) found.places.forEach((_, i) => {
        if (list[i].wheels || !hides(i, found.places, eyes, .12)) return;
        tight = true;
        given[i].loose += .05;
      });
      if (!tight) break;
    }
    if (obstacles.length || clear.length) {
      // How much further off their ring they stand than they would in the open.
      const off = ({ middle, places }) => hypot(...places.map((p, k) => hypot(p.x - middle.x, p.z - middle.z) - found.radius * given[k].loose - given[k].deep)) / Math.sqrt(list.length);
      pressed = max(pressed, off(found) - off(settle(given.map(anchored), { ...found.how, obstacles: [], clear: [] })));
    }
    return found;
  };

  let centre = middle, pressed = 0, stuck = false;
  const tracks = [], start = members.filter(({ person }) => person.arrive === undefined), here = new Set(start.map(({ i }) => i));
  if (start.length) {
    // Spread over the ring, not evenly, then settled.
    const radius = ring(start), n = start.length, whole = part === 360, turn = whole ? 2 * PI * random() : 0;
    start.forEach((m, k) => {
      const angle = whole ? turn + 2 * PI * (k + min(.4, 1.6 / n) * bell()) / n : open + PI + arc * (n > 1 ? k / (n - 1) - .5 : 0);
      Object.assign(m, onRing(centre, radius, angle));
    });
    const { middle: at, places } = shaped(start);
    centre = at;
    start.forEach((m, k) => Object.assign(m, places[k], { home: places[k] }));
  }
  for (const m of members) tracks.push(Object.assign(createTrack(m.person, here.has(m.i) ? m : { ...m.person.from ?? { x: 0, z: 0 }, yaw: 0 }), { free: 0, moves: [], ...!here.has(m.i) && { from: Infinity } }));
  const middles = [{ at: -Infinity, ...centre }], notes = people.map(() => []), seenBy = [], late = [];
  const present = t => members.filter(({ i, person }) => (tracks[i].joined ?? (person.arrive === undefined ? -Infinity : Infinity)) <= t && (tracks[i].left ?? Infinity) > t).map(({ i }) => i);
  // Walls and tables are in the way like people who never move.
  const others = track => [...tracks.filter(t => t !== track), ...solid];

  // The second when everybody stands again.
  const settled = () => max(...tracks.map(({ free }) => free));
  // Let somebody walk at the first moment from `earliest` on when nobody is in
  // the way. Returns when they arrive, or null.
  const go = (track, earliest, options, { why, latest = earliest + 5, air = AIR, near = others(track) } = {}) => {
    const { plan } = onward(track, 0, options), begin = max(earliest, track.free);
    // Whoever sets off later is at the same places later.
    const first = { ...track, from: -Infinity, walks: [...track.walks, { start: begin, plan }], placed: new Map() };
    for (let at = begin, later = 0; at <= latest; at += TICK, later++) {
      const walk = { start: at, plan }, trial = { ...track, placed: { has: () => true, get: k => outlineAt(first, k - later) } };
      // Two who already stand closer than that may stay as close.
      const from = Math.floor(at / TICK), now = closest(track, near, from, from).gap;
      const least = min(air, max(0, now - .004));
      if (closest(trial, near, from, Math.ceil(max(at + plan.duration, settled()) / TICK) + 2, NEAR, least).gap < least) continue;
      append(track, walk);
      track.free = at + plan.duration + .1;
      track.moves.push({ at, until: at + plan.duration, why });
      return track.free;
    }
    return null;
  };
  // Ways to take a few steps to a place: straight there, back from the ring and
  // in again, first the feet across and then the turn, or in two halves.
  const waysTo = (m, track, to) => {
    const known = [], out = atan2(m.x - centre.x, m.z - centre.z), { yaw } = m;
    return k => known[k] ??= [
      [to],
      [{ ...onRing({ x: (m.x + to.x) / 2, z: (m.z + to.z) / 2 }, .16, out), yaw }, to],
      [{ x: to.x, z: to.z, yaw }, to],
      [{ ...to, least: 2 }],
    ][m.wheels ? 0 : k].reduce((plans, { x, z, yaw, least = 1 }, i, list) => {
      const from = plans.length ? { ...track, walks: [...track.walks, { start: 0, plan: plans.at(-1) }] } : track;
      return [...plans, onward(from, 0, { targetPos: { x, z }, targetYaw: yaw, speed: .8, ...!m.wheels && { gathers: max(least, gathers({ ...m, ...list[i - 1] }, { x, z })) } }).plan];
    }, []);
  };
  // Those whose place has shifted go there, nearest to `from` first.
  const shift = (standing, places, at, from, why, strict = false) => {
    const all = standing.map((m, k) => ({ m, to: places[k], still: createTrack(m.person, m), there: createTrack(m.person, places[k]) }));
    // A wheelchair doesn't shuffle, it only moves for something that matters.
    for (const o of all) if ((o.m.wheels || heavy(o.m)) && hypot(o.to.x - o.m.x, o.to.z - o.m.z) < .25 && abs(wrap(o.to.yaw - o.m.yaw)) < 45 * DEG && !(trial && behind(o.m, places) && !behind(o.to, places))) o.to = { x: o.m.x, z: o.m.z, yaw: o.m.yaw };
    const waiting = all.filter(({ m, to }) => hypot(to.x - m.x, to.z - m.z) > (why === 'close' ? CLOSE : STEP) || abs(wrap(to.yaw - m.yaw)) > TURN);
    // Nobody stays in a way that has to be free.
    if (free.length) for (const o of all) if (!waiting.includes(o) && closest(o.still, free, 0, 0).gap < 0 && closest(o.there, free, 0, 0).gap >= 0) waiting.push(o);
    // Somebody who would hardly move does so where another needs the room.
    for (const w of waiting) for (const o of all) if (!waiting.includes(o) && !o.m.wheels && closest(w.there, [o.still], 0, 0).gap < .7 * SPARE) waiting.push(o);
    // Nobody keeps one of the others behind them.
    const spots = all.map(o => waiting.includes(o) ? o.to : o.m);
    all.forEach((o, k) => (trial || !o.m.wheels) && !waiting.includes(o) && behind(o.m, spots) && !behind(o.to, spots.with(k, o.to)) && waiting.push(o));
    // Nobody stays in the line between two others.
    const eyes = all.map(o => o.m.eyes), now = () => all.map(o => waiting.includes(o) ? o.to : o.m);
    all.forEach((o, k) => !o.m.wheels && !waiting.includes(o) && hides(k, now(), eyes) && !hides(k, now().with(k, o.to), eyes) && waiting.push(o));
    waiting.sort((a, b) => hypot(a.m.x - from.x, a.m.z - from.z) - hypot(b.m.x - from.x, b.m.z - from.z));
    if (!waiting.length) return true;
    // Everybody sets off a moment after the one before. Where two would touch,
    // one of them waits a little longer. Whoever finds no way stays.
    const first = Math.floor(at / TICK), list = waiting.map(({ m, to }) => {
      const track = tracks[m.i];
      return { m, to, track, ways: waysTo(m, track, to), air: min(AIR, max(0, closest(track, others(track), first, first).gap - .004)) };
    });
    const place = (w, at) => {
      w.at = at;
      w.trial = null;
      let start = at;
      w.walks = w.plans.map(plan => {
        const walk = { start, plan };
        start += plan.duration + .15;
        return walk;
      });
      w.end = start - .05;
    };
    // Smallest gap between two while either moves, kept for as long as both keep
    // their way.
    const end = settled(), between = (a, b) => {
      let gap = a.gaps.get(b.trial);
      if (gap === undefined) {
        gap = closest(a.trial, [b.trial], Math.floor(min(a.at, b.at) / TICK), Math.ceil(max(a.end, b.end, end) / TICK) + 2, NEAR).gap;
        a.gaps.set(b.trial, gap);
        b.gaps?.set(a.trial, gap);
      }
      return gap;
    };
    // The nearest first, then the other way round, then in any order.
    const begin = round => {
      const order = list.map((w, k) => [round > 1 ? random() : round ? -k : k, w]).sort((a, b) => a[0] - b[0]);
      order.forEach(([, w], k) => {
        w.way = round > 1 && random() < .5 ? Math.floor(4 * random()) : w.way ?? (hypot(w.to.x - w.m.x, w.to.z - w.m.z) > .4 ? 3 : 0);
        w.plans = w.ways(w.way);
        place(w, max(at + .3 * w.m.slow + (round ? .5 + .5 * random() : .2 + .4 * random()) * k, w.track.free));
      });
    };
    let left = 0;
    for (let tries = 0; list.length; tries++) {
      if (!(tries % 16)) begin(tries / 16);
      if (tries === (trial ? 48 : 160)) {
        // Leave out whoever is most in the way.
        if (strict) return false;
        if (trial && ++left > 3) return !(stuck = true);
        const [out] = list.splice(list.reduce((most, w, k) => (w.blocked ?? 0) > (list[most].blocked ?? 0) ? k : most, 0), 1);
        if (why === 'join') late.push({ person: out.m.i, at, why: 'room' });
        tries = -1;
        continue;
      }
      for (const w of list) if (!w.trial) Object.assign(w, { trial: { ...w.track, walks: [...w.track.walks, ...w.walks], placed: new Map() }, gaps: new Map() });
      let worst = null;
      for (const w of list) for (const track of others(w.track)) {
        const other = list.find(o => o.track === track), over = w.air - between(w, other ?? { trial: track, at: w.at, end: 0 });
        if (over > 1e-6 && over > (worst?.over ?? 0)) worst = { w, over, other };
      }
      if (!worst) break;
      worst.w.blocked = (worst.w.blocked ?? 0) + 1;
      if (worst.other) {
        const wait = random() < .5 ? worst.other : worst.w;
        place(wait, wait.at + .2 + .3 * random());
      } else {
        // Waiting is no use beside somebody who stays.
        const { w } = worst;
        w.way = (w.way + 1) % 4;
        w.plans = w.ways(w.way);
        place(w, w.at);
      }
    }
    for (const { m, track, walks, to } of list) {
      for (const walk of walks) {
        append(track, walk);
        track.free = walk.start + walk.plan.duration + .1;
        track.moves.push({ at: walk.start, until: walk.start + walk.plan.duration, why });
      }
      Object.assign(m, to, { home: to });
    }
    return true;
  };

  const events = members.flatMap(m => [...m.person.arrive === undefined ? [] : [{ at: m.person.arrive, m, joins: true }], ...m.person.leave === undefined ? [] : [{ at: m.person.leave, m }]])
    .concat(passers.map(passer => ({ at: passer.at, passer }))).sort((a, b) => a.at - b.at);
  // Whoever finds no way in or out tries again a little later.
  const later = event => {
    const k = events.findIndex(({ at }) => at > event.at);
    events.splice(k < 0 ? events.length : k, 0, event);
  };
  // A mere trial ends with the first who finds no way.
  while (events.length && !(trial && (stuck || late.some(({ why }) => why !== 'room')))) {
    const { at, m, joins, passer, tries = 0 } = events.shift();
    const list = members.filter(o => here.has(o.i) && !(joins && o === m));
    if (joins) join(list, m, at, tries);
    else if (m) goes(list, m, at, tries);
    else pass(list, passer, at);
  }

  function join(list, m, at, tries) {
    const track = tracks[m.i], from = tries ? { x: m.x, z: m.z } : m.person.from, radius = ring([...list, m]), angle = tries > 1 && part === 360 && !trial ? atan2(m.x - centre.x, m.z - centre.z) : gapFor(list, centre, { from: through(from, centre, m).at(-1) ?? from, arc, open, rank: trial ? tries : 0, shut: a => heavy(m) && obstacles.some(thing => outOf(thing, onRing(centre, radius + m.front + .3, a), m.half + .3)) });
    Object.assign(m, onRing(centre, radius * 1.1, angle), { arrives: true });
    const found = (!tries && fits(list, m, angle, radius)) || shaped([...list, m], 1 + .06 * tries), place = found.places.at(-1);
    // They come from outside the ring, not along the backs of the others. A
    // wheelchair rolls in the way it will face, so that it comes to rest once.
    const out = atan2(place.x - found.middle.x, place.z - found.middle.z), before = m.wheels ? { x: place.x + .9 * sin(place.yaw), z: place.z - .9 * cos(place.yaw) } : onRing(found.middle, radius + (heavy(m) ? m.front + .3 : .75), out), door = tries ? [] : through(from, before, m), waypoints = [...door, ...offDoor(door, around(door.at(-1) ?? from, clearOf(before, m), found.middle, rim(list, m), null, m))];
    const first = waypoints[0] ?? place;
    if (!tries) Object.assign(track, createTrack(m.person, { x: from.x, z: from.z, yaw: atan2(from.x - first.x, first.z - from.z) }), { moves: [], free: 0 });
    const options = { targetPos: { x: place.x, z: place.z }, targetYaw: place.yaw, waypoints, speed: min(m.person.speed ?? 1.2, 1) }, way = { ...track, walks: [...track.walks, planOnward(track, at, options)], placed: new Map() };
    let seen = at;
    while (seen < at + 30 && (p => hypot(p.x - found.middle.x, p.z - found.middle.z))(trackAt(way, seen)) > NOTICE + radius) seen += TICK;
    const stood = list.map(o => tracks[o.i].moves.length);
    // Where the ring is full, everybody steps back before they move along it.
    if (!shift(list, found.places, seen, place, 'join', true)) {
      const wider = list.map(o => {
        const angle = atan2(o.x - centre.x, o.z - centre.z), d = hypot(o.x - centre.x, o.z - centre.z);
        return { ...o.wheels ? { x: o.x, z: o.z } : aside(onRing(centre, d + .16, angle), o), yaw: o.yaw };
      });
      shift(list, wider, seen - 1.2, place, 'join');
      shift(list, found.places, seen + 1, place, 'join');
    }
    if (!tries) notice(list, m, place, way, max(at, seen), at, stood);
    let there = go(track, at, options, { why: 'join', latest: at + 20 });
    if (there === null) {
      // No way in yet: they stop behind the others, listen from there and step
      // in once there is room.
      if (tries) Object.assign(place, { x: m.edge.x, z: m.edge.z, yaw: m.edge.yaw });
      else {
        // They wait on the same side of a free way as the group.
        const edges = [0, ...trial && clear.length ? [.5, -.5, 1, -1, 1.5, -1.5] : []].map(turn => aside(onRing(found.middle, rim(list, m), out + turn), m)), near = edges.filter(p => clear.every(({ from: a, to: b }) => {
          const side = q => (b.x - a.x) * (q.z - a.z) - (b.z - a.z) * (q.x - a.x);
          return side(p) * side(found.middle) > 0;
        }));
        let edge;
        for (edge of near.length ? near : edges.slice(0, 1)) {
          there = go(track, at, { ...options, targetPos: edge, waypoints: edge === edges[0] ? waypoints.slice(0, -1) : [...door, ...offDoor(door, around(door.at(-1) ?? from, edge, found.middle, rim(list, m), null, m))] }, { why: 'join', latest: at + 20 });
          if (there !== null) break;
        }
        m.edge = Object.assign(place, there === null ? { x: from.x, z: from.z } : edge);
      }
      m.outside = place.x === from.x && place.z === from.z;
      if (tries < most) later({ at: max(at, track.free, ...list.map(o => tracks[o.i].free)) + 1.5, m, joins: true, tries: tries + 1 });
      else late.push({ person: m.i, at, why: 'join' });
    } else m.outside = false;
    Object.assign(m, place, { home: place, arrives: false });
    if (!tries) track.from = at;
    // Whoever waits behind the others belongs to them once in the ring.
    const waits = m.edge && place.x === m.edge.x && place.z === m.edge.z;
    if (!waits || tries === most) track.joined = (there ?? at) - 1.2;
    here.add(m.i);
    centre = found.middle;
    middles.push({ at: max(at, track.joined ?? there ?? at), ...centre });
    if (tries) return;
    // Half of them look up at whoever comes.
    for (const { i, slow } of list) if (random() < .6) notes[i].push({ at: seen - .2 + .8 * slow * random(), until: seen + 1.6 + random(), to: m.i });
  }

  // Whoever steps aside looks at the one who comes before their feet move. The
  // first who has them in view nods, or whoever stands next to the gap.
  function notice(list, m, place, way, seen, at, stood) {
    const p = trackAt(way, seen), steps = list.map((o, k) => ({ i: o.i, far: hypot(o.x - place.x, o.z - place.z), start: tracks[o.i].moves[stood[k]]?.at ?? Infinity, faces: abs(wrap(atan2(p.x - o.x, o.z - p.z) - o.yaw)) < 100 * DEG }));
    steps.sort((a, b) => a.start - b.start || a.far - b.far);
    const nods = steps.find(({ faces }) => faces) ?? steps[0];
    for (const o of steps) if (o === nods || o.start < Infinity) {
      const look = max(at, min(seen, (o === nods ? steps[0] : o).start - LOOK));
      notes[o.i].push({ at: look, until: max(look + 1.1, min(o.start, seen + 1) + .8), to: m.i });
      if (o === nods) seenBy.push({ who: o.i, to: m.i, at: look + .12 });
    }
  }

  // The ring with somebody in one of its gaps while nobody else moves, if they
  // have the room there and like it that way.
  function fits(list, m, angle, radius) {
    if (random() > FITS || m.wheels || m.front > .3 || list.length < 2) return null;
    for (const out of [1, 1.12, 1.25]) {
      const at = onRing(centre, radius * out, angle), place = { ...at, yaw: atan2(at.x - centre.x, centre.z - at.z) + .5 * m.off }, still = createTrack(m.person, place);
      if (obstacles.some(thing => outOf(thing, place, m.half + .1)) || clear.some(way => outOf(way, place, m.half + .05)) || closest(still, [...solid, ...free], 0, 0).gap < 0) continue;
      if (behind(place, list) || list.some(o => (trial || !o.wheels) && !behind(o, list) && behind(o, [place]))) continue;
      if (list.every(o => closest(still, [createTrack(o.person, o)], 0, 0).gap > SPARE)) return { middle: centre, places: [...list.map(({ x, z, yaw }) => ({ x, z, yaw })), place] };
    }
    return null;
  }

  function goes(list, m, at, tries) {
    const track = tracks[m.i], { to } = m.person, rest = list.filter(o => o !== m), out = atan2(m.x - centre.x, m.z - centre.z);
    // The body says it first: a small step back and a turn away from the ring,
    // while the face still belongs to the others.
    const side = Math.sign(wrap(atan2(to.x - m.x, to.z - m.z) - out)) || 1, { walks, free, moves } = track;
    let gone = null;
    // Where shoulders are close they step straight back before they turn.
    // With a wall behind them they go through the middle, once the others have
    // opened the ring for them. A pram or a stick needs more room to come round.
    const ways = m.wheels ? [[0, 0]] : [[.16, 38], [.32, 38], [.32, 0], [.5, 0], [.8, 0], [1.2, 0]].slice(0, m.person.support || m.front > .5 ? 6 : 4);
    for (const [far, turn, inward] of [...ways, ...m.gate ? [[0, 0, true]] : []]) {
      // Nobody walks further back than half a metre in one go.
      const parts = Math.ceil(far / .5), backs = Array.from({ length: parts }, (_, k) => aside(onRing(centre, hypot(m.x - centre.x, m.z - centre.z) + far * (k + 1) / parts, out), m)), back = backs.at(-1) ?? { x: m.x, z: m.z }, lead = (from, list) => {
        const door = through(from, to, m);
        return [...offDoor(door, around(from, door[0] ?? to, centre, rim(rest, m), list, m)), ...door];
      };
      Object.assign(track, { walks: walks.slice(), free, moves: moves.slice(), placed: new Map() });
      let stepped = null;
      if (!m.wheels && !inward) for (const [k, p] of backs.entries()) stepped = go(track, max(at - 2.6 * parts, stepped ?? 0), { targetPos: p, targetYaw: m.yaw - side * turn * (k + 1) / parts * DEG, speed: .8 }, { why: 'leave', latest: at + 2 * k }) ?? stepped;
      gone = go(track, max(at, stepped ?? 0), { targetPos: to, waypoints: inward && m.gate.door ? through(m, to, m) : inward ? [onRing(centre, .1, m.gate.angle), onRing(centre, rim(rest, m), m.gate.angle), ...lead(onRing(centre, rim(rest, m), m.gate.angle), rest)] : lead(back, rest) }, { why: 'leave', latest: at + 8 });
      if (gone !== null) break;
    }
    if (gone === null) {
      // They are still in talk, and go once those beside them have moved.
      Object.assign(track, { walks, free, moves, placed: new Map() });
      delete track.left;
      if (tries < most) {
        // Those next to them give way. With a wall behind them, or if that
        // didn't help, the ring opens, unless a table stands in the middle.
        if (!fixed && (tries > 1 || obstacles.some(thing => outOf(thing, onRing(centre, hypot(m.x - centre.x, m.z - centre.z) + .5, out), m.half)))) m.gate = gate(rest, m, to, .1 + .1 * tries);
        const [door] = through(m, to, m);
        if (trial && door) m.gate = { places: apart(rest, m, door), door };
        shift(rest, m.gate?.places ?? rest.map(o => {
          const angle = atan2(o.x - centre.x, o.z - centre.z), off = wrap(angle - out);
          return { ...abs(off) < 2 && !o.wheels ? aside(onRing(centre, hypot(o.x - centre.x, o.z - centre.z), angle + .16 * (1 + tries) * Math.sign(off)), o) : { x: o.x, z: o.z }, yaw: o.yaw };
        }), at, m, 'leave');
        later({ at: max(...rest.map(o => tracks[o.i].free), at) + 3, m, tries: tries + 1 });
      } else late.push({ person: m.i, at, why: 'leave' });
      return;
    }
    track.left = max(at, track.walks.at(-1).start - .3);
    const { start, plan } = track.walks.at(-1);
    track.until = start + (plan.arrival?.start ?? plan.duration);
    here.delete(m.i);
    for (const { i } of rest) notes[i].push({ at: at - 1.4 + .8 * random(), until: start + .8 + 1.4 * random(), to: m.i });
    if (!rest.length) return;
    const found = shaped(rest, 1, true);
    shift(rest, found.places, start + 1.8 + random(), m, 'close');
    centre = found.middle;
    middles.push({ at: start + 2, ...centre });
  }

  // The others step off the straight way from somebody to a door.
  function apart(rest, m, door) {
    const dx = door.x - m.x, dz = door.z - m.z, l = hypot(dx, dz) || 1, ux = dx / l, uz = dz / l;
    return rest.map(o => {
      const along = clamp((o.x - m.x) * ux + (o.z - m.z) * uz, 0, l), x = o.x - m.x - along * ux, z = o.z - m.z - along * uz, d = hypot(x, z), room = m.half + max(o.half, o.front, o.behind) + (m.wheels || heavy(m) ? .4 : .2);
      const side = Math.sign(x * uz - z * ux) || 1, go = max(0, room - d);
      return go && along > 0 ? { ...aside({ x: o.x + side * uz * go, z: o.z - side * ux * go }, o), yaw: o.yaw } : { x: o.x, z: o.z, yaw: o.yaw };
    });
  }

  // Where the others open the ring most easily for somebody who goes through
  // the middle: who steps aside how far, and which way leads out.
  function gate(rest, m, to, air) {
    const angles = rest.map(o => atan2(o.x - centre.x, o.z - centre.z)).sort((a, b) => a - b), aim = atan2(to.x - centre.x, to.z - centre.z);
    return angles.map((a, k) => {
      const angle = wrap(a + ((angles[(k + 1) % angles.length] - a + 4 * PI) % (2 * PI) || 2 * PI) / 2);
      let cost = .2 * abs(wrap(angle - aim)) + (obstacles.some(thing => outOf(thing, onRing(centre, rim(rest, m), angle), m.half + .1)) ? 20 : 0);
      const places = rest.map(o => {
        // Aside from the way to the middle, or from the way out of it.
        const { x, z, yaw } = o, dx = x - centre.x, dz = z - centre.z, along = dx * sin(angle) + dz * cos(angle) < 0 ? atan2(centre.x - m.x, centre.z - m.z) : angle, aside = dx * cos(along) - dz * sin(along);
        const go = max(0, m.half + o.half + air - abs(aside)) * (Math.sign(aside) || 1), at = { x: x + go * cos(along), z: z - go * sin(along), yaw };
        cost += abs(go) * (o.wheels ? 4 : 1) + (go && obstacles.some(thing => outOf(thing, at, o.behind)) ? 5 : 0);
        return at;
      });
      return { angle, cost, places };
    }).sort((a, b) => a.cost - b.cost)[0];
  }

  function pass(list, { person, from, to }, at) {
    const track = Object.assign(createTrack(person, { ...from, yaw: atan2(from.x - to.x, to.z - from.z) }), { free: 0, moves: [], passes: true });
    // Past the backs, or straight on where that is free and the way round isn't.
    // First whichever keeps the shoulders off the walls and tables.
    const room = halfWidth(person.outline), hits = way => [from, ...way].some((p, i) => {
      const q = way[i] ?? to, parts = Math.ceil(hypot(q.x - p.x, q.z - p.z) / .1);
      return Array.from({ length: parts }, (_, k) => ({ x: p.x + (q.x - p.x) * k / parts, z: p.z + (q.z - p.z) * k / parts })).some(at => obstacles.some(thing => outOf(thing, at, room + .05)));
    });
    const door = through(from, to, { half: room }), ways = [[...offDoor(door, around(from, door[0] ?? to, centre, rim(list, { half: .38 }), list, { half: .38 })), ...door], door].sort((a, b) => hits(a) - hits(b));
    const gone = [1, 10].some(wait => ways.some(waypoints => go(track, at, { targetPos: to, waypoints }, { why: 'pass', latest: at + wait, near: others() }) !== null));
    if (!gone) late.push({ person: tracks.length, at, why: 'pass' });
    track.from = at;
    const { start, plan } = track.walks.at(-1);
    track.until = start + (plan.arrival?.start ?? plan.duration);
    tracks.push(track);
  }

  // Move a point on somebody's way so far from walls and tables that their arms
  // can swing there.
  function clearOf(p, { half, person }, room = half + .13) {
    // A stick swings out further than an arm.
    if (trial && person?.support) room += .08;
    for (const thing of obstacles) {
      const out = outOf(thing, p, room);
      if (out) Object.assign(p, { x: p.x + out[0], z: p.z + out[1] });
    }
    return p;
  }
  // The same for somebody who stops there. They leave the ways free as well.
  function aside(p, m) {
    const room = max(m.half, m.behind);
    for (let k = 0; k < 4; k++) for (const way of clear) {
      const out = outOf(way, clearOf(p, m, room + .13), room + .05);
      if (out) Object.assign(p, { x: p.x + out[0], z: p.z + out[1] });
    }
    return clearOf(p, m, room + .13);
  }
  // Through a door where a wall is between two points.
  function through(a, b, { half, front = 0 }) {
    const room = max(.5, half + .1, front);
    // A pram has come round before its front is in the door.
    return wayThrough(a, b, { obstacles, clear, room, before: front > .5 ? front + SWEEP : room });
  }
  // No turn right beside the points that lead through a door.
  function offDoor(door, points) {
    return points.filter(p => door.every(q => hypot(p.x - q.x, p.z - q.z) > .35));
  }
  // How far from the middle somebody walks past all backs.
  function rim(list, { half }) {
    // Whoever found no way in yet stands elsewhere.
    const near = list.filter(o => !(trial && o.outside));
    return max(...(near.length ? near : list).map(o => hypot(o.x - centre.x, o.z - centre.z) + o.behind)) + half + .2;
  }
  // The way from `a` to `b` round the ring. With a `list` it leads past those
  // people for somebody as wide as `m`, without one to a place on the ring.
  function around(a, b, c, r, list, m) {
    const dx = b.x - a.x, dz = b.z - a.z, l = hypot(dx, dz) || 1, u = clamp(((c.x - a.x) * dx + (c.z - a.z) * dz) / (l * l), 0, 1), near = hypot(a.x + u * dx - c.x, a.z + u * dz - c.z), end = list ? [] : [b];
    const free = o => {
      const v = clamp(((o.x - a.x) * dx + (o.z - a.z) * dz) / (l * l), 0, 1);
      return v === 0 || hypot(a.x + v * dx - o.x, a.z + v * dz - o.z) > m.half + max(o.half, o.behind) + .1;
    };
    if (near >= r - .1 || (u <= .02 || u >= .98) && (!list || list.every(free))) return end;
    // Along the circle, on the side that is shorter and free.
    const one = atan2(a.x - c.x, a.z - c.z), two = atan2(b.x - c.x, b.z - c.z), way = wrap(two - one) || .01;
    const ways = [way, way - Math.sign(way) * 2 * PI].map(turn => {
      const lead = min(.45 * abs(turn), Math.acos(clamp(r / hypot(a.x - c.x, a.z - c.z), -1, 1))), tail = min(.45 * abs(turn), Math.acos(clamp(r / hypot(b.x - c.x, b.z - c.z), -1, 1))), first = one + Math.sign(turn) * lead, last = one + turn - Math.sign(turn) * tail, count = max(1, Math.round(abs(last - first) / .6)), points = [];
      let cost = abs(turn);
      for (let k = 0; k <= count; k++) {
        const p = onRing(c, r, first + (last - first) * k / count);
        // Along a wall rather than into it, where that leaves room enough.
        const { x, z } = p;
        clearOf(p, m);
        cost += 4 * hypot(p.x - x, p.z - z);
        // Between a wall and the backs of the others there may be no way.
        if (hypot(p.x - c.x, p.z - c.z) < r - .3) cost += 10;
        points.push(p);
      }
      return { points, cost };
    }).sort((p, q) => p.cost - q.cost);
    return [...ways[0].points, ...end];
  }

  return { tracks, middles, notes, seenBy, late, present, solid, free, clear, pressed, stuck, shape: shape === 'circle' && people.length === 2 ? 'facing' : shape, facing };
}

// What everybody says, looks at and does on their places.
function attention(plan, { tracks, middles, notes, seenBy, late, present, solid, shape, facing }) {
  const { people, obstacles = [], duration = 60, seed = 0 } = plan;
  const turns = plan.turns ?? planTurns({ present, place: (i, t) => placeAt(tracks[i], t), duration, seed }), asides = asidesOf(turns);
  const result = { kind: 'group', people: tracks, turns, asides, shape, facing, middles, present, duration, late };
  result.responses = greetings(result, notes, seenBy, (i, to, t) => aim(result, i, { to }, t)[0]);
  result.glances = people.map((_, i) => planGlances(i, followed(turns, asides, i), { present: t => company(asides, i, t, present), duration, seed, notes: notes[i] })
    // A look that ends as it begins is none.
    .filter((g, k, list) => !(list[k + 1]?.at < g.at + .1)));
  result.shifts = planShifts(turns, { count: people.length, present, duration, seed });
  result.laughs = shareLaughs(plan.laughs ?? (plan.turns ? [] : planLaughs(turns, { duration, seed })), { count: people.length, present, seed });
  listenerNods({ ...result, seed });
  result.leans = planLeans(turns, { asides, count: people.length, duration, seed });
  // How far each glance turns, which decides how long it takes.
  result.glances.forEach((list, i) => list.forEach((g, k) => {
    const to = aim(result, i, g, g.at), was = k ? aim(result, i, list[k - 1], g.at) : to;
    g.angle = hypot(to[0] - was[0], to[1] - was[1]);
  }));
  const tables = obstacles.filter(({ table, height }) => table && height);
  result.rests = people.map((_, i) => tables.length ? planRests(tracks[i], i, tables, { from: tracks[i].from ?? 0, duration, seed }) : []);
  // From here on whoever asks a track sees heads and shoulders turned, too.
  tracks.forEach((track, i) => i < people.length && (track.turned = (t, own) => attend(result, i, t, own)));
  makeRoom(tracks, solid, Math.ceil(duration / TICK));
  return result;
}

const eyesOf = ({ person: { outline } }) => .935 * outline.head.high;
// The direction of a glance against the feet, in degrees to the left and down.
function aim({ people }, i, { to, away }, t, own = placeAt(people[i], t)) {
  if (away) return [away.yaw, away.pitch];
  const other = placeAt(people[to], clamp(t, people[to].from, people[to].until));
  const dx = other.x - own.x, dz = other.z - own.z, yaw = wrap(atan2(dx, dz) + own.yaw) / DEG;
  // Nobody looks at what is behind them, or the look would leap from side to side.
  const far = abs(yaw);
  return [far < 115 ? yaw : Math.sign(yaw) * 115 * (180 - far) / 65, atan2(eyesOf(people[i]) - eyesOf(people[to]), hypot(dx, dz)) / DEG];
}

// Shoulders turn less where an elbow would meet somebody or a wall. `room` is
// the share that is left to each person, for every tick.
function makeRoom(tracks, solid, ticks) {
  const gapsOf = (a, list) => () => Float32Array.from({ length: ticks + 1 }, (_, k) => closest(a, list, k, k).gap);
  const shares = tracks.map(() => new Float32Array(ticks + 1).fill(1)), pairs = tracks.flatMap((a, i) => [...tracks.slice(0, i).map((b, j) => ({ i, j, gaps: gapsOf(a, [b]) })), ...solid.length ? [{ i, j: i, gaps: gapsOf(a, solid) }] : []]);
  const turns = tracks.map(({ turned }) => turned), place = turn => tracks.forEach((track, i) => Object.assign(track, { placed: new Map(), turned: turn && turns[i] }));
  place(false);
  for (const pair of pairs) pair.before = pair.gaps();
  // Shoulders that give way to one neighbour can come closer to another, so
  // look again at whoever turned less.
  let changed = new Set(tracks.keys());
  for (let round = 0; changed.size && round < 6; round++) {
    place(true);
    const now = new Set();
    for (const { i, j, before, gaps } of pairs) if (changed.has(i) || changed.has(j)) gaps().forEach((gap, k) => {
      if (gap < min(AIR, before[k]) - 1e-6) for (const who of [i, j]) if (shares[who][k] > 0) {
        shares[who][k] = round ? 0 : .5;
        now.add(who);
      }
    });
    for (const i of now) tracks[i].room = eased(shares[i]);
    changed = now;
  }
  place(true);
}
// The least of half a second to both sides, without corners.
const WIDE = 5;
function eased(list) {
  const at = k => list[clamp(k, 0, list.length - 1)], span = [...Array(2 * WIDE + 1).keys()].map(k => k - WIDE);
  const least = list.map((_, k) => min(...span.map(d => at(k + d)))), near = k => least[clamp(k, 0, least.length - 1)];
  return least.map((_, k) => span.reduce((sum, d) => sum + near(k + d), 0) / span.length);
}
// A wall or a table as outlines that stay, in pieces of at most a metre.
const LOW = 0, HIGH = 2.5, TOP = [.68, .76];
function standing({ from, to, x, z, radius, size, yaw = 0, wide }) {
  const still = bar => {
    const x = (bar[0] + bar[2]) / 2, z = (bar[1] + bar[3]) / 2, parts = Object.assign([bar], { x, z, far: farthest([bar], x, z) });
    return { from: -Infinity, until: Infinity, placed: { has: () => true, get: () => parts } };
  };
  if (from) {
    const n = Math.ceil(hypot(to.x - from.x, to.z - from.z)), at = u => [from.x + (to.x - from.x) * u, from.z + (to.z - from.z) * u];
    return Array.from({ length: n }, (_, k) => still([...at(k / n), ...at((k + 1) / n), wide ? wide / 2 : .005, LOW, HIGH]));
  }
  if (radius) return [still([x, z, x, z, radius, ...TOP])];
  // As thick as its short side, along the long one.
  const [w, l] = size, thick = min(w, l) / 2, long = max(w, l) / 2 - thick, along = w > l ? yaw : yaw + PI / 2, n = Math.ceil(long) || 1;
  return Array.from({ length: n }, (_, k) => still([-1, 1].flatMap(s => { const u = -long + 2 * long * (k + (s + 1) / 2) / n; return [x + u * cos(along), z + u * sin(along)]; }).concat(thick, ...TOP)));
}
const roomAt = ({ room }, t) => {
  if (!room) return 1;
  const x = clamp(t / TICK, 0, room.length - 1), k = Math.floor(x), next = room[min(k + 1, room.length - 1)];
  return room[k] + (next - room[k]) * smoothstep(x - k);
};

const ELSEWHERE = { nod: 0, looksAt: null, free: 0, eyes: [0, 0], head: [0, 0], trunk: 0, lean: 0, tilt: 0, bow: 0 };
// How far eyes, head and trunk of person `i` turn against the feet. `ahead` is
// where the way alone would have the face, in radians to the right.
function attend(plan, i, t, own) {
  const track = plan.people[i], list = plan.glances[i];
  if (!list?.length) return { ...ELSEWHERE, ahead: own.head ?? own.yaw };
  // On the way in or out the face belongs to the way.
  const { start, plan: way } = walkAt(track, t), move = track.moves.findLast(({ at }) => at === start), far = move && (move.why === 'join' && track.joined !== undefined && move === track.moves[0] || move.why === 'leave' && track.left !== undefined && move === track.moves.at(-1));
  const waits = track.joined !== undefined && t < track.moves[0]?.at && track.person.arrive !== undefined;
  const free = waits ? 0 : far ? move.why === 'join' ? smoothstep((t - start - way.duration + 2.2) / 1.2) : 1 - smoothstep((t - start) / .9) : 1;
  const value = g => aim(plan, i, g, t, own);
  const eyes = follow(list, t, { lag: LAG.eyes, long: g => EYES(g.angle), value });
  const head = follow(list, t, { lag: LAG.head, long: g => HEAD(g.angle), value: g => value(g).map(x => x * (g.away ? .55 * HEAD_SHARE : HEAD_SHARE)) });
  const trunk = follow(list, t, { lag: LAG.trunk, long: g => .5 + HEAD(g.angle), value: g => g.away ? [0, 0] : [trunkFor(value(g)[0], g.near), bowFor(value(g)[1])] });
  const now = list.findLast(({ at }) => at <= t) ?? list[0], [lean, tilt] = leaning(plan.leans[i], t).map(x => x * free);
  const nod = free * responseAt(plan.responses[i], t);
  return { nod, looksAt: free > .5 ? now.to ?? null : null, free, ahead: own.head ?? own.yaw, eyes: eyes.map(x => x * free), head: [head[0] * free, head[1] * free + nod], trunk: trunk[0] * free * roomAt(track, t), lean, tilt, bow: trunk[1] * free };
}

/**
 * Person `i` at a second, or null when they aren't there: the state of their
 * feet as from `trackAt`, whether they speak, whom they look at, and how far
 * eyes, head and trunk turn against the feet, in degrees to the left and down.
 * `lean` is how far they lean in, `tilt` how far the head tilts to the left and
 * `bow` how far they bend to somebody who sits or is small.
 */
export function sampleGroup(plan, i, t) {
  const own = trackAt(plan.people[i], t);
  if (!own) return null;
  const { turned = ELSEWHERE, ...feet } = own, now = plan.turns.filter(({ at, until }) => at <= t && t < until), near = company(plan.asides, i, t, plan.present);
  return { ...feet, speaks: now.some(({ speaker }) => speaker === i), addressed: now.some(({ speaker, addressee = i }) => speaker !== i && addressee === i && near.includes(speaker)), ...turned };
}
