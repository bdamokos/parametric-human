// One person's way through a scene: walks with stands in between. Every
// question about a moment is answered from the plans, in any order.
import { sampleWalk } from './footstep-pose.mjs';
import { buildPlan } from './footstep-plan.mjs';
import { bagAt, bent, HANDLING } from './bag.mjs';
import { sampleMotorNoise } from './motor-variability.mjs';
import { farthest, outlineGap, placeOutline } from './outline.mjs';
import { planRide } from './seated-route.mjs';
import { DEG } from './vectors.mjs';
import { handsOf, peekAt, waitAt } from './waiting.mjs';

// What a person's steps are planned with.
export const legsOf = ({ legLength, profile, variability, walker, stanceWidth, stepWidth, toes }) => ({ legLength, profile, variability, walker, stanceWidth, stepWidth, ...toes && { toes } });

// `walks` are { start, plan }, in order of time. Before the first one the
// person stands where it begins.
export function createTrack(person, { x, z, yaw = 0 }) {
  const rest = person.outline.rides ? planRide({ startPos: { x, z }, startYaw: yaw }) : buildPlan({ ...legsOf(person), startPos: { x, z }, startYaw: yaw, targetPos: { x, z }, enableApa: false, ...person.toes && { short: (person.toes.left < person.toes.right ? -1 : 1) * shortOf(person.seed ?? 0) } });
  return { person, walks: [{ start: -Infinity, plan: rest, ...person.bag && { bag: 'floor' } }], from: -Infinity, until: Infinity, placed: new Map() };
}

// Walk on from where the last walk ended.
export function planOnward(track, start, options) {
  const { person, walks } = track, { plan } = walks.at(-1), { feet } = plan;
  if (person.outline.rides) return { start, plan: planRide({ startPos: plan.targetPos, startYaw: plan.targetYaw, speed: person.speed, ...options }) };
  return { start, plan: buildPlan({ ...legsOf(person), speed: person.speed, seed: (person.seed ?? 0) + walks.length,
    startYaw: plan.targetYaw, leftFoot: feet.left, rightFoot: feet.right, ...!person.outline.grips && !person.support && { short: Math.min(1, person.legLength / .7) * shortOf((person.seed ?? 0) + 7 * walks.length) }, ...burden(person), ...options }) };
}
// People rarely stop with their feet level: one stays up to 9 cm behind.
const shortOf = seed => Math.max(-.03, Math.min(.04 + .035 * sampleMotorNoise(0, { seed, channel: 73 }).value, .09));

// Hands that push, pull or lean on a stick don't swing, and the feet stay behind the wheels.
export function burden({ outline, maxStep, support, bag, hand = support?.hand ?? bag?.hand }, load) {
  return { ...(outline.grips || hand) && { armSwing: !outline.grips && { left: hand !== 'left', right: hand !== 'right' } }, ...(load || maxStep) && { load: maxStep ? s => ({ maxStep, ...load?.(s) }) : load } };
}

export function walkAt({ walks }, t) {
  let i = walks.length - 1;
  while (i && walks[i].start > t) i--;
  return walks[i];
}

// Seconds into the plan of a walk. A walk with `late` runs a little faster or
// slower than planned: planted feet stay planted, only the steps change pace.
export const timeInto = ({ start, late }, t) => (start === -Infinity ? 0 : t - start - (late?.(t) ?? 0));

// Where the person is at `t`, whatever they look at.
export const placeAt = (track, t) => {
  const walk = walkAt(track, t);
  return sampleAt(walk.plan, timeInto(walk, t));
};

// How far the trunk leans over for a bag on the floor, in radians.
const STOOP = .5;

// Position, turn and feet of the person at `t`, as from `sampleWalk`, or null
// when they aren't there. `track.turned` says how far head and trunk turn to
// somebody meanwhile, in degrees to the left of the feet, and how much of the
// head is `free` for it.
export function trackAt(track, t) {
  if (t < track.from || t > track.until) return null;
  const walk = walkAt(track, t), { plan, twist, look } = walk, time = timeInto(walk, t), state = sampleAt(plan, time);
  // Shoulders turned against the hips, while the eyes stay on the way.
  if (twist) {
    state.head = state.chest - (look?.(time) ?? 0);
    state.chest += twist(time);
  }
  if (track.turned) {
    const { head, trunk, free } = state.turned = track.turned(t, state), { yaw, chest = yaw } = state, face = state.head ?? chest;
    state.head = face - free * (face - yaw) - head[0] * DEG;
    state.chest = chest - trunk * DEG;
  }
  const { things } = track.person.outline, wait = waitAt(track, t), peek = peekAt(track, t);
  if (wait) state.hold = { ...handsOf(wait.kind, wait.side, track.person.outline, wait.alone), weight: wait.weight };
  if (peek) {
    state.head = state.chest ?? state.yaw;
    state.chest = state.head + peek.turn;
    state.tilt = peek.tilt;
  }
  if (things?.some(({ trail, loose }) => trail || loose)) state.trails = things.map((thing, i) => thing.loose ? bagAt(track, t) : thing.trail && trailAt(track, track.walks.indexOf(walk), thing, i, time));
  if (track.person.bag) state.lean = Math.max(state.lean ?? 0, STOOP * bent(bagAt(track, t)));
  return state;
}
export const sampleAt = (plan, time) => plan.sample ? plan.sample(time) : sampleWalk(plan, time);

// What rolls behind a hand follows it like a trailer. Each walk keeps where its
// things went, so any moment can be asked for in any order.
const STEP = .05, wakes = new WeakMap();
function trailAt(track, i, { trail, hitch }, index, time) {
  const { plan } = track.walks[i], kept = wakes.get(plan) ?? wakes.set(plan, []).get(plan);
  const hand = t => {
    const { x, z, yaw, chest = yaw } = sampleAt(plan, t), c = Math.cos(chest), s = Math.sin(chest);
    return { x: x + hitch[0] * c - hitch[1] * s, z: z + hitch[0] * s + hitch[1] * c, yaw };
  };
  if (!kept[index]) {
    const first = hand(0), before = i ? trailAt(track, i - 1, { trail, hitch }, index, track.walks[i - 1].plan.duration) : { yaw: first.yaw };
    const list = kept[index] = [];
    let { yaw } = before;
    for (let t = 0; t < plan.duration + STEP; t += STEP) {
      const h = hand(t), last = list.at(-1);
      if (last) yaw = Math.atan2(last.x - h.x, h.z - last.z);
      list.push({ x: h.x + trail * Math.sin(yaw), z: h.z - trail * Math.cos(yaw), yaw });
    }
  }
  const list = kept[index], x = Math.max(0, Math.min(time / STEP, list.length - 1.001)), k = Math.floor(x), a = list[k], b = list[k + 1] ?? a, u = x - k;
  return { x: a.x + (b.x - a.x) * u, z: a.z + (b.z - a.z) * u, yaw: a.yaw + Math.atan2(Math.sin(b.yaw - a.yaw), Math.cos(b.yaw - a.yaw)) * u };
}

// The nearest second to `t` at which the person of a track is there.
export const whileThere = ({ from, until }, t) => Math.min(Math.max(t, from), until);

// The outline at a multiple of `TICK`, kept, as planners ask for it often. `x`
// and `z` are the middle of the person, and `far` is how far any part, of a pram
// or a case too, reaches from there.
export const TICK = .1;
export function outlineAt(track, k) {
  const { placed } = track;
  // Nobody goes between two who walk side by side.
  if (track.link) {
    const [a, b] = track.link.map(t => outlineAt(t, k));
    if (!a || !b || Math.hypot(a.x - b.x, a.z - b.z) > 1.2) return null;
    return about([[a.x, a.z, b.x, b.z, .05, .2, 1.5]], (a.x + b.x) / 2, (a.z + b.z) / 2);
  }
  if (!placed.has(k)) {
    const state = trackAt(track, k * TICK);
    placed.set(k, state && about(placeOutline(track.person.outline, state), state.x, state.z));
  }
  return placed.get(k);
}
const about = (parts, x, z) => Object.assign(parts, { x, z, far: farthest(parts, x, z) });
// Whether two outlines can be closer to each other than `gap`.
export const mayMeet = (a, b, gap) => Math.hypot(a.x - b.x, a.z - b.z) < a.far + b.far + gap;

// Add a walk, and forget what was placed after its start.
export function append(track, walk) {
  for (const k of track.placed.keys()) if (k * TICK > walk.start - (track.person.bag ? HANDLING : 0)) track.placed.delete(k);
  track.walks.push(walk);
}

// Smallest gap to any of the others from tick `a` to `b`, and when. Only gaps
// under `within` metres are found.
export function closest(track, others, a, b, within = .5) {
  let gap = Infinity, tick = null, who = null;
  const there = others.filter(({ link, from, until }) => link || from <= b * TICK && until >= a * TICK);
  for (let k = a; k <= b; k++) {
    const own = outlineAt(track, k);
    if (own) for (const other of there) {
      const parts = outlineAt(other, k);
      if (!parts || !mayMeet(own, parts, Math.min(gap, within))) continue;
      const d = outlineGap(own, parts, gap);
      if (d < gap) [gap, tick, who] = [d, k, other];
    }
  }
  return { gap, time: tick === null ? null : tick * TICK, who };
}
