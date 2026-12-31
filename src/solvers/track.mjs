// One person's way through a scene: walks with stands in between. Every
// question about a moment is answered from the plans, in any order.
import { sampleWalk } from './footstep-pose.mjs';
import { buildPlan } from './footstep-plan.mjs';
import { bagAt, bent, HANDLING } from './bag.mjs';
import { sampleMotorNoise } from './motor-variability.mjs';
import { farthest, outlineGap, placeOutline } from './outline.mjs';
import { planRide } from './seated-route.mjs';
import { DEG, smoothstep } from './vectors.mjs';
import { handsOf, peekAt, shiftAt, stepAt, swayAt, waitAt } from './waiting.mjs';

// What a person's steps are planned with.
export const legsOf = ({ legLength, profile, variability, walker, stanceWidth, stepWidth, toes, heels, carrying }) => ({
  legLength, profile, variability, walker, stanceWidth, stepWidth, heels, carrying,
  // The group takes degrees. Walks keep one separate outward angle in
  // radians, so the next walk starts with the foot's true heading.
  ...toes && { toeOut: { left: toes.left * DEG, right: toes.right * DEG } },
});

// `walks` are { start, plan }, in order of time. Before the first one the
// person stands where it begins.
export function createTrack(person, { x, z, yaw = 0, feet }) {
  const rest = person.outline.rides ? planRide({ startPos: { x, z }, startYaw: yaw }) : buildPlan({ ...legsOf(person), startPos: { x, z }, startYaw: yaw, targetPos: { x, z }, enableApa: false, ...standAt(person, { x, z, yaw, feet }) });
  if (!person.outline.rides) rest.apart = (rest.feet.left.position.z - rest.feet.right.position.z) * Math.cos(yaw) - (rest.feet.left.position.x - rest.feet.right.position.x) * Math.sin(yaw);
  return { person, walks: [{ start: -Infinity, plan: rest, ...person.bag && { bag: 'floor' } }], from: -Infinity, until: Infinity, placed: new Map() };
}

// Walk on from where the last walk ended.
export function planOnward(track, start, options) {
  const { person, walks } = track, { plan } = walks.at(-1), { feet } = plan;
  if (person.outline.rides) return { start, plan: planRide({ startPos: plan.targetPos, startYaw: plan.targetYaw, speed: person.speed, ...options }) };
  return { start, plan: buildPlan({ ...legsOf(person), speed: person.speed, seed: (person.seed ?? 0) + walks.length,
    startYaw: plan.targetYaw, leftFoot: feet.left, rightFoot: feet.right, ...stanceOf(person, walks.length), onward: !person.outline.grips && !person.support && !person.toes, ...burden(person), ...options }) };
}

// How somebody stands after walk `k`. Everybody has a width of their own, turns
// the feet out by 3 to 15 degrees and leaves the one that comes last 5 to 18 cm
// behind. Hands that hold on to something keep the feet level. Somebody with
// `toes`, degrees for each foot, stands with these.
function stanceOf({ seed = 0, legLength, outline, support, toes }, k) {
  if (toes) return { short: k ? Math.min(1, legLength / .7) * shortOf(seed + 7 * k) : (toes.left < toes.right ? -1 : 1) * shortOf(seed) };
  const small = Math.min(1, legLength / .82), draw = (channel, at = 0) => (1 + Math.tanh(1.1 * sampleMotorNoise(37.7 * at, { seed, channel }).value)) / 2, out = .09 + .1 * draw(260);
  return { stanceWidth: small * (.165 + .085 * draw(261) + .03 * draw(262, k)), toeOut: { left: out + .06 * (draw(263, k) - .4), right: out + .06 * (draw(264, k) - .3) }, ...!outline.grips && !support && { short: small * (.05 + .13 * draw(265, k)) } };
}
// Up to 9 cm behind, or 3 ahead.
const shortOf = seed => Math.max(-.03, Math.min(.04 + .035 * sampleMotorNoise(0, { seed, channel: 73 }).value, .09));
// The feet of somebody who stands from the start, or where a walk left them.
function standAt(person, { x, z, yaw, feet }) {
  if (feet) return { leftFoot: feet.left, rightFoot: feet.right };
  if (person.toes) return stanceOf(person, 0);
  const { stanceWidth, toeOut, short = 0 } = stanceOf(person, 0), first = sampleMotorNoise(0, { seed: person.seed ?? 0, channel: 266 }).value < 0 ? 1 : -1;
  const foot = (k, out) => ({ x: x + k * stanceWidth / 2 * Math.cos(yaw) - k * first * short / 2 * Math.sin(yaw), z: z + k * stanceWidth / 2 * Math.sin(yaw) + k * first * short / 2 * Math.cos(yaw), yaw: yaw - k * out, out });
  return { stanceWidth, leftFoot: foot(1, toeOut.left), rightFoot: foot(-1, toeOut.right) };
}

// Hands that push, pull or lean on a stick don't swing, and the feet stay behind the wheels.
export function burden({ outline, maxStep, stiff, support, bag, hand = support?.hand ?? bag?.hand }, load) {
  return { ...(outline.grips || hand) && { armSwing: !outline.grips && { left: hand !== 'left', right: hand !== 'right' } }, ...(load || maxStep) && { load: maxStep ? s => { const own = load?.(s); return { ...own, maxStep: Math.min(maxStep, own?.maxStep ?? Infinity), ...stiff && { stiff } }; } : load } };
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
  const aside = walk.start > -Infinity && time < plan.duration && turnAt(track, t);
  if (aside) {
    const { side, tucked } = aside, arm = state.swing?.[side] ?? 0;
    // The actor removes this same share of the swing already in the walk.
    const swing = plan.armSwing !== false && plan.armSwing?.[side] !== false ? arm * tucked : 0;
    state.aside = { ...aside, swing };
    state.head ??= state.chest;
    state.chest += aside.angle;
    state.swing = { ...state.swing, [side]: arm - swing };
    state.tilt = (state.tilt ?? 0) + aside.tilt;
  }
  const { things } = track.person.outline, wait = waitAt(track, t), peek = peekAt(track, t);
  const step = stepAt(track, t);
  if (step) state.feet = { ...state.feet, [step.side]: { ...step, swing: step.moving, small: true } };
  if (wait) state.hold = { ...handsOf(wait.kind, wait.side, track.person.outline, wait.alone), weight: wait.weight };
  if (peek) {
    state.head = state.chest ?? state.yaw;
    state.chest = state.head + peek.turn;
    state.tilt = peek.tilt;
    state.x += peek.aside * Math.cos(state.yaw);
    state.z += peek.aside * Math.sin(state.yaw);
  }
  const shift = shiftAt(track, t);
  if (shift) {
    state.x += shift.x * Math.cos(state.yaw);
    state.z += shift.x * Math.sin(state.yaw);
    state.tilt = (state.tilt ?? 0) + shift.tilt;
  }
  if (things?.some(({ trail, loose }) => trail || loose)) state.trails = things.map((thing, i) => thing.loose ? (track.person.place ?? bagAt)(track, t) : thing.trail && trailAt(track, track.walks.indexOf(walk), thing, i, time));
  // Whoever is taken by surprise moves otherwise than planned for a moment.
  track.react?.(state, t);
  if (track.person.bag) state.lean = Math.max(state.lean ?? 0, STOOP * bent(bagAt(track, t)));
  return state;
}
// The shoulder somebody turns to make room in passing: { angle, side, tucked },
// radians to the right, the side of the other one and how far the arm there
// has stopped swinging, or null.
export function turnAt({ turns }, t) {
  let most = null;
  for (const { at, angle, side, tilt = 0, tuck = .8 } of turns ?? []) {
    const w = Math.min(smoothstep((t - at + 1) / .65), smoothstep((at + .8 - t) / .65));
    if (w > (most?.w ?? 0)) most = { w, angle: angle * w, side, tilt: tilt * w, tucked: tuck * w };
  }
  return most;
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
  if (!placed.has(k)) {
    if (track.link) {
      // Nobody goes between two who walk side by side.
      const [a, b] = track.link.map(t => outlineAt(t, k));
      placed.set(k, a && b && Math.hypot(a.x - b.x, a.z - b.z) <= 1.2
        ? about([[a.x, a.z, b.x, b.z, .05, .2, 1.5]], (a.x + b.x) / 2, (a.z + b.z) / 2) : null);
    } else {
      const state = trackAt(track, k * TICK);
      placed.set(k, state && Object.assign(about(placeOutline(track.person.outline, state), state.x, state.z), { state }));
    }
  }
  return placed.get(k);
}

// The same with the hips where the weight takes them. Half a tick further on in
// `placed`, so that both are forgotten together.
export function swayingAt(track, k) {
  const { placed, person, walks } = track, rests = outlineAt(track, k);
  if (!rests?.state || !walks || person.outline.rides) return rests;
  if (!placed.has(k + .5)) {
    const { state } = rests, { x, z } = swayAt(track, k * TICK), c = Math.cos(state.yaw), s = Math.sin(state.yaw), moved = { ...state, x: state.x + x * c - z * s, z: state.z + x * s + z * c };
    placed.set(k + .5, x || z ? about(placeOutline(person.outline, moved), moved.x, moved.z) : rests);
  }
  return placed.get(k + .5);
}
const about = (parts, x, z) => Object.assign(parts, { x, z, far: farthest(parts, x, z) });
// Whether two outlines can be closer to each other than `gap`.
export const mayMeet = (a, b, gap) => {
  const reach = a.far + b.far + gap, x = a.x - b.x, z = a.z - b.z;
  return reach > 0 && x * x + z * z < reach * reach;
};

// Add a walk, and forget what was placed after its start.
export function append(track, walk) {
  for (const k of track.placed.keys()) if (k * TICK > walk.start - (track.person.bag || track.person.place ? HANDLING : 0)) track.placed.delete(k);
  track.walks.push(walk);
}

// Smallest gap to any of the others from tick `a` to `b`, and when. Only gaps
// under `within` metres are found. The search ends at a gap under `enough`.
export function closest(track, others, a, b, within = .5, enough = -Infinity) {
  let gap = Infinity, tick = null, who = null;
  const there = others.filter(({ link, from, until }) => link || from <= b * TICK && until >= a * TICK);
  for (let k = a; k <= b; k++) {
    const own = outlineAt(track, k);
    if (own) for (const other of there) {
      const parts = outlineAt(other, k);
      if (!parts || !mayMeet(own, parts, Math.min(gap, within))) continue;
      const d = outlineGap(own, parts, Math.min(gap, within));
      if (d < Math.min(gap, within)) [gap, tick, who] = [d, k, other];
      if (gap < enough) return { gap, time: k * TICK, who };
    }
  }
  return { gap, time: tick === null ? null : tick * TICK, who };
}
