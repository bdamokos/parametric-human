// People who wait in line. The one in front decides, so the line is planned
// from its head to its tail, once. Everybody then knows where they stand, step
// and stop at any second.
import { HANDLING } from './bag.mjs';
import { sampleMotorNoise } from './motor-variability.mjs';
import { canTurn, depth, halfWidth } from './outline.mjs';
import { append, burden, closest, createTrack, planOnward, TICK } from './track.mjs';
import { hangs, planShifts, planSteps, planWaits } from './waiting.mjs';
import { clamp, known } from './vectors.mjs';


// A line of straight pieces through `points`, by the distance from its start.
export function polyline(points) {
  const at = [0];
  for (let i = 1; i < points.length; i++) at.push(at[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z));
  const piece = s => {
    let i = 0;
    while (i < points.length - 2 && s > at[i + 1]) i++;
    return i;
  };
  return {
    length: at.at(-1), at,
    // The last piece goes on for as long as the line needs.
    point(s) {
      const i = piece(s), a = points[i], b = points[i + 1], u = (s - at[i]) / (at[i + 1] - at[i]);
      return { x: a.x + (b.x - a.x) * u, z: a.z + (b.z - a.z) * u };
    },
    // Which way someone faces who walks towards the start.
    back(s) {
      const i = piece(s), a = points[i], b = points[i + 1];
      return Math.atan2(b.x - a.x, a.z - b.z);
    },
  };
}

// How a person queues, drawn once from their seed: the room they leave to the
// one ahead, the gap that makes them step up, and how soon they notice it.
function habits({ seed = 0, room, patience, notice }) {
  const draw = channel => clamp(sampleMotorNoise(0, { seed, channel }).value, -2, 2);
  return {
    room: room ?? .20 + .05 * draw(201),
    patience: patience ?? .26 + .06 * draw(202),
    notice: notice ?? .9 + .25 * draw(203),
  };
}

// Nobody stands quite in line. At every place people stop a little to one side
// and face a little away from the one ahead, and two who belong together turn
// to each other. In metres to the own left and in radians to the right.
function stray({ seed = 0, outline, bag, lifts }, k, towards) {
  const draw = channel => clamp(sampleMotorNoise(7.3 * k, { seed, channel }).value, -2, 2), turn = draw(204);
  // Who steers or leans on something keeps straight behind it.
  if (!canTurn(outline) && !bag) return { aside: 0, turn: 0 };
  // Keep the pack in the path of both shoes on the next step up.
  if (bag && !lifts) return { aside: .015 * draw(205), turn: .035 * turn };
  return towards ? { aside: 0, turn: -towards * (.45 + .12 * turn) } : { aside: .055 * draw(205), turn: .1 * turn + .11 * turn * Math.abs(turn) };
}

// Metres per second behind a bag that is pushed on with the foot.
const NUDGE = .7;

// Smallest gaps between two in a line, in metres: on the move, for sleeves of
// a pair, and standing, where the line bends and shoulders sway.
const AIR = .06, BRUSH = -.03, CLEAR = .05;
// The last step before a stop, and how much longer steps are for each metre
// before it, as shares of the leg.
const LAST = .4, SHORTER = .4;
// What rolls behind a hand swings round when they turn to leave: room for that.
const SWING = .1;

/**
 * `people` from the head of the line to its tail, each with an `outline`, a
 * `legLength` and a `seed`. Someone with `beside`, the index of the one before
 * them, stands next to that person and goes where they go. Someone with
 * `arrive` joins at that second, along `entrance` and then the path.
 * `path` leads from the counter to the end of the line, `exit` from the counter
 * to where served people leave the scene. `service(i)` is how long person i
 * stands at the counter, in seconds, and `apart` the extra room the next one
 * leaves behind whoever is served.
 */
export function planQueue(plan) {
  known(plan, ['people', 'path', 'exit', 'entrance', 'service', 'apart', 'duration'], 'planQueue');
  const { people, path, exit, entrance, service = 30, apart = .35, duration = 120 } = plan;
  const line = polyline(path), serve = typeof service === 'function' ? service : () => service, tracks = [];
  const at = s => ({ ...line.point(s), yaw: line.back(s) }), { cos, sin } = Math;
  // Companions stand on the side that is further from the rest of the line.
  const roomier = ({ side }) => {
    if (side) return side === 'left' ? 1 : -1;
    const sum = side => {
      let least = Infinity;
      for (let s = .2; s < line.length; s += .4) for (let o = .2; o < line.length; o += .4) if (Math.abs(o - s) > 2) {
        const p = at(s), q = line.point(o);
        least = Math.min(least, Math.hypot(p.x + side * .8 * cos(p.yaw) - q.x, p.z + side * .8 * sin(p.yaw) - q.z));
      }
      return least;
    };
    return sum(1) >= sum(-1) ? 1 : -1;
  };
  // Which side of whoever is served the way out lies on, 1 for the left.
  const out = exit ? (({ x, z, yaw }, p, q = p) => Math.sign(((p.x + q.x) / 2 - x) * cos(yaw) + ((p.z + q.z) / 2 - z) * sin(yaw)))(at(0), ...exit) : 0;
  // Those who came together keep to the pace of the slowest.
  const head = i => people[i].beside < i ? head(people[i].beside) : i, paces = new Map();
  people.forEach(({ speed }, i) => speed && paces.set(head(i), Math.min(speed, paces.get(head(i)) ?? Infinity)));
  let last = null, served = 0;
  people.forEach((person, i) => {
    const { room, patience, notice } = habits(person), body = depth(person.outline), swings = person.outline.things?.some(({ trail }) => trail) ? SWING : 0, mate = tracks[person.beside], ahead = mate ? null : last;
    if (person.beside !== undefined && !mate) throw RangeError('`beside` is the index of someone earlier in the line');
    const near = tracks.slice(Math.max(0, i - 12), i).filter(track => track !== mate && track.moves.length), usual = paces.get(head(i)), speed = person.pace ?? Math.min(usual ?? 1.2, 1.1);
    // Whoever sits does not hang forward with the one who stands behind them.
    const space = ahead ? body.front + ahead.behind + room + (ahead.person.outline.rides ? hangs(person) : 0) : 0, side = mate ? mate.side ?? roomier(person) : 1, off = mate ? mate.off + side * (mate.half + halfWidth(person.outline) + AIR + .04) : 0;
    const pair = people[i + 1]?.beside === i, towards = mate ? -side : pair ? roomier(people[i + 1]) : 0;
    const place = (s, share = 0, k = 0, beside = 0) => {
      const { x, z, yaw } = at(s), { aside, turn } = share ? stray(person, k, towards) : { aside: 0, turn: 0 }, out = off + beside + share * aside;
      return { x: x + out * cos(yaw), z: z + out * sin(yaw), yaw: yaw + share * turn };
    };
    // Whoever stands right before this one, with everybody at their side.
    const company = mate ? mate.company : near.filter(track => { for (let t = track; t; t = t.mate) if (t === ahead) return true; return false; });
    // Whether somebody comes too close to one who stands from tick `a` to `b`.
    // Others may still come round a corner. Those who leave are left out after
    // `soon`, when this one has moved up as well, or a little later if a case
    // swings round behind them.
    const crowded = (still, others, air, a, b, soon = a, known = new Map()) => {
      for (let k = a; k <= b; k++) {
        const key = 2 * k + (k <= soon);
        if (!known.has(key)) known.set(key, closest(still, others.filter(({ moves, swings }) => k <= soon + (swings ? 15 : 0) || !moves.at(-1).leaves || moves.at(-1).start > k * TICK), k, k, air).gap < air);
        if (known.get(key)) return true;
      }
      return false;
    };
    // Whether there is room to stand from the second `from` on, also for those
    // ahead to walk away.
    const roomy = (spot, from, who = person) => {
      const still = createTrack(who, spot), a = Math.ceil(from / TICK), b = a + 300;
      return !crowded(still, company, CLEAR + room / 3, a, a) && !crowded(still, near, AIR, a, b) && !(mate && crowded(still, [mate], BRUSH, a, b));
    };
    // Whoever stands next to this one needs room as well.
    const both = (s, from) => roomy(place(s), from) && (!pair || roomy(place(s, 0, 0, towards * (halfWidth(person.outline) + halfWidth(people[i + 1].outline) + AIR + .04)), from, people[i + 1]));
    // As much out of line as that leaves room for.
    const settled = (s, from) => (s ? [1, .6, .3] : []).map(share => place(s, share, track?.moves.length)).find(spot => roomy(spot, from)) ?? place(s);
    // Where this one stands once the one ahead stands at `s`.
    const behind = s => s + space + (s ? 0 : apart);
    let track, s, free = 0, since = -Infinity;
    const stand = spot => {
      track = Object.assign(createTrack(person, spot), { behind: body.behind + swings, swings, off, side: mate && side, company, half: halfWidth(person.outline), served: null, moves: [] });
    };
    // Walk as soon as nobody is in the way, from `earliest` on.
    const go = (move, earliest, options, soon = duration) => {
      // A bag goes along in the hand, or over the floor before the feet.
      const lifted = move.leaves || move.from === null || person.lifts, bag = person.bag && (lifted ? { bag: move.leaves ? 'carry' : 'floor', sets: !move.leaves } : { bag: 'push' });
      // The steps get shorter before a stop, so that nobody lunges into it.
      const from = track.walks.at(-1).plan.targetPos, way = polyline([from, ...options.waypoints ?? [], options.targetPos]).length, legs = person.legLength, gentle = !move.leaves && !person.outline.rides && burden(person, s => ({ maxStep: legs * (LAST + SHORTER * Math.max(0, way - s)) }));
      const { plan } = planOnward(track, 0, { ...gentle, ...options, ...bag && !lifted && { armSwing: undefined, speed: Math.min(NUDGE, options.speed) } });
      const { targetPos, targetYaw } = plan, still = createTrack(person, { ...targetPos, yaw: targetYaw, feet: plan.feet }), mates = mate ? [mate] : [], known = [new Map(), new Map()];
      // Whoever moves their bag by hand takes it up first.
      for (let start = Math.max(earliest, free) + (bag && person.lifts && move.from ? HANDLING : 0); start < duration; start += TICK) {
        const walk = { start, plan, ...bag }, end = start + plan.duration, from = Math.ceil(start / TICK), there = Math.ceil(end / TICK) + 1;
        // Those who belong together may brush each other's sleeves.
        const last = Math.ceil((end + 20) / TICK), next = Math.min(last, Math.ceil(soon / TICK));
        if (!move.leaves && (crowded(still, near, AIR, there, last, next, known[0]) || crowded(still, mates, BRUSH, there, last, there, known[1]))) continue;
        const trial = { ...track, walks: [...track.walks, walk], placed: new Map() };
        if (closest(trial, near, from, there).gap < AIR || mate && closest(trial, mates, from, there).gap < BRUSH) continue;
        append(track, walk);
        track.moves.push({ ...move, start, end });
        free = bag && lifted ? end + HANDLING : end - .5;
        return true;
      }
      return false;
    };
    // Feet come to rest a little differently each time, so there may be room
    // only a hand further back.
    const back = [0, .05, .1, .15], step = (to, earliest, next) => back.some(more => {
      const at = to + more, goal = settled(at, earliest + 4), waypoints = off ? [] : line.at.filter(a => a > at + .15 && a < s - .15).reverse().map(a => line.point(a));
      if (more && !(to && s - at > patience) || !go({ from: s, to: at }, earliest, { targetPos: goal, targetYaw: goal.yaw, waypoints, speed }, next)) return false;
      s = at;
      return true;
    });

    if (person.arrive !== undefined) {
      const start = Math.max(0, person.arrive), [first, ...rest] = entrance ?? [];
      if (!first) throw RangeError('Someone who arrives needs an `entrance`');
      const next = rest[0] ?? at(line.length), yaw = Math.atan2(first.x - next.x, next.z - first.z);
      stand({ x: first.x + off * cos(yaw), z: first.z + off * sin(yaw), yaw });
      s = mate ? mate.moves[0]?.to : 0;
      let plans = 0, when = start;
      // The line moves while they walk up to it.
      if (ahead) do {
        s = behind(0);
        const was = ahead.moves.filter(m => m.start <= when).at(-1) ?? ahead.moves[0];
        s = was.leaves ? 0 : behind(was.to);
        when = start + (Math.hypot(first.x - next.x, first.z - next.z) + Math.max(0, line.length - s)) / speed;
      } while (++plans < 3);
      if (ahead) for (const was = ahead.moves.filter(m => m.start <= when).at(-1) ?? ahead.moves[0], k = Math.ceil(Math.max(when, was.end) / TICK); s < line.length + 5; s += .03)
        if (closest(createTrack(person, place(s)), company, k, k, CLEAR + room / 3).gap >= CLEAR + room / 3) break;
      since = when;
      const later = (mate ?? ahead)?.moves.find(m => m.start > when)?.start + notice;
      const comes = more => {
        const goal = settled(s + more, when + 4), waypoints = [...rest, ...line.at.filter(a => a > s + more + .4).reverse().map(a => line.point(a))];
        if (!go({ from: null, to: s + more }, Math.max(start, (ahead?.moves[0].start ?? 0) + 1), { targetPos: goal, targetYaw: goal.yaw, waypoints, speed: usual ?? 1.25 }, later || duration)) return false;
        s += more;
        return true;
      };
      if (s === undefined || !(mate || !s ? [0] : back).some(comes)) track.from = Infinity;
      // They come into view on the move.
      else track.from = track.moves[0].start + 1;
    } else {
      s = mate ? mate.moves[0].to : ahead ? behind(ahead.moves[0].to) : 0;
      // Stand clear of the one ahead also where the line bends.
      while (ahead && !both(s, 0) && s < line.length + 5) s += .03;
      stand(settled(s, 0));
      track.moves.push({ start: -Infinity, end: -Infinity, from: s, to: s });
    }
    tracks.push(track);

    const lead = mate ?? ahead;
    if (lead && track.from < Infinity) for (const [k, move] of lead.moves.entries()) {
      if (!k) continue;
      if (move.start < since || move.leaves && mate) continue;
      const to = mate ? move.to : move.leaves ? 0 : behind(move.to);
      if (s - to > (mate || to === 0 ? .02 : patience) && !step(to, move.start + (mate ? .25 * notice : notice), lead.moves[k + 1]?.start + notice || duration)) break;
    }
    // Served, and away.
    if (s === 0 && exit && track.from < Infinity) {
      const { end } = track.moves.at(-1), start = mate ? mate.served?.[1] ?? Infinity : Math.max(0, end) + serve(i);
      track.served = mate ? mate.served : [Math.max(0, end), start];
      const beside = exit.map((p, k) => {
        const a = exit[k - 1] ?? at(0), h = Math.hypot(p.x - a.x, p.z - a.z) || 1, side = Math.min(h / 2, off);
        return { x: p.x + side * (p.z - a.z) / h, z: p.z - side * (p.x - a.x) / h };
      });
      // The one nearer to the way out goes first.
      const first = mate ? mate.side ?? side : pair ? people[i + 1].side ? (people[i + 1].side === 'left' ? 1 : -1) : roomier({}) : 0;
      const leave = { targetPos: beside.at(-1), waypoints: beside.slice(0, -1), ...usual && { speed: usual } }, depart = earliest => {
        if (!(start < duration) || !go({ from: 0, to: null, leaves: true }, earliest, leave)) return;
        const { start: left, plan } = track.walks.at(-1);
        track.until = left + plan.arrival.start;
      };
      free = Math.max(mate ? free : 0, person.bag ? (track.moves.at(-1).from === null ? HANDLING : 0) + Math.max(0, end) + HANDLING : 0);
      if (pair && first === out) track.follow = companion => { near.push(companion); depart(companion.moves.at(-1).start + .9); };
      else depart(start + (mate && first !== out ? .2 : 0));
      if (mate?.follow && track.moves.at(-1).leaves) mate.follow(track);
      served++;
    }
    // The next one stands behind the whole company.
    if (mate) for (let m = mate; m; m = m.mate) m.behind = Math.max(m.behind, track.behind);
    else if (track.from < Infinity) last = track;
    track.mate = mate;
  });
  // Some who arrive find no room before the end.
  const there = tracks.filter(({ from }) => from < Infinity);
  planWaits(there, duration, path[0]);
  planSteps(there, duration);
  planShifts(there, duration);
  return { kind: 'queue', people: tracks, duration, served };
}

// The smallest gap between any two people, sampled over the whole plan.
export function closestPair({ people, duration }) {
  let best = { gap: Infinity };
  people.forEach((track, i) => {
    const found = closest(track, people.slice(0, i), 0, Math.floor(duration / TICK), Infinity);
    if (found.gap < best.gap) best = { gap: found.gap, time: found.time, pair: [people.indexOf(found.who), i] };
  });
  return best;
}
