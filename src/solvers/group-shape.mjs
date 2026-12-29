// Where people stand who talk together: on a ring around the space they share,
// open to all of them. Plain numbers in metres on the floor, yaws in radians to
// the right. Sources of the distances: docs/groups.md.
import { clamp } from './vectors.mjs';

const { atan2, cos, hypot, max, min, PI, sin, tan } = Math;
export const wrap = a => atan2(sin(a), cos(a));

// From the middle of the ring to the hips, by the number of people at a party.
const RING = [0, .44, .44, .54, .61, .66, .67, .93, 1];
// How much further apart than friends other people stand.
export const RELATIONS = { close: .85, friends: 1, acquaintances: 1.12, strangers: 1.25 };
// Every decibel of noise brings two who stand 2 cm closer, from the level of a
// living room on, until shoulders are in the way. A party is this loud.
const QUIET = 60, PARTY = 72, CLOSER = .01;
const quieter = noise => CLOSER * (PARTY - max(QUIET, noise));
// Two face to face stay this far apart at a party.
const FACES = .8;
// How far apart, hip to hip, somebody may like to stand in a quiet room.
export const DISTANCES = [.5, 1.4];
const louder = noise => 2 * CLOSER * (max(QUIET, noise) - QUIET);
export const faceToFace = ({ relation = 'friends', noise = QUIET, distance } = {}) =>
  distance ? max(DISTANCES[0], distance - louder(noise)) : FACES * RELATIONS[relation] + 2 * quieter(noise);
// Nobody looks up or down more steeply at a face than this for long.
const STEEP = tan(35 * PI / 180);
// Room between a head and the line on which two others look at each other.
const SEEN = .18;
// Air between two shoulders, and behind a back.
const AIR = .04, BEHIND = .12;
// Half the width of somebody of middling build, elbows included.
const SHOULDER = .26;

export function ringRadius(n, { relation = 'friends', noise = QUIET, distance } = {}) {
  // With a distance of their own the whole ring grows or shrinks like a pair.
  if (distance) return (RING[n] + quieter(QUIET)) * faceToFace({ noise, distance }) / (2 * (RING[2] + quieter(QUIET)));
  return max(.8 * RING[2], RING[n] * RELATIONS[relation] + quieter(noise));
}

// Point and distance to whatever keeps people away: a wall as a line with its
// free side on the left of its direction, a round or square table, a way that
// has to stay free.
export function outOf({ from, to, wide = 0, x, z, radius, size, yaw = 0 }, p, room) {
  if (from) {
    const dx = to.x - from.x, dz = to.z - from.z, l = hypot(dx, dz), ux = dx / l, uz = dz / l, along = clamp((p.x - from.x) * ux + (p.z - from.z) * uz, 0, l);
    const ax = p.x - from.x - along * ux, az = p.z - from.z - along * uz, d = hypot(ax, az), need = room + wide / 2;
    // Whoever would be behind a wall comes back to its front.
    const front = ax * uz - az * ux, past = along > 0 && along < l;
    if (!wide && past && front < 0) return [uz * (need - front), -ux * (need - front)];
    return d >= need ? null : d > 1e-6 ? [ax / d * (need - d), az / d * (need - d)] : [uz * need, -ux * need];
  }
  const c = cos(yaw), s = sin(yaw), lx = (p.x - x) * c + (p.z - z) * s, lz = (p.z - z) * c - (p.x - x) * s;
  if (radius !== undefined) {
    const d = hypot(lx, lz), need = room + radius;
    return d >= need ? null : d > 1e-6 ? [(p.x - x) / d * (need - d), (p.z - z) / d * (need - d)] : [need, 0];
  }
  const [w, l] = [size[0] / 2 + room, size[1] / 2 + room], ox = w - Math.abs(lx), oz = l - Math.abs(lz);
  if (ox <= 0 || oz <= 0) return null;
  const [px, pz] = ox < oz ? [ox * (Math.sign(lx) || 1), 0] : [0, oz * (Math.sign(lz) || 1)];
  return [px * c - pz * s, px * s + pz * c];
}

/**
 * Let `members` settle around a middle. Each has a place { x, z }, `half` and
 * `behind`, the room their body takes to the side and to the back, `eyes`, the
 * height of the eyes, and `loose`, how much further out they like to stand than
 * the others, `deep`, the metres that their belly takes, and `wide`, their share
 * of the ring. `more` is what they need beyond that beside walls, tables and
 * ways. Those who feel no pressure
 * stay where they are. `arc` is the part of the ring they use in radians, open
 * towards `open`, `sight` keeps faces in view of each other, `fixed` holds the middle at a table, and `pair` is how close
 * two come who face each other. Returns the middle and a place for each with the
 * yaw of the feet.
 */
export function settle(members, { middle, radius, arc = 2 * PI, open = 0, fixed = false, obstacles = [], clear = [], pair = 0, sharing = false, sight = false, rounds = 240 }) {
  const n = members.length, p = members.map(({ x, z }) => ({ x, z })), c = { ...middle }, whole = arc > 1.9 * PI;
  const share = whole ? 2 * PI / n : arc / max(1, n - 1), chord = 2 * radius * sin(min(PI, share) / 2);
  // Some take more of the ring than others.
  const loose = share * (sharing ? .06 : min(1 / 3, 1.2 / n));
  const wide = 2 * members.reduce((sum, m) => sum + m.wide, 0) / n;
  const apart = (a, b) => max(a.half + b.half + AIR, n === 2 && whole ? pair : 0, .82 * min(chord, 1) + a.half + b.half - 2 * SHOULDER, Math.abs(a.eyes - b.eyes) / STEEP);
  for (let k = 0; k < rounds; k++) {
    const angle = p.map(q => atan2(q.x - c.x, q.z - c.z)), push = p.map(() => [0, 0]);
    const add = (i, x, z, w = 1) => { push[i][0] += w * x; push[i][1] += w * z; };
    const drift = [0, 0];
    // On the ring, each at their own distance.
    p.forEach((q, i) => {
      const d = hypot(q.x - c.x, q.z - c.z) || 1e-6, off = radius * members[i].loose + members[i].deep - d, ux = (q.x - c.x) / d, uz = (q.z - c.z) / d;
      add(i, ux * off, uz * off, .5);
      drift[0] -= ux * off / n;
      drift[1] -= uz * off / n;
      if (!whole) {
        // Out of the open side.
        const beyond = Math.abs(wrap(angle[i] - open - PI)) - arc / 2, way = Math.sign(wrap(angle[i] - open - PI));
        if (beyond > 0) add(i, -way * uz * beyond * d, way * ux * beyond * d, .5);
      }
    });
    // Neighbours share the ring roughly. Uneven gaps stay, less so in a big
    // group, where somebody would hide the speaker. A chair gets its full share.
    const order = p.map((_, i) => i).sort((i, j) => angle[i] - angle[j]);
    if (!whole) {
      const first = order.findIndex(i => wrap(angle[i] - open) >= 0 && wrap(angle[i] - open) <= PI);
      order.push(...order.splice(0, max(0, first)));
    }
    for (let i = 0; i < (whole ? n : n - 1); i++) {
      const a = order[i], b = order[(i + 1) % n], gap = (angle[b] - angle[a] + 4 * PI) % (2 * PI) || 2 * PI, want = whole ? share * (members[a].wide + members[b].wide) / wide : share, off = gap - want, less = members[a].wheels || members[b].wheels ? 0 : loose, slip = clamp((off - clamp(off, -less, loose)) * radius, -.4, .4);
      if (n < 2 || a === b) continue;
      add(a, cos(angle[a]) * slip, -sin(angle[a]) * slip, .12);
      add(b, -cos(angle[b]) * slip, sin(angle[b]) * slip, .12);
    }
    // Nobody stands closer to anybody than the two like.
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const dx = p[i].x - p[j].x, dz = p[i].z - p[j].z, d = hypot(dx, dz) || 1e-6, over = apart(members[i], members[j]) - d;
      if (over <= 0) continue;
      add(i, dx / d * over, dz / d * over, .5);
      add(j, -dx / d * over, -dz / d * over, .5);
    }
    // In a big or a flat ring nobody stands in the line between two others, unless they
    // are so small that the two look over them.
    if (n > 5 || sight) for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const dx = p[j].x - p[i].x, dz = p[j].z - p[i].z, l = hypot(dx, dz) || 1e-6;
      for (let k = 0; k < n; k++) {
        if (k === i || k === j || members[k].eyes < .9 * min(members[i].eyes, members[j].eyes)) continue;
        const u = ((p[k].x - p[i].x) * dx + (p[k].z - p[i].z) * dz) / (l * l), off = Math.abs((p[k].x - p[i].x) * dz - (p[k].z - p[i].z) * dx) / l;
        if (u <= 0 || u >= 1 || off > SEEN) continue;
        const d = hypot(p[k].x - c.x, p[k].z - c.z) || 1e-6;
        add(k, (p[k].x - c.x) / d * (SEEN - off), (p[k].z - c.z) / d * (SEEN - off));
      }
    }
    // Walls, tables and ways that stay free come first.
    p.forEach((q, i) => {
      // A wheelchair can't step aside, so the others make the room.
      const ease = members[i].stays ? .04 : .5;
      q.x += ease * push[i][0];
      q.z += ease * push[i][1];
      const { behind, half, front, more = 0 } = members[i];
      for (const [list, room] of [[obstacles, max(behind + BEHIND, half + .1)], [clear, half + .05]]) for (const thing of list) {
        const out = outOf(thing, q, more + (thing.table ? front + .13 : room));
        if (out) (q.x += out[0], q.z += out[1]);
      }
    });
    if (!fixed) {
      // The space in the middle hardly moves while the others do.
      c.x += .6 * drift[0] + .08 * (middle.x - c.x);
      c.z += .6 * drift[1] + .08 * (middle.z - c.z);
    }
  }
  return { middle: c, places: p.map(q => ({ ...q, yaw: atan2(-(c.x - q.x), c.z - q.z) })) };
}

/**
 * The place where a newcomer goes in: the gap nearest to where they come from
 * that is wide enough or can be made so, as an angle around the middle. With a
 * `rank` it is the next best one, and so on. Where `shut(angle)` is true there is
 * little room to come in.
 */
export function gapFor(places, middle, { from, arc = 2 * PI, open = 0, rank = 0, shut = () => false }) {
  const angles = places.map(q => atan2(q.x - middle.x, q.z - middle.z)).sort((a, b) => a - b), near = atan2(from.x - middle.x, from.z - middle.z);
  if (angles.length < 2) return near;
  const gaps = [];
  angles.forEach((a, i) => {
    const wide = (angles[(i + 1) % angles.length] - a + 4 * PI) % (2 * PI) || 2 * PI, mid = a + wide / 2, through = arc < 1.9 * PI && (open - a + 4 * PI) % (2 * PI) < wide;
    // Not further to one side of the gap than a third of it. On the open side
    // of a shape they stand next to one of its ends.
    for (const to of through ? [a + min(.8, wide / 3), a + wide - min(.8, wide / 3)] : [mid + clamp(wrap(near - mid), -wide / 6, wide / 6)]) {
      gaps.push({ cost: Math.abs(wrap(near - to)) - .9 * min(wide, 2.4) + (shut(to) ? 2 : 0), to });
    }
  });
  return gaps.sort((a, b) => a.cost - b.cost)[min(rank, gaps.length - 1)].to;
}

/**
 * Whether person `k` stands so close to the line between two of the others that
 * these don't see each other's face. Nobody hides those who look over them.
 */
export function hides(k, places, eyes, near = .1) {
  const c = places[k];
  return places.some((a, i) => i !== k && places.some((b, j) => {
    if (j <= i || j === k || eyes[k] < .9 * min(eyes[i], eyes[j])) return false;
    const dx = b.x - a.x, dz = b.z - a.z, l = hypot(dx, dz), u = ((c.x - a.x) * dx + (c.z - a.z) * dz) / (l * l);
    return u > 0 && u < 1 && Math.abs((c.x - a.x) * dz - (c.z - a.z) * dx) / l < near;
  }));
}

export const onRing = (middle, radius, angle) => ({ x: middle.x + radius * sin(angle), z: middle.z + radius * cos(angle) });
