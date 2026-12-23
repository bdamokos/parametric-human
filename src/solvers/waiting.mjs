// What people do with their hands and eyes while they wait. A plan decides it
// once, from the outlines, so nobody reaches into the one ahead.
import { sampleMotorNoise } from './motor-variability.mjs';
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

/**
 * Where both hands are in a stance, in metres from the middle of the hips,
 * forward (z) and to the left (x), and how high they reach.
 */
export function handsOf(kind, side, { trunk, hips, arm, forearm }) {
  if (kind === 'phone') {
    const k = side === 'left' ? 1 : -1;
    return { [side]: [k * .1, arm.z + .6 * (arm.upper + forearm.lower) + .03], high: arm.high };
  }
  const z = kind === 'behind' ? hips.z - hips.r - .05 : kind === 'belly' ? trunk.z + trunk.r + .05 : hips.z + hips.r + .05;
  return { left: [.05, z], right: [-.05, z] };
}

// The times at which somebody stands, with short steps in between.
function stands({ walks, from, until }, duration) {
  const list = [];
  walks.forEach(({ start, plan, late }, i) => {
    const a = start === -Infinity ? Math.max(0, from) : start + plan.duration + (late?.(Infinity) ?? 0), b = Math.min(walks[i + 1]?.start ?? duration, until), { x, z } = plan.targetPos, last = list.at(-1);
    if (last && Math.hypot(x - last.x, z - last.z) < SHORT) Object.assign(last, { b, x, z });
    else if (b > a) list.push({ a, b, x, z });
  });
  return list;
}

/**
 * Give everybody of a plan stances for the time they wait, as `track.waits`:
 * [{ kind, side, from, until }]. Hands that hold on to something stay there.
 * `person.waits` lists the stances somebody may take.
 */
export function planWaits(tracks, duration) {
  tracks.forEach((track, i) => {
    const { person } = track, { outline, seed = i, hand, support, waits: allowed } = person;
    track.waits = [];
    if (allowed) known(Object.fromEntries(allowed.map(kind => [kind])), Object.keys(COMMON), '`waits`');
    if (outline.rides || outline.grips || hand || support || outline.things?.some(({ trail }) => trail) || allowed && !allowed.length) return;
    const { trunk, hips } = outline, back = trunk.z - trunk.r < hips.z - hips.r - .06 || outline.things?.some(({ boxes }) => boxes.some(([low]) => low[2] < -.2)), side = draw(seed, 211) < .12 ? 'left' : 'right';
    // Everybody has a few habits of their own.
    const liking = Object.entries(COMMON).filter(([kind]) => (allowed ?? Object.keys(COMMON)).includes(kind) && !(back && kind === 'behind')).map(([kind, share], k) => [kind, share * draw(seed, 212 + k) ** 2]);
    const near = tracks.filter((other, j) => j !== i && Math.abs(j - i) < 9);
    for (const { a, b } of stands(track, duration)) for (let t = a > 0 ? a + .4 + 2 * draw(seed, 220, a) : a - 5, k = 0; t < b - 4; k++) {
      const until = Math.min(b, t + 14 + 40 * draw(seed, 221, t)), order = liking.map(([kind, share]) => [kind, share * (.3 + draw(seed, 222 + k, t))]).sort((p, q) => q[1] - p[1]);
      for (const [kind] of order) {
        // Nobody looks at a phone while they are served.
        if (kind === 'phone' && track.served && until > track.served[0]) continue;
        const wait = { kind, side: kind === 'phone' || draw(seed, 230, t) < .7 ? side : side === 'left' ? 'right' : 'left', from: t, until };
        const ticks = [Math.max(0, Math.floor(t / TICK)), Math.ceil(until / TICK)], forget = () => { for (let n = ticks[0]; n <= ticks[1]; n++) track.placed.delete(n); };
        if (kind !== 'hang') track.waits.push(wait);
        forget();
        if (kind === 'hang' || closest(track, near, ...ticks).gap >= CLEAR) break;
        track.waits.pop();
        forget();
      }
      t = until + 1 + 5 * draw(seed, 223, t);
    }
  });
}

// The stance at a second, with how far the hands are in it, or null.
export function waitAt({ waits }, t) {
  const wait = waits?.find(({ from, until }) => t > from && t < until);
  return wait ? { ...wait, weight: Math.min(ease((t - wait.from) / TAKE), ease((wait.until - t) / TAKE)) } : null;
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
