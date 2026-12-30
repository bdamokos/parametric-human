// Whether a group fits where it stands, and which other shapes and middles are
// worth a try where it doesn't: beside walls and tables, and next to a door.
import { hides, onRing, outOf, ringRadius, wrap } from './group-shape.mjs';
import { depth, halfWidth } from './outline.mjs';
import { closest, placeAt, TICK } from './track.mjs';
import { DEG } from './vectors.mjs';

const { abs, atan2, hypot, max, PI } = Math;
// How far behind them somebody may have the one they listen to, in radians.
const BEHIND = 115 * DEG;
// How much of a circle may be without anybody who faces that way, in radians.
const OPEN = 190 * DEG;
// A shape gives way this many metres before another one fits better.
const GIVES = .1;

// On which side of a way a point is: 1 or -1, or 0 beyond its ends.
function sideOf({ from, to }, p) {
  const dx = to.x - from.x, dz = to.z - from.z, along = ((p.x - from.x) * dx + (p.z - from.z) * dz) / (dx * dx + dz * dz);
  return along < 0 || along > 1 ? 0 : Math.sign((p.x - from.x) * dz - (p.z - from.z) * dx);
}

/**
 * What is wrong with a group while it stands, summed over the times between
 * its moves: people who touch, block a way, have it between them or don't see
 * each other, and a shape pressed flat. 0 where it fits.
 */
export function troubles({ tracks, late, present, solid, free, clear, pressed, stuck, shape }) {
  if (stuck) return Infinity;
  let sum = 10 * late.filter(({ why }) => why !== 'room').length + 6 * max(0, pressed - GIVES);
  const moves = tracks.flatMap(track => track.moves).sort((a, b) => a.at - b.at), quiet = [0];
  let end = 0;
  for (const { at, until } of moves) {
    if (at > end + .4) quiet.push((at + end) / 2);
    end = max(end, until);
  }
  quiet.push(end + .3);
  for (const t of quiet) {
    if (moves.some(({ at, until }) => at < t && t < until)) continue;
    const k = Math.round(t / TICK), there = present(t).map(i => ({ track: tracks[i], ...placeAt(tracks[i], t) })), eyes = there.map(({ track }) => track.person.outline.head.high);
    // A circle whose people all face one side of a room is a half circle.
    if (shape === 'circle' && there.length > 2 && solid.length + free.length) {
      const round = there.map(({ yaw }) => wrap(yaw)).sort((a, b) => a - b);
      if (round.some((a, i) => (i ? a - round[i - 1] : a - round.at(-1) + 2 * PI) > OPEN)) sum += 2;
    }
    for (const way of clear) if (new Set(there.map(p => sideOf(way, p)).filter(Boolean)).size > 1) sum += 2;
    there.forEach((a, i) => {
      if (closest(a.track, solid, k, k).gap < -.005 || closest(a.track, free, k, k).gap < 0) sum += 3;
      if (closest(a.track, there.slice(0, i).map(({ track }) => track), k, k).gap < 0) sum += 3;
      if (hides(i, there, eyes)) sum += .5;
      for (const b of there) if (a !== b && abs(wrap(atan2(a.x - b.x, b.z - a.z) - a.yaw)) > BEHIND) sum += .5;
    });
  }
  return sum;
}

// Shapes in the order in which people take them where there is room for each:
// the part of the ring, how much wider it is, and what it costs in comfort.
const ALTERNATIVES = [
  { shape: 'circle', arc: 360, wider: 1, cost: 0, least: 2 },
  { shape: 'corner', arc: 90, wider: 1.4, cost: .15, least: 2, most: 3 },
  { shape: 'half', arc: 180, wider: 1.15, cost: .2, least: 3 },
  { shape: 'side', arc: 34, wider: 2.7, cost: .3, least: 2, most: 2 },
];
// Side by side is for people who know each other.
const APART = { close: 0, friends: .1, acquaintances: .25, strangers: .4 };

/**
 * Other shapes, open sides and middles for a group that doesn't fit as a circle,
 * the most promising first: [{ shape, facing, middle, stretch, cost }]. With a
 * `stretch` the ring is that much wider.
 */
export function alternatives({ people, middle = { x: 0, z: 0 }, facing, relation = 'friends', distance, noise, obstacles = [], clear = [] }, { tracks, present }, most = 14) {
  // For the most of them that ever stand together, and as far apart as they were.
  const times = [0, ...tracks.slice(0, people.length).flatMap(({ joined, moves }) => joined > 0 ? [moves.findLast(({ why }) => why === 'join')?.until ?? joined] : [])];
  const there = times.map(t => present(t).map(i => placeAt(tracks[i], t))).sort((a, b) => b.length - a.length)[0], n = max(1, there.length);
  const [cx, cz] = ['x', 'z'].map(k => there.reduce((sum, p) => sum + p[k] / n, 0)), out = there.reduce((sum, p) => sum + hypot(p.x - cx, p.z - cz) / n, 0);
  const half = people.reduce((sum, { outline }) => sum + halfWidth(outline), 0) / people.length, behind = max(...people.map(({ outline }) => depth(outline).behind)), wide = max(...people.map(({ outline }) => halfWidth(outline)));
  const table = obstacles.find(({ table, x, z }) => table && hypot(x - middle.x, z - middle.z) < .3), middles = [middle];
  const bare = !obstacles.length && !clear.length;
  if (!table && !bare) for (const far of [.35, .7, 1.05, 1.4, 1.8, 2.2]) for (let k = 0; k < 12; k++) middles.push(onRing(middle, far, k * PI / 6));
  const list = [1.15, 1.3, 1.5].map((stretch, k) => ({ shape: 'circle', facing: 0, middle, stretch, cost: .1 + .1 * k, rank: .1 + .1 * k }));
  for (const { shape, arc, wider, cost, least, most } of ALTERNATIVES) {
    if (bare || n < least || n > most) continue;
    const whole = arc === 360, round = (whole ? 2 * PI : 2 * arc * DEG), radius = max(ringRadius(n, { relation, noise, distance }) * wider, n > 2 ? out : 0, n * (2 * half + .08) / round, table?.radius ? table.radius + .3 : 0);
    for (const open of whole ? [0] : facing !== undefined ? [facing] : [0, 45, 90, 135, 180, -135, -90, -45]) for (const at of middles) {
      let over = 0;
      const count = whole ? 12 : max(2, n), spots = Array.from({ length: count }, (_, k) => onRing(at, radius, whole ? 2 * PI * k / count : open * DEG + PI + arc * DEG * (k / (count - 1) - .5)));
      for (const p of spots) {
        for (const thing of obstacles) over += hypot(...outOf(thing, p, thing.table ? .3 : max(behind + .12, half + .1)) ?? [0, 0]) / count;
        for (const way of clear) over += hypot(...outOf(way, p, wide + .05) ?? [0, 0]) / count;
      }
      for (const way of clear) if (new Set(spots.map(p => sideOf(way, p)).filter(Boolean)).size > 1) over += 1;
      // They look into the room, not at a wall.
      const view = onRing(at, radius + .6, open * DEG), blind = !whole && obstacles.some(thing => !thing.table && outOf(thing, view, .1));
      const own = cost + (shape === 'side' ? APART[relation] : 0) + .25 * hypot(at.x - middle.x, at.z - middle.z) + (blind ? .1 : 0);
      list.push({ shape, facing: open, middle: at, cost: own, rank: own + 6 * over });
    }
  }
  // Not a dozen that hardly differ: those that are like one before come later.
  const taken = [];
  list.sort((a, b) => a.rank - b.rank);
  while (taken.length < most && list.length) {
    const near = way => taken.reduce((sum, o) => sum + (o.shape === way.shape && !o.stretch === !way.stretch ? max(0, .8 - hypot(o.middle.x - way.middle.x, o.middle.z - way.middle.z)) * (o.facing === way.facing ? 1 : .6) : 0), 0);
    let first = 0, least = Infinity;
    for (const [k, way] of list.entries()) {
      if (way.rank >= least) break;
      const cost = way.rank + near(way);
      if (cost < least) [first, least] = [k, cost];
    }
    taken.push(...list.splice(first, 1));
  }
  return taken.map(({ rank, ...way }) => way);
}

/**
 * The points through which somebody gets from `a` to `b` where a wall is between
 * the two and a way leads through it. `room` is how far from the wall they turn
 * behind it, `before` how far in front of it.
 */
export function wayThrough(a, b, { obstacles, clear, room, before = room }) {
  const cross = (p, q, r, s) => {
    const dx = q.x - p.x, dz = q.z - p.z, ex = s.x - r.x, ez = s.z - r.z, d = dx * ez - dz * ex;
    return abs(d) < 1e-9 ? null : { u: ((r.x - p.x) * ez - (r.z - p.z) * ex) / d, v: ((r.x - p.x) * dz - (r.z - p.z) * dx) / d };
  };
  const walls = obstacles.filter(({ from }) => from), hit = walls.find(({ from, to }) => {
    const at = cross(a, b, from, to);
    return at && at.u > 0 && at.u < 1 && at.v > -.02 && at.v < 1.02;
  }) ?? walls.find(({ from, to }) => walls.length > 1 && [from, to].some(end => {
    // Or past the edge of a door too close for their shoulders.
    const at = cross(a, b, from, to);
    return at && at.u > 0 && at.u < 1 && hypot(a.x + at.u * (b.x - a.x) - end.x, a.z + at.u * (b.z - a.z) - end.z) < room;
  }));
  if (!hit) return [];
  const doors = clear.flatMap(({ from, to }) => {
    const at = cross(from, to, hit.from, hit.to);
    if (!at || at.u <= 0 || at.u >= 1) return [];
    const l = hypot(to.x - from.x, to.z - from.z), ux = (to.x - from.x) / l, uz = (to.z - from.z) / l, p = { x: from.x + at.u * (to.x - from.x), z: from.z + at.u * (to.z - from.z) };
    if (walls.some(wall => outOf({ from: wall.from, to: wall.to, wide: .01 }, p, .2))) return [];
    const way = Math.sign(ux * (b.x - a.x) + uz * (b.z - a.z)) || 1, step = k => ({ x: p.x + k * way * ux, z: p.z + k * way * uz });
    return [{ points: [step(-before), step(room)], far: hypot(p.x - (a.x + b.x) / 2, p.z - (a.z + b.z) / 2) }];
  });
  return doors.sort((p, q) => p.far - q.far)[0]?.points ?? [];
}
