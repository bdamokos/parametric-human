// One person's way through a scene: walks with stands in between. Every
// question about a moment is answered from the plans, in any order.
import { sampleWalk } from './footstep-pose.mjs';
import { buildPlan } from './footstep-plan.mjs';
import { outlineGap, placeOutline } from './outline.mjs';

// `walks` are { start, plan }, in order of time. Before the first one the
// person stands where it begins.
export function createTrack(person, { x, z, yaw = 0 }) {
  const rest = buildPlan({ legLength: person.legLength, startPos: { x, z }, startYaw: yaw, targetPos: { x, z }, enableApa: false });
  return { person, walks: [{ start: -Infinity, plan: rest }], from: -Infinity, until: Infinity, placed: new Map() };
}

// Walk on from where the last walk ended.
export function planOnward(track, start, options) {
  const { person, walks } = track, { plan } = walks.at(-1), { feet } = plan;
  return { start, plan: buildPlan({ legLength: person.legLength, walker: person.walker, speed: person.speed, seed: (person.seed ?? 0) + walks.length,
    startYaw: plan.targetYaw, leftFoot: feet.left, rightFoot: feet.right, stanceWidth: person.stanceWidth, stepWidth: person.stepWidth, ...options }) };
}

export function walkAt({ walks }, t) {
  let i = walks.length - 1;
  while (i && walks[i].start > t) i--;
  return walks[i];
}

// Position, turn and feet of the person at `t`, as from `sampleWalk`, or null
// when they aren't there.
export function trackAt(track, t) {
  if (t < track.from || t > track.until) return null;
  const { start, plan, twist, look } = walkAt(track, t), time = start === -Infinity ? 0 : t - start, state = sampleWalk(plan, time);
  // Shoulders turned against the hips, while the eyes stay on the way.
  if (twist) {
    state.head = state.chest - (look?.(time) ?? 0);
    state.chest += twist(time);
  }
  return state;
}

// The outline at a multiple of `TICK`, kept, as planners ask for it often.
export const TICK = .1;
export function outlineAt(track, k) {
  const { placed } = track;
  // Nobody goes between two who walk side by side.
  if (track.link) {
    const [a, b] = track.link.map(t => outlineAt(t, k));
    if (!a || !b || Math.hypot(a.x - b.x, a.z - b.z) > 1.2) return null;
    return Object.assign([[a.x, a.z, b.x, b.z, .05, .2, 1.5]], { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 });
  }
  if (!placed.has(k)) {
    const state = trackAt(track, k * TICK);
    placed.set(k, state && Object.assign(placeOutline(track.person.outline, state), { x: state.x, z: state.z }));
  }
  return placed.get(k);
}

// Add a walk, and forget what was placed after its start.
export function append(track, walk) {
  for (const k of track.placed.keys()) if (k * TICK > walk.start) track.placed.delete(k);
  track.walks.push(walk);
}

// Smallest gap to any of the others from tick `a` to `b`, and when.
export function closest(track, others, a, b, near = 1.6) {
  let gap = Infinity, tick = null, who = null;
  const there = others.filter(({ link, from, until }) => link || from <= b * TICK && until >= a * TICK);
  for (let k = a; k <= b; k++) {
    const own = outlineAt(track, k);
    if (own) for (const other of there) {
      const parts = outlineAt(other, k);
      if (!parts || (parts.x - own.x) ** 2 + (parts.z - own.z) ** 2 > near * near) continue;
      const d = outlineGap(own, parts, gap);
      if (d < gap) [gap, tick, who] = [d, k, other];
    }
  }
  return { gap, time: tick === null ? null : tick * TICK, who };
}
