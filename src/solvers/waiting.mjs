// What people do with their hands and eyes while they wait. A plan decides it
// once, from the outlines, so nobody reaches into the one ahead.
import { sampleMotorNoise, sampleStance } from './motor-variability.mjs';
import { mixSeed } from '../shared/random.mjs';
import { keyOf } from '../shared/seeded.mjs';
import { HANDLING } from './bag.mjs';
import { outlineGap } from './outline.mjs';
import { REST } from './standing.mjs';
import { mayMeet, outlineAt, swayingAt, TICK, walkAt } from './track.mjs';
import { known, smoothstep as ease } from './vectors.mjs';

// Even numbers from 0 to 1 for a seed and a place in the list.
const draw = (seed, channel, at = 0) => (1 + Math.tanh(1.1 * sampleMotorNoise(37.7 * at, { seed, channel }).value)) / 2;
const habitsOf = seed => mixSeed(keyOf(seed), 25);

// Seconds in which hands come together and part, and the smallest gap to
// anybody else that such a stance leaves, in metres.
const TAKE = .9, CLEAR = .03;
// A step up of less than this many metres doesn't change the stance.
const SHORT = 1.3;
// How common each stance is, and how often the arms just hang for a while.
const COMMON = { clasp: 3, belly: 1.5, behind: 2, phone: 3.5 }, HANG = .15;
const ALL = [...Object.keys(COMMON), 'hang', 'watch'];
// How many have a phone out. It stays in the hand, so their hands don't meet.
const READERS = .45;
// Seconds that a stance lasts, and the least that one is worth. Where somebody
// comes too close for a long one, a shorter one may still fit.
const LONG = { phone: [14, 40], hands: [8, 24] }, LEAST = 3.2;
// Seconds that a look at the watch and one past the line take.
const WATCH = 3.6, PEEK = 2.8;
// How far the shoulders turn and the trunk leans for a look past the line.
const TURN = .24, TILT = .17;
// How far the hips go to that side too, in metres, for somebody with `leans`.
const ASIDE = .04;

/**
 * Where both hands are in a stance, in metres from the middle of the hips,
 * forward (z) and to the left (x), how high they reach, and how far the elbow
 * comes forward. `alone` is for
 * somebody whose other hand is busy.
 */
export function handsOf(kind, side, { trunk, hips, arm, forearm }, alone) {
  if (kind === 'phone') {
    const k = side === 'left' ? 1 : -1;
    return { [side]: [k * .1, arm.z + .6 * (arm.upper + forearm.lower) + .03], high: arm.high, elbow: .3 * arm.upper };
  }
  if (kind === 'watch') return { [side]: [side === 'left' ? -.02 : .02, trunk.z + trunk.r + .11], high: arm.high };
  const z = kind === 'behind' ? hips.z - hips.r - .05 : kind === 'belly' ? trunk.z + trunk.r + .05 : hips.z + hips.r + .05;
  const hands = { left: [.05, z], right: [-.05, z] };
  return { ...alone ? { [side]: hands[side] } : hands, ...kind === 'belly' && { elbow: .45 * arm.upper } };
}

// The time that somebody stands after a walk, but for what they need to set
// their bag down or to take it up.
export function standing({ walks, from, until }, i, duration) {
  const { start, plan, late, sets } = walks[i], next = walks[i + 1];
  return [start === -Infinity ? Math.max(0, from) : start + plan.duration + (late?.(Infinity) ?? 0) + (sets ? HANDLING : 0), Math.min(next ? next.start - (next.bag === 'carry' || next.sets ? HANDLING : 0) : duration, until)];
}

// The times at which somebody stands, with short steps in between. Whoever takes
// a bag up needs a hand for it. Whoever nudges one frees both arms for balance.
function stands(track, duration) {
  const list = [];
  track.walks.forEach(({ plan }, i) => {
    const [a, b] = standing(track, i, duration), { x, z } = plan.targetPos, last = list.at(-1);
    if (last && !track.person.lifts && !track.person.bag && Math.hypot(x - last.x, z - last.z) < SHORT) Object.assign(last, { b, x, z });
    else if (b > a) list.push({ a, b, x, z });
  });
  return list;
}

// The ticks at which something may change between somebody and those near them.
// While all of them stand, every fifth one is enough for their hands.
const STILL = 5;
function worthwhile(tracks, a, b) {
  const walks = tracks.flatMap(({ walks }) => walks.filter(({ start }) => start > -Infinity).map(({ start, plan, late }) => [Math.floor(start / TICK), Math.ceil((start + plan.duration + (late?.(Infinity) ?? 0)) / TICK)])).filter(([from, until]) => from <= b && until >= a), ticks = [];
  for (let k = a; k <= b; k++) if (k === b || !(k % STILL) || walks.some(([from, until]) => k >= from && k <= until)) ticks.push(k);
  return ticks;
}
// Whether somebody else is closer than `CLEAR` at one of the ticks, with
// everybody over the middle between their feet or where the weight takes them.
// Two who sway towards each other come up to `SWAYS` closer.
const SWAYS = .3;
function crowded(track, near, ticks) {
  return ticks.some(k => {
    const own = outlineAt(track, k);
    return own && near.some(other => {
      const parts = outlineAt(other, k);
      if (!parts || !mayMeet(own, parts, CLEAR + SWAYS)) return false;
      return outlineGap(own, parts, CLEAR) < CLEAR || outlineGap(swayingAt(track, k), swayingAt(other, k), CLEAR) < CLEAR;
    });
  });
}
function forget({ placed }, ticks) {
  for (let k = ticks[0]; k <= ticks.at(-1); k += .5) placed.delete(k);
  placed.delete(ticks.at(-1) + .5);
}

// Add something to a list of a track if nobody comes too close for it.
function fits(track, near, list, wait) {
  const ticks = worthwhile([track, ...near], Math.max(0, Math.floor(wait.from / TICK)), Math.ceil(wait.until / TICK));
  // Whoever reads a phone may be drawn without one.
  for (const way of new Set([withoutPhone(wait), wait])) {
    list.push(way);
    forget(track, ticks);
    if (crowded(track, near, ticks)) {
      list.pop();
      forget(track, ticks);
      return false;
    }
    if (way !== wait) list.pop();
  }
  return true;
}
// Without a phone, hands that would hold one come together, or the free one
// lies on the belly.
export const withoutPhone = wait => (wait.kind === 'phone' ? { ...wait, kind: wait.alone ? 'belly' : 'clasp' } : wait);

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
    const { person } = track, { outline, seed = i, hand, support, bag, waits: allowed } = person;
    track.waits = [];
    const own = habitsOf(seed);
    track.attention = { every: 6 + 5 * draw(own, 0), reach: .75 + .5 * draw(own, 1), chance: .52 + .42 * draw(own, 2), linger: .4 + 1.2 * draw(own, 3) };
    if (allowed) known(Object.fromEntries(allowed.map(kind => [kind])), ALL, '`waits`');
    // Who belongs together stands close, and minds no hand.
    const near = tracks.filter((other, j) => j !== i && Math.abs(j - i) < 9 && other !== track.mate && other.mate !== track);
    planHands();
    planPeeks(track, near, duration, to, seed);
    function planHands() {
      const busy = support?.hand ?? (person.place || outline.things?.some(({ trail }) => trail) ? hand : null);
      if (outline.rides || outline.grips || allowed && !allowed.length) return;
      const { trunk, hips } = outline, back = trunk.z - trunk.r < hips.z - hips.r - .06 || outline.things?.some(({ boxes }) => boxes.some(([low]) => low[2] < -.2));
      // A bag gets lifted with one hand, so the other one has the phone.
      const taken = busy ?? bag?.hand, side = taken ? (taken === 'left' ? 'right' : 'left') : draw(seed, 211) < .12 ? 'left' : 'right';
      // Everybody has a few habits of their own.
      const kinds = (allowed ?? ALL).filter(kind => !busy || kind !== 'clasp' && kind !== 'behind'), meet = kinds.some(kind => kind !== 'watch' && kind !== 'phone' && kind !== 'hang'), reads = kinds.includes('phone') && (!meet || draw(seed, 210) < READERS && !(track.served?.[0] <= Math.max(0, track.from)));
      const liking = Object.entries(COMMON).filter(([kind]) => kinds.includes(kind) && reads === (kind === 'phone') && !(back && kind === 'behind')).map(([kind, share], k) => [kind, share * draw(seed, 212 + k) ** 2]);
      for (const { a, b } of stands(track, duration)) for (let t = a > 0 ? a + .4 + 1.5 * draw(seed, 220, a) : a - 5; t < b - LEAST;) {
        const order = kinds.includes('hang') && draw(seed, 229, t) < HANG ? [] : liking.map(([kind, share], k) => [kind, share * (.3 + draw(seed, 222 + k, t))]).sort((p, q) => q[1] - p[1]).map(([kind]) => kind);
        let until = null;
        for (const kind of order) {
          const [short, long] = LONG[kind] ?? LONG.hands, most = short + (long - short) * draw(seed, 221, t);
          // Nobody looks at a phone while they are served.
          const end = Math.min(b, kind === 'phone' ? track.served?.[0] ?? Infinity : Infinity), one = kind === 'phone' || busy || draw(seed, 230, t) < .7 ? side : side === 'left' ? 'right' : 'left';
          for (const span of [most, most / 2, most / 4]) {
            // What began before the plan is well under way.
            const last = Math.min(end, Math.max(t, 0) + Math.max(span, LEAST));
            if (last - Math.max(t, 0) >= LEAST && fits(track, near, track.waits, { kind, side: one, from: t, until: last, ...busy && { alone: true } })) {
              until = last;
              break;
            }
          }
          if (until) break;
        }
        t = until ? until + .2 + 2 * draw(seed, 223, t) : Math.max(t, 0) + 2 + 2.5 * draw(seed, 223, t);
        // Now and then the time, for those who don't see it on a phone.
        const watch = { kind: 'watch', side: busy ? side : side === 'left' ? 'right' : 'left', from: t, until: t + WATCH };
        if (!reads && kinds.includes('watch') && draw(seed, 231, t) < .25 && watch.until < b - 1 && !(track.served && watch.until > track.served[0]) && fits(track, near, track.waits, watch)) t = watch.until + .4;
      }
    }
  });
}

// The stance at a second, with how far the hands are in it, or null. Hands that
// `leave` it early take so many seconds for that.
export function waitAt({ waits }, t) {
  const wait = waits?.find(({ from, until }) => t > from && t < until);
  return wait ? { ...wait, weight: Math.min(ease((t - wait.from) / TAKE), ease((wait.until - t) / (wait.leave ?? TAKE))) } : null;
}

// The look past the line at a second, with how far they lean out for it, as
// turn and tilt to the right in radians and metres to the left, or null.
export function peekAt({ peeks, person }, t) {
  const peek = peeks?.find(({ from, until }) => t > from && t < until);
  if (!peek) return null;
  const weight = Math.min(ease((t - peek.from) / TAKE), ease((peek.until - t) / TAKE)), k = peek.side === 'right' ? weight : -weight;
  return { ...peek, weight, turn: TURN * k, tilt: TILT * (person?.leans ?? 1) * k, aside: -ASIDE * (person?.leans ?? 0) * k };
}

// Seconds that a small step on the spot takes, and in which the weight goes to
// the other foot before it and comes back after it.
const STEP = .5, OVER = .75, BACK = 1.1;
const TRANSFER = 1.1;

/**
 * Nobody keeps both feet in one place for long. Every 8 to 20 seconds of a
 * stand one foot goes a little ahead, back or out, and some time later it
 * comes back, always before the next walk. `track.shuffles` lists them:
 * [{ side, at, from, to }], with places { x, z, yaw } on the floor.
 */
export function planSteps(tracks, duration) {
  tracks.forEach((track, i) => {
    const { person: { outline, seed = i, support, legLength, restlessness = 1.8 } } = track, small = Math.min(1, legLength / .82), often = 1.8 / restlessness;
    track.shuffles = [];
    if (outline.rides || outline.grips || support) return;
    const near = tracks.filter((other, j) => j !== i && Math.abs(j - i) < 9);
    track.walks.forEach(({ plan }, w) => {
      const [a, b] = standing(track, w, duration), { feet, targetYaw: yaw } = plan, every = k => often * (8 + 12 * draw(seed, 270, a + k));
      let side = draw(seed, 271, w) < .5 ? 'left' : 'right';
      for (let t = a > 0 ? a + 1.6 + .45 * every(0) : .8 + every(0) * draw(seed, 272); ; side = side === 'left' ? 'right' : 'left') {
        const back = Math.min(t + often * (3.5 + 9 * draw(seed, 273, t)), b - STEP - BACK - .2);
        if (back - t < 2) break;
        const { position: { x, z }, yaw: turned } = feet[side], out = side === 'left' ? 1 : -1, ahead = small * (draw(seed, 274, t) < .5 ? -1 : 1) * (.05 + .06 * draw(seed, 275, t)), aside = out * small * (.005 + .05 * draw(seed, 276, t));
        const from = { x, z, yaw: turned }, to = { x: x + aside * Math.cos(yaw) - ahead * Math.sin(yaw), z: z + aside * Math.sin(yaw) + ahead * Math.cos(yaw), yaw: turned - out * (.16 * draw(seed, 277, t) - .03) };
        const pair = [{ side, at: t, from, to }, { side, at: back, from: to, to: from }], ticks = worthwhile([track, ...near], Math.max(0, Math.floor((t - OVER) / TICK)), Math.ceil((back + STEP + BACK) / TICK));
        track.shuffles.push(...pair);
        forget(track, ticks);
        if (crowded(track, near, ticks)) {
          track.shuffles.length -= 2;
          forget(track, ticks);
        }
        t = back + every(t);
      }
    });
  });
}

// Settle over one leg while both feet stay down. Leave time to balance again
// before a step, and keep the whole stance clear of the rest of the line.
export function planShifts(tracks, duration) {
  tracks.forEach((track, i) => {
    const { outline, seed = i, support, legLength, restlessness = 1.8 } = track.person;
    track.shifts = [];
    if (outline.rides || outline.grips || support || !restlessness) return;
    const near = tracks.filter(other => other !== track && other.from < track.until && other.until > track.from);
    // Calm people do it less often. Lively ones have their small steps.
    const own = habitsOf(seed), small = Math.min(1, legLength / .82), often = Math.max(1, 1.8 / restlessness);
    const favours = draw(own, 4) < .5 ? 1 : -1;
    const busy = [
      ...track.shuffles.map(({ at }) => ({ from: at - OVER, until: at + STEP + BACK })),
      ...track.peeks,
    ].sort((a, b) => a.from - b.from);
    track.walks.forEach((_, w) => {
      const [a, b] = standing(track, w, duration);
      for (let t = a + .6 + 1.4 * draw(own, 5, w); t + 2 * TRANSFER < b - .7;) {
        const event = busy.find(({ until }) => until > t);
        const until = Math.min(b - .7, event?.from ?? Infinity, t + 3.2 + 2.4 * draw(own, 7, t));
        if (until - t < 2 * TRANSFER) {
          if (!event) break;
          t = event.until + .2;
          continue;
        }
        const first = draw(own, 8, t) < .7 ? favours : -favours;
        const x = small * (.033 + .024 * draw(own, 9, t));
        for (const side of [first, -first]) {
          if (fits(track, near, track.shifts, { from: t, until, x: side * x, tilt: side * .09 })) break;
        }
        t = Math.max(until, t + often * (5 + 6 * draw(own, 6, t)));
      }
    });
  });
}

export function shiftAt({ shifts }, t) {
  const shift = shifts?.find(({ from, until }) => t > from && t < until);
  if (!shift) return null;
  const weight = Math.min(ease((t - shift.from) / TRANSFER), ease((shift.until - t) / TRANSFER));
  return { x: shift.x * weight, tilt: shift.tilt * weight };
}

// Where the foot is that has left its place, how high, and how far it is on its
// way (`moving`, 0 while it stands), or null.
export function stepAt({ shuffles }, t) {
  const k = shuffles?.findLastIndex(({ at }) => t >= at) ?? -1;
  if (k < 0) return null;
  const { side, at, from, to } = shuffles[k], u = (t - at) / STEP;
  if (u >= 1 && k & 1) return null;
  const x = Math.min(1, u), w = ease(x);
  return { side, x: from.x + (to.x - from.x) * w, z: from.z + (to.z - from.z) * w, yaw: from.yaw + (to.yaw - from.yaw) * w, high: .022 * Math.sin(Math.PI * x) ** 2, moving: x < 1 ? x : 0 };
}
// How far the weight is over the foot that stays, from the right one (-1) to
// the left one (1).
export function weightAt({ shuffles }, t) {
  return (shuffles ?? []).reduce((sum, { side, at }) => sum + (side === 'left' ? -1 : 1) * Math.min(ease((t - at + OVER) / OVER), ease((at + STEP + BACK - t) / BACK)), 0);
}

// Where the hips of somebody who stands are, to the left of the middle between
// the feet (x) and ahead of it (z), in metres. People hang forward, and the
// weight goes from one leg to the other, both as in `createIdleLife`: forward
// and back by as much as the feet are apart that way.
const SIDEWAYS = .25, AHEAD = .4, SETTLE = .5, LEAVE = .7;
export const hangs = ({ outline, legLength = .82 }) => outline.rides ? 0 : REST * legLength;
export function swayAt(track, t) {
  const { person, walks } = track, { seed = 0, restlessness, stanceWidth = .18 } = person, walk = walkAt(track, t), { start, plan, late } = walk, next = walks[walks.indexOf(walk) + 1];
  const still = (start === -Infinity ? 1 : ease((t - start - plan.duration - (late?.(t) ?? 0)) / SETTLE)) * (next ? ease((next.start - t) / LEAVE) : 1);
  if (!still) return { x: 0, z: 0 };
  // Hips go little further than over one foot.
  const load = sampleStance(t, { seed, restlessness }).load + .55 / SIDEWAYS * weightAt(track, t), over = Math.max(0, Math.abs(load) - 1), much = still * (load - Math.sign(load) * (over - .3 * Math.tanh(over / .3)));
  return { x: SIDEWAYS * stanceWidth * much, z: still * hangs(person) + AHEAD * (plan.apart ?? 0) * much };
}

// How long the head takes for a turn of an angle, in seconds, for somebody in
// no hurry, and the eyes, which go first.
const turnTime = angle => .5 + angle / (Math.PI / 2), SACCADE = .25;
// How far down somebody looks who reads a phone, in radians.
const READING = .7;

/**
 * Where somebody who waits looks at a second: { yaw, pitch, weight, eyes },
 * angles in radians to the right and up. Every few seconds they look away from
 * whatever is ahead of them for a moment. `weight` is how far the head has
 * gone there, and `eyes` how far the eyes have, which are first both ways.
 */
export function lookAround({ person: { seed = 0 }, waits, attention }, t) {
  const every = attention?.every ?? 5.5 + 4 * draw(seed, 240), x = t / every + draw(seed, 241), k = Math.floor(x), of = channel => draw(seed, channel, k);
  if (of(244) > (attention?.chance ?? .7)) return null;
  const yaw = (of(245) < .5 ? -1 : 1) * (.25 + .75 * of(246)) * (attention?.reach ?? 1), pitch = .12 - .3 * of(247);
  const turn = turnTime(Math.hypot(yaw, pitch + (waits?.some(({ kind }) => kind === 'phone') ? READING : 0)));
  const long = Math.min(every, 2 * turn + (attention?.linger ?? .3) + 1.5 * of(243));
  // A look is over before the next one can begin.
  const u = (x - k) * every - (every - long) * of(242), back = long - u;
  if (u < 0 || back < 0) return null;
  return { yaw, pitch, weight: Math.min(ease(u / turn), ease(back / turn)), eyes: Math.min(ease(u / SACCADE), ease((back - turn + SACCADE) / SACCADE)) };
}
