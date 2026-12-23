// People who wait in line. The one in front decides, so the line is planned
// from its head to its tail, once. Everybody then knows where they stand, step
// and stop at any second.
import { sampleMotorNoise } from './motor-variability.mjs';
import { depth, halfWidth } from './outline.mjs';
import { append, closest, createTrack, planOnward, TICK } from './track.mjs';
import { planWaits } from './waiting.mjs';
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

// Smallest gaps between two in a line, in metres: on the move, for sleeves of
// a pair, and standing, where the line bends and shoulders sway.
const AIR = .06, BRUSH = -.03, CLEAR = .05;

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
  let last = null, served = 0;
  people.forEach((person, i) => {
    const { room, patience, notice } = habits(person), body = depth(person.outline), mate = tracks[person.beside], ahead = mate ? null : last;
    if (person.beside !== undefined && !mate) throw RangeError('`beside` is the index of someone earlier in the line');
    const near = tracks.slice(Math.max(0, i - 12), i).filter(track => track !== mate), speed = person.pace ?? Math.min(person.speed ?? 1.2, 1.1);
    const space = ahead ? body.front + ahead.behind + room : 0, side = mate ? mate.side ?? roomier(person) : 1, off = mate ? mate.off + side * (mate.half + halfWidth(person.outline) + AIR + .01) : 0;
    const place = s => {
      const { x, z, yaw } = at(s);
      return { x: x + off * cos(yaw), z: z + off * sin(yaw), yaw };
    };
    // Where this one stands once the one ahead stands at `s`.
    const behind = s => s + space + (s ? 0 : apart);
    let track, s, free = 0, since = -Infinity;
    const stand = spot => {
      track = Object.assign(createTrack(person, spot), { behind: body.behind, off, side: mate && side, half: halfWidth(person.outline), served: null, moves: [] });
    };
    // Walk as soon as nobody is in the way, from `earliest` on.
    const go = (move, earliest, options, next = duration) => {
      const { plan } = planOnward(track, 0, options);
      for (let start = Math.max(earliest, free); start < duration; start += TICK) {
        const walk = { start, plan }, end = start + plan.duration, trial = { ...track, walks: [...track.walks, walk], placed: new Map() };
        const span = [Math.ceil(start / TICK), Math.ceil(Math.max(end, Math.min(next, end + 20)) / TICK)];
        // Those who belong together may brush each other's sleeves.
        if (closest(trial, near, ...span).gap < AIR || mate && closest(trial, [mate], ...span).gap < BRUSH) continue;
        append(track, walk);
        track.moves.push({ ...move, start, end });
        free = end - .5;
        return true;
      }
      return false;
    };
    const step = (to, earliest, next) => {
      const goal = place(to), waypoints = off ? [] : line.at.filter(a => a > to + .15 && a < s - .15).reverse().map(a => line.point(a));
      const went = go({ from: s, to }, earliest, { targetPos: goal, targetYaw: goal.yaw, waypoints, speed }, next);
      if (went) s = to;
      return went;
    };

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
        if (closest(createTrack(person, place(s)), [ahead], k, k).gap >= CLEAR + room / 3) break;
      const goal = place(s), waypoints = [...rest, ...line.at.filter(a => a > s + .4).reverse().map(a => line.point(a))];
      since = when;
      const later = (mate ?? ahead)?.moves.find(m => m.start > when)?.start + notice;
      if (s === undefined || !go({ from: null, to: s }, Math.max(start, (ahead?.moves[0].start ?? 0) + 1), { targetPos: goal, targetYaw: goal.yaw, waypoints, speed: person.speed ?? 1.25 }, later || duration)) track.from = Infinity;
      // They come into view on the move.
      else track.from = track.moves[0].start + 1;
    } else {
      s = mate ? mate.moves[0].to : ahead ? behind(ahead.moves[0].to) : 0;
      stand(place(s));
      // Stand clear of the one ahead also where the line bends.
      while (ahead && closest(track, [ahead], 0, 0).gap < CLEAR + room / 3) stand(place(s += .03));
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
      const pair = people[i + 1]?.beside === i, first = mate ? mate.side ?? side : pair ? people[i + 1].side ? (people[i + 1].side === 'left' ? 1 : -1) : roomier({}) : 0;
      const wait = mate ? first === out ? 0 : .2 : pair && first === out ? 1.3 : 0;
      const leave = { targetPos: beside.at(-1), waypoints: beside.slice(0, -1) };
      if (start < duration && (free = mate ? free : 0, go({ from: 0, to: null, leaves: true }, start + wait, leave))) {
        const { start: left, plan } = track.walks.at(-1);
        track.until = left + plan.arrival.start;
      }
      served++;
    }
    // The next one stands behind the whole company.
    if (mate) for (let m = mate; m; m = m.mate) m.behind = Math.max(m.behind, track.behind);
    else last = track;
    track.mate = mate;
  });
  planWaits(tracks, duration);
  return { kind: 'queue', people: tracks, duration, served };
}

// The smallest gap between any two people, sampled over the whole plan.
export function closestPair({ people, duration }) {
  let best = { gap: Infinity };
  people.forEach((track, i) => {
    const found = closest(track, people.slice(0, i), 0, Math.floor(duration / TICK));
    if (found.gap < best.gap) best = { gap: found.gap, time: found.time, pair: [people.indexOf(found.who), i] };
  });
  return best;
}
