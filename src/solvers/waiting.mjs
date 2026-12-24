// What people do with their hands and eyes while they wait. A plan decides it
// once, from the outlines, so nobody reaches into the one ahead.
import { sampleMotorNoise } from './motor-variability.mjs';
import { HANDLING } from './bag.mjs';
import { closest, TICK } from './track.mjs';
import { known, smoothstep as ease } from './vectors.mjs';

// Even numbers from 0 to 1 for a seed and a place in the list.
const draw = (seed, channel, at = 0) => (1 + Math.tanh(1.1 * sampleMotorNoise(37.7 * at, { seed, channel }).value)) / 2;

// Seconds in which hands come together and part, and the smallest gap to
// anybody else that such a stance leaves, in metres.
const TAKE = .9, CLEAR = .03;
// A step up of less than this many metres doesn't change the stance.
const SHORT = 1.3;
// How common each stance is. The rest of the time the arms hang.
const COMMON = { clasp: 3, belly: 1.5, behind: 2, phone: 3.5, hang: 1.5 };
// How many have a phone out. It stays in the hand, so their hands don't meet.
const READERS = .45;
// Seconds that a look at the watch and one past the line take.
const WATCH = 3.6, PEEK = 2.8;
// How far the shoulders turn and the trunk leans for a look past the line.
const TURN = .24, TILT = .17;

/**
 * Where both hands are in a stance, in metres from the middle of the hips,
 * forward (z) and to the left (x), and how high they reach.
 */
export function handsOf(kind, side, { trunk, hips, arm, forearm }) {
  if (kind === 'phone') {
    const k = side === 'left' ? 1 : -1;
    return { [side]: [k * .1, arm.z + .6 * (arm.upper + forearm.lower) + .03], high: arm.high };
  }
  if (kind === 'watch') return { [side]: [side === 'left' ? -.02 : .02, trunk.z + trunk.r + .11], high: arm.high };
  const z = kind === 'behind' ? hips.z - hips.r - .05 : kind === 'belly' ? trunk.z + trunk.r + .05 : hips.z + hips.r + .05;
  return { left: [.05, z], right: [-.05, z] };
}

// The time that somebody stands after a walk, but for what they need to set
// their bag down or to take it up.
export function standing({ walks, from, until }, i, duration) {
  const { start, plan, late, sets } = walks[i], next = walks[i + 1];
  return [start === -Infinity ? Math.max(0, from) : start + plan.duration + (late?.(Infinity) ?? 0) + (sets ? HANDLING : 0), Math.min(next ? next.start - (next.bag === 'carry' ? HANDLING : 0) : duration, until)];
}

// The times at which somebody stands, with short steps in between.
function stands(track, duration) {
  const list = [];
  track.walks.forEach(({ plan }, i) => {
    const [a, b] = standing(track, i, duration), { x, z } = plan.targetPos, last = list.at(-1);
    if (last && Math.hypot(x - last.x, z - last.z) < SHORT) Object.assign(last, { b, x, z });
    else if (b > a) list.push({ a, b, x, z });
  });
  return list;
}

// Add something to a list of a track if nobody comes too close for it.
function fits(track, near, list, wait) {
  const ticks = [Math.max(0, Math.floor(wait.from / TICK)), Math.ceil(wait.until / TICK)], forget = () => { for (let n = ticks[0]; n <= ticks[1]; n++) track.placed.delete(n); };
  list.push(wait);
  forget();
  if (closest(track, near, ...ticks).gap >= CLEAR) return true;
  list.pop();
  forget();
  return false;
}

// Those further back look past the line at what goes on at the counter, `to`,
// a while after it last moved: to the side on which they see it, or else to the
// other one.
function planPeeks(track, near, duration, to, seed) {
  const { walks, served, waits } = track, { rides, grips } = track.person.outline;
  track.peeks = [];
  if (!to || rides || grips || track.person.support) return;
  walks.forEach(({ plan }, i) => {
    const [a, stop] = standing(track, i, duration), b = Math.min(stop, served?.[0] ?? Infinity), { targetPos: { x, z }, targetYaw: yaw } = plan;
    if (Math.hypot(to.x - x, to.z - z) < .9) return;
    const angle = Math.atan2(x - to.x, to.z - z) - yaw, off = Math.atan2(Math.sin(angle), Math.cos(angle)), first = Math.abs(off) > .25 ? off < 0 : draw(seed, 250, a) < .5;
    for (let t = a + 1.5 + 9 * draw(seed, 251, a); t < b - PEEK - .6; t += PEEK + 14 + 30 * draw(seed, 252, t)) {
      const until = t + PEEK * (.8 + .5 * draw(seed, 253, t));
      if (!waits.some(w => (w.kind === 'phone' || w.kind === 'watch') && w.from < until && w.until > t)) for (const left of [first, !first])
        if (fits(track, near, track.peeks, { side: left ? 'left' : 'right', from: t, until, to })) break;
    }
  });
}

/**
 * Give everybody of a plan stances for the time they wait, as `track.waits`:
 * [{ kind, side, from, until }]. Hands that hold on to something stay there.
 * `person.waits` lists the stances somebody may take. `track.peeks` are the
 * looks past the line at `to`: [{ side, from, until }].
 */
export function planWaits(tracks, duration, to) {
  tracks.forEach((track, i) => {
    const { person } = track, { outline, seed = i, hand, support, waits: allowed } = person;
    track.waits = [];
    if (allowed) known(Object.fromEntries(allowed.map(kind => [kind])), [...Object.keys(COMMON), 'watch'], '`waits`');
    const near = tracks.filter((other, j) => j !== i && Math.abs(j - i) < 9);
    planHands();
    planPeeks(track, near, duration, to, seed);
    function planHands() {
    if (outline.rides || outline.grips || hand || support || outline.things?.some(({ trail }) => trail) || allowed && !allowed.length) return;
    const { trunk, hips } = outline, back = trunk.z - trunk.r < hips.z - hips.r - .06 || outline.things?.some(({ boxes }) => boxes.some(([low]) => low[2] < -.2)), side = draw(seed, 211) < .12 ? 'left' : 'right';
    // Everybody has a few habits of their own.
    const kinds = allowed ?? Object.keys(COMMON), meet = kinds.some(kind => kind !== 'watch' && kind !== 'phone'), reads = kinds.includes('phone') && (!meet || draw(seed, 210) < READERS);
    const liking = Object.entries(COMMON).filter(([kind]) => kinds.includes(kind) && (kind === 'hang' || reads === (kind === 'phone')) && !(back && kind === 'behind')).map(([kind, share], k) => [kind, share * draw(seed, 212 + k) ** 2]);
    for (const { a, b } of stands(track, duration)) for (let t = a > 0 ? a + .4 + 2 * draw(seed, 220, a) : a - 5, k = 0; t < b - 4; k++) {
      const until = Math.min(b, t + 14 + 40 * draw(seed, 221, t)), order = liking.map(([kind, share]) => [kind, share * (.3 + draw(seed, 222 + k, t))]).sort((p, q) => q[1] - p[1]);
      for (const [kind] of order) {
        // Nobody looks at a phone while they are served.
        if (kind === 'phone' && track.served && until > track.served[0]) continue;
        const wait = { kind, side: kind === 'phone' || draw(seed, 230, t) < .7 ? side : side === 'left' ? 'right' : 'left', from: t, until };
        if (kind === 'hang' || fits(track, near, track.waits, wait)) break;
      }
      t = until + 1 + 5 * draw(seed, 223, t);
      // Now and then the time, for those who don't see it on a phone.
      const wrist = side === 'left' ? 'right' : 'left', watch = { kind: 'watch', side: wrist, from: until + .3, until: until + .3 + WATCH };
      if (!reads && (allowed ?? ['watch']).includes('watch') && draw(seed, 231, t) < .5 && watch.until < b - 1 && !(track.served && watch.until > track.served[0]) && fits(track, near, track.waits, watch)) t = Math.max(t, watch.until + .6);
    }
    }
  });
}

// The stance at a second, with how far the hands are in it, or null.
export function waitAt({ waits }, t) {
  const wait = waits?.find(({ from, until }) => t > from && t < until);
  return wait ? { ...wait, weight: Math.min(ease((t - wait.from) / TAKE), ease((wait.until - t) / TAKE)) } : null;
}

// The look past the line at a second, with how far they lean out for it, as
// turn and tilt to the right in radians, or null.
export function peekAt({ peeks }, t) {
  const peek = peeks?.find(({ from, until }) => t > from && t < until);
  if (!peek) return null;
  const weight = Math.min(ease((t - peek.from) / TAKE), ease((peek.until - t) / TAKE)), k = peek.side === 'right' ? weight : -weight;
  return { ...peek, weight, turn: TURN * k, tilt: TILT * k };
}

/**
 * Where somebody who waits looks at a second: { yaw, pitch, weight }, angles in
 * radians to the right and up. Every few seconds the eyes leave whatever is
 * ahead of them for a moment.
 */
export function lookAround({ person: { seed = 0 } }, t) {
  const every = 5 + 4 * draw(seed, 240), x = t / every + draw(seed, 241), k = Math.floor(x), of = channel => draw(seed, channel, k);
  const start = every * .5 * of(242), long = 1.1 + 2 * of(243), u = (x - k) * every - start;
  if (of(244) > .7 || u < 0 || u > long) return null;
  return { yaw: (of(245) < .5 ? -1 : 1) * (.25 + .75 * of(246)), pitch: .12 - .3 * of(247), weight: Math.min(ease(u / .4), ease((long - u) / .5)) };
}
